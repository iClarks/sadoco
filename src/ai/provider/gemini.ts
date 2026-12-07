/**
 * Gemini 适配（Google Generative Language 的 OpenAI 兼容端点）。配置 GEMINI_API_KEY 即启用
 * （并设 LLM_DEFAULT_PROVIDER=gemini）。用 JSON 模式产出结构化结果，按 Zod 校验，失败重试一次。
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

// 思考 token 计入 max_tokens。3.5 Flash-Lite / 3.6 Flash / 3.8 Flash 的输出上限都是 65536。
// 上限过低时思考会把正文挤空（例如 maxOutputTokens=64 时 thoughts 用掉 60，finishReason=MAX_TOKENS，content 为空），
// 结构化 JSON 和随后的一次修复重试都无法解析。这里用模型上限，而不是逼模型写满。
const MAX_OUTPUT_TOKENS = 65_536;

/** 显式的当前代 gemini-3* 原样保留。gemini-2.5-* 等已停用名，以及 deepseek-* 等残留，不算。 */
function isCurrentGeminiModel(name: string): boolean {
  return name.trim().startsWith("gemini-3");
}

export function createGeminiProvider(
  apiKey: string,
  routing: ModelRouting = loadRoutingFromEnv(),
  baseUrl: string = process.env.GEMINI_BASE_URL ??
    "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
): LLMProvider {
  // 与 Claude 适配相同：残留的非当前模型名按档位回落到默认，显式的当前代名称原样保留。
  const modelFor = (tier: ModelTier) => {
    const m = routing.models[tier];
    return isCurrentGeminiModel(m) ? m.trim() : PROVIDER_DEFAULTS.gemini[tier];
  };

  return {
    name: "gemini",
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
              max_tokens: MAX_OUTPUT_TOKENS,
              messages: [
                { role: "system", content: args.system },
                { role: "user", content: user },
              ],
              response_format: { type: "json_object" },
              temperature: 0.6,
            },
            args.tier,
          );
        } catch (e) {
          lastError = e instanceof Error ? e.message : "请求失败";
          if (attempt === MAX_ATTEMPTS - 1) throw new Error(`Gemini 请求失败：${lastError}`);
          continue;
        }

        if (!posted.ok) {
          lastError = formatLlmHttpFailure(posted.status, posted.text);
          if (llmHttpShouldThrow(posted.status, attempt, MAX_ATTEMPTS)) {
            throw new Error(`Gemini 请求失败：${lastError}`);
          }
          continue;
        }

        let data: { choices?: Array<{ message?: { content?: string } }> };
        try {
          data = JSON.parse(posted.text) as typeof data;
        } catch {
          lastError = "返回内容不是合法 JSON";
          if (attempt === MAX_ATTEMPTS - 1) throw new Error(`Gemini 输出解析失败：${lastError}`);
          continue;
        }
        const content = data.choices?.[0]?.message?.content ?? "";

        let parsed: unknown;
        try {
          parsed = JSON.parse(content);
        } catch {
          lastError = "返回内容不是合法 JSON";
          if (attempt === MAX_ATTEMPTS - 1) throw new Error(`Gemini 输出解析失败：${lastError}`);
          continue;
        }

        const result = args.schema.safeParse(parsed);
        if (result.success) return result.data;
        lastError = result.error.message;
        if (attempt === MAX_ATTEMPTS - 1) throw new Error(`Gemini 输出不符合 schema：${lastError}`);
      }
      throw new Error("Gemini 生成失败");
    },
  };
}
