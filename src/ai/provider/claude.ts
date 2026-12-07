/**
 * Claude 适配（Anthropic Messages API）。配置 ANTHROPIC_API_KEY，并把
 * LLM_DEFAULT_PROVIDER 设为 claude 或 anthropic 即启用。
 *
 * 不用 OpenAI 兼容的 /chat/completions：当前 Claude API 是 POST /v1/messages，
 * system 为顶层字段，回复在 content 的 text 块里（thinking 块要跳过）。
 * API 版本 2026-10-21 已移除 temperature / top_p / top_k，max_tokens 必填。
 *
 * 结构化输出仍走「只输出 JSON + Zod 校验 + 一次修复重试」，与 DeepSeek / Gemini 相同。
 * 不把 Zod schema 放进 output_config.format：草稿块是大型判别联合，可选字段与 anyOf
 * 会超过结构化输出的复杂度上限，而 additionalProperties 又不能为 true。
 */
import { formatLlmHttpFailure, llmHttpShouldThrow, postLlm } from "./http";
import {
  loadRoutingFromEnv,
  PROVIDER_DEFAULTS,
  type LLMProvider,
  type ModelRouting,
  type ModelTier,
  type StructuredArgs,
} from "./types";

const MAX_ATTEMPTS = 2;

/** 当前 Messages API 版本。此版本发送 temperature 会 400。 */
const ANTHROPIC_VERSION = "2026-10-21";

const DEFAULT_MESSAGES_URL = "https://api.anthropic.com/v1/messages";

/** 组织级 Key 必须带的工作区 ID。单工作区 Key 不传这个头。 */
const WORKSPACE_ID_RE = /^wrkspc_[A-Za-z0-9]+$/;

export function claudeWorkspaceId(raw: string | undefined): { id?: string; error?: string } {
  const id = raw?.trim();
  if (!id) return {};
  if (!WORKSPACE_ID_RE.test(id)) {
    return { error: "ANTHROPIC_WORKSPACE_ID 不是有效的工作区 ID（应以 wrkspc_ 开头）" };
  }
  return { id };
}

// 自适应思考的 token 也计入 max_tokens。当前模型上限 128K；这里留出正文空间，
// 截断时下一次尝试加倍（不超过 64K，以免把档位超时预算一次耗尽）。
const MAX_TOKENS: Record<ModelTier, number> = {
  light: 8_192,
  standard: 16_384,
  heavy: 32_768,
};
const MAX_TOKENS_RETRY_CAP = 64_000;

interface ClaudeContentBlock {
  type?: string;
  text?: string;
}

interface ClaudeMessage {
  content?: ClaudeContentBlock[];
  stop_reason?: string;
}

function textFrom(data: ClaudeMessage): string {
  return (data.content ?? [])
    .filter((block): block is ClaudeContentBlock & { text: string } =>
      block.type === "text" && typeof block.text === "string",
    )
    .map((block) => block.text)
    .join("");
}

/** 模型有时会把 JSON 包在 ```json 围栏里，或在正文前后加一句说明。 */
function parseModelJson(raw: string): unknown {
  const trimmed = raw.replace(/^\uFEFF/, "").trim();
  const candidates: string[] = [];
  if (trimmed) candidates.push(trimmed);
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence?.[1]?.trim()) candidates.push(fence[1].trim());
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start >= 0 && end > start) candidates.push(trimmed.slice(start, end + 1));

  let lastError = "返回内容不是合法 JSON";
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch (e) {
      lastError = e instanceof Error ? e.message : lastError;
    }
  }
  throw new Error(lastError);
}

export function createClaudeProvider(
  apiKey: string,
  routing: ModelRouting = loadRoutingFromEnv(),
  baseUrl: string = process.env.ANTHROPIC_BASE_URL ?? DEFAULT_MESSAGES_URL,
  workspaceRaw: string | undefined = process.env.ANTHROPIC_WORKSPACE_ID,
): LLMProvider {
  // 只在真正发请求时校验：配错工作区 ID 不应让 isMockMode 之类的探测直接抛错。
  const workspace = claudeWorkspaceId(workspaceRaw);
  // 路由表里若仍是非 claude 模型名（如沿用了 deepseek-* / gemini-*），按档位回落到当前在线的
  // Claude 模型，保留分级路由。显式的 claude-*（含 claude-fable-5-2）原样保留。
  const modelFor = (tier: ModelTier) => {
    const m = routing.models[tier];
    return m.startsWith("claude") ? m : PROVIDER_DEFAULTS.claude[tier];
  };

  return {
    name: "claude",
    async generateStructured<T>(args: StructuredArgs<T>): Promise<T> {
      if (workspace.error) throw new Error(workspace.error);
      const model = modelFor(args.tier);
      let lastError = "";
      let maxTokens = MAX_TOKENS[args.tier];
      // Authorization: Bearer 由 postLlm 发送。文档要求不要再同时带 x-api-key。
      const headers: Record<string, string> = { "anthropic-version": ANTHROPIC_VERSION };
      if (workspace.id) headers["anthropic-workspace-id"] = workspace.id;

      for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
        const user =
          attempt === 0
            ? args.user
            : `${args.user}\n\n上一次输出无法通过校验，请严格只输出符合要求的 JSON。错误：${lastError}`;

        let posted: { ok: boolean; status: number; text: string };
        try {
          posted = await postLlm(
            baseUrl,
            apiKey,
            {
              model,
              max_tokens: maxTokens,
              system: args.system,
              messages: [{ role: "user", content: user }],
            },
            args.tier,
            headers,
          );
        } catch (e) {
          lastError = e instanceof Error ? e.message : "请求失败";
          if (attempt === MAX_ATTEMPTS - 1) throw new Error(`Claude 请求失败：${lastError}`);
          continue;
        }

        if (!posted.ok) {
          lastError = formatLlmHttpFailure(posted.status, posted.text);
          if (llmHttpShouldThrow(posted.status, attempt, MAX_ATTEMPTS)) {
            throw new Error(`Claude 请求失败：${lastError}`);
          }
          continue;
        }

        let data: ClaudeMessage;
        try {
          data = JSON.parse(posted.text) as ClaudeMessage;
        } catch {
          lastError = "返回内容不是合法 JSON";
          if (attempt === MAX_ATTEMPTS - 1) throw new Error(`Claude 输出解析失败：${lastError}`);
          continue;
        }

        if (data.stop_reason === "max_tokens") {
          maxTokens = Math.min(maxTokens * 2, MAX_TOKENS_RETRY_CAP);
        }

        let parsed: unknown;
        try {
          parsed = parseModelJson(textFrom(data));
        } catch (e) {
          if (data.stop_reason === "max_tokens") lastError = "输出被 max_tokens 截断";
          else if (data.stop_reason === "refusal") lastError = "模型拒绝了该请求";
          else lastError = e instanceof Error ? e.message : "返回内容不是合法 JSON";
          if (attempt === MAX_ATTEMPTS - 1) throw new Error(`Claude 输出解析失败：${lastError}`);
          continue;
        }

        const result = args.schema.safeParse(parsed);
        if (result.success) return result.data;
        lastError = result.error.message;
        if (attempt === MAX_ATTEMPTS - 1) throw new Error(`Claude 输出不符合 schema：${lastError}`);
      }
      throw new Error("Claude 生成失败");
    },
  };
}
