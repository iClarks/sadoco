/**
 * OpenAI 适配（Chat Completions）。配置 OPENAI_API_KEY，并把
 * LLM_DEFAULT_PROVIDER 设为 openai 即启用。可选 OPENAI_BASE_URL 指向兼容端点，
 * 默认 https://api.openai.com/v1/chat/completions。密钥放在 Authorization: Bearer。
 *
 * 2026-12 的 GPT-6 / 6.2 在推理未关闭时拒绝 temperature（6.2 也不能把 reasoning_effort
 * 设为 none），因此不传 temperature，沿用服务端默认。结构化输出仍走 JSON 模式 +
 * Zod 校验 + 一次修复重试，与 DeepSeek / Gemini 相同。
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

const DEFAULT_CHAT_COMPLETIONS_URL = "https://api.openai.com/v1/chat/completions";

/** 显式的 OpenAI 模型名原样保留：gpt-*、chatgpt-*、codex-*，以及 o1 / o3 / o4-mini 这类 o 系列。 */
function isOpenAIModelName(name: string): boolean {
  const m = name.trim();
  if (/^(gpt-|chatgpt-|codex-)/i.test(m)) return true;
  return /^o\d/i.test(m);
}

export function createOpenAIProvider(
  apiKey: string,
  routing: ModelRouting = loadRoutingFromEnv(),
  baseUrl: string = process.env.OPENAI_BASE_URL ?? DEFAULT_CHAT_COMPLETIONS_URL,
): LLMProvider {
  // 路由表里若仍是非 OpenAI 模型名（如沿用了 deepseek-* / gemini-* / claude-*），按档位回落到
  // 当前在线的 OpenAI 模型。显式的 gpt-* / o* 等原样保留。
  const modelFor = (tier: ModelTier) => {
    const m = routing.models[tier];
    return isOpenAIModelName(m) ? m : PROVIDER_DEFAULTS.openai[tier];
  };

  return {
    name: "openai",
    async generateStructured<T>(args: StructuredArgs<T>): Promise<T> {
      const model = modelFor(args.tier);
      let lastError = "";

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
              messages: [
                { role: "system", content: args.system },
                { role: "user", content: user },
              ],
              response_format: { type: "json_object" },
            },
            args.tier,
          );
        } catch (e) {
          lastError = e instanceof Error ? e.message : "请求失败";
          if (attempt === MAX_ATTEMPTS - 1) throw new Error(`OpenAI 请求失败：${lastError}`);
          continue;
        }

        if (!posted.ok) {
          lastError = formatLlmHttpFailure(posted.status, posted.text);
          if (llmHttpShouldThrow(posted.status, attempt, MAX_ATTEMPTS)) {
            throw new Error(`OpenAI 请求失败：${lastError}`);
          }
          continue;
        }

        let data: { choices?: Array<{ message?: { content?: string } }> };
        try {
          data = JSON.parse(posted.text) as typeof data;
        } catch {
          lastError = "返回内容不是合法 JSON";
          if (attempt === MAX_ATTEMPTS - 1) throw new Error(`OpenAI 输出解析失败：${lastError}`);
          continue;
        }
        const content = data.choices?.[0]?.message?.content ?? "";

        let parsed: unknown;
        try {
          parsed = JSON.parse(content);
        } catch {
          lastError = "返回内容不是合法 JSON";
          if (attempt === MAX_ATTEMPTS - 1) throw new Error(`OpenAI 输出解析失败：${lastError}`);
          continue;
        }

        const result = args.schema.safeParse(parsed);
        if (result.success) return result.data;
        lastError = result.error.message;
        if (attempt === MAX_ATTEMPTS - 1) throw new Error(`OpenAI 输出不符合 schema：${lastError}`);
      }
      throw new Error("OpenAI 生成失败");
    },
  };
}
