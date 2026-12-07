/**
 * DeepSeek 适配（OpenAI 兼容 /chat/completions）。配置 DEEPSEEK_API_KEY 即启用。
 * 用 JSON 模式产出结构化结果，按 Zod schema 校验，失败重试一次（附带错误反馈）。
 * 其他国产/海外模型可仿此扩展（见 docs/04-ai-pipeline.md 的模型路由）。
 *
 * deepseek-chat / deepseek-reasoner 已于 2026-07-24 停用。当前名字是 deepseek-flash
 * 与 deepseek-v4-pro。思考模式默认开启，结构化 JSON 会变慢并挤占输出，所以这里关掉，
 * 并按档位给出 max_tokens（非思考模式不设时默认只有 8K）。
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

const MAX_TOKENS: Record<ModelTier, number> = {
  light: 8_192,
  standard: 16_384,
  heavy: 32_768,
};
const MAX_TOKENS_CAP = 65_536;

/** 已停用，或只是临时兼容别名。发出去会 400，或不应再当默认。 */
const RETIRED_MODELS = new Set([
  "deepseek-chat",
  "deepseek-reasoner",
  "deepseek-coder",
  "deepseek-v4-flash",
  "deepseek-v4-flash-vision-exp",
]);

export function deepseekModelFor(tier: ModelTier, routing: ModelRouting): string {
  const name = routing.models[tier].trim();
  if (name === "deepseek-flash" || name === "deepseek-v4-pro") return name;
  if (RETIRED_MODELS.has(name) || !name.startsWith("deepseek-")) {
    return PROVIDER_DEFAULTS.deepseek[tier];
  }
  return name;
}

interface DeepSeekChoice {
  finish_reason?: string;
  message?: { content?: string };
}

export function createDeepSeekProvider(
  apiKey: string,
  routing: ModelRouting = loadRoutingFromEnv(),
  baseUrl: string = process.env.DEEPSEEK_BASE_URL ?? "https://api.deepseek.com/chat/completions",
): LLMProvider {
  return {
    name: "deepseek",
    async generateStructured<T>(args: StructuredArgs<T>): Promise<T> {
      const model = deepseekModelFor(args.tier, routing);
      let lastError = "";
      let maxTokens = MAX_TOKENS[args.tier];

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
              messages: [
                { role: "system", content: args.system },
                { role: "user", content: user },
              ],
              response_format: { type: "json_object" },
              temperature: 0.6,
              thinking: { type: "disabled" },
            },
            args.tier,
          );
        } catch (e) {
          lastError = e instanceof Error ? e.message : "请求失败";
          if (attempt === MAX_ATTEMPTS - 1) throw new Error(`DeepSeek 请求失败：${lastError}`);
          continue;
        }

        if (!posted.ok) {
          lastError = formatLlmHttpFailure(posted.status, posted.text);
          if (llmHttpShouldThrow(posted.status, attempt, MAX_ATTEMPTS)) {
            throw new Error(`DeepSeek 请求失败：${lastError}`);
          }
          continue;
        }

        let data: { choices?: DeepSeekChoice[] };
        try {
          data = JSON.parse(posted.text) as typeof data;
        } catch {
          lastError = "返回内容不是合法 JSON";
          if (attempt === MAX_ATTEMPTS - 1) throw new Error(`DeepSeek 输出解析失败：${lastError}`);
          continue;
        }
        const choice = data.choices?.[0];
        if (choice?.finish_reason === "length") {
          maxTokens = Math.min(maxTokens * 2, MAX_TOKENS_CAP);
        }
        const content = (choice?.message?.content ?? "").trim();

        let parsed: unknown;
        try {
          if (!content) throw new Error(choice?.finish_reason === "length" ? "输出被 max_tokens 截断" : "返回内容为空");
          parsed = JSON.parse(content);
        } catch (e) {
          lastError = e instanceof Error ? e.message : "返回内容不是合法 JSON";
          if (attempt === MAX_ATTEMPTS - 1) throw new Error(`DeepSeek 输出解析失败：${lastError}`);
          continue;
        }

        const result = args.schema.safeParse(parsed);
        if (result.success) return result.data;
        lastError = result.error.message;
        if (attempt === MAX_ATTEMPTS - 1) {
          throw new Error(`DeepSeek 输出不符合 schema：${lastError}`);
        }
      }
      throw new Error("DeepSeek 生成失败");
    },
  };
}
