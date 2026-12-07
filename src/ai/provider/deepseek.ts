/**
 * DeepSeek 适配（OpenAI 兼容 /chat/completions）。配置 DEEPSEEK_API_KEY 即启用。
 * 用 JSON 模式产出结构化结果，按 Zod schema 校验，失败重试一次（附带错误反馈）。
 * 其他国产/海外模型可仿此扩展（见 docs/04-ai-pipeline.md 的模型路由）。
 */
import { formatLlmHttpFailure, llmHttpShouldThrow, postLlm } from "./http";
import { loadRoutingFromEnv, type LLMProvider, type ModelRouting, type StructuredArgs } from "./types";

const MAX_ATTEMPTS = 2;

export function createDeepSeekProvider(
  apiKey: string,
  routing: ModelRouting = loadRoutingFromEnv(),
  baseUrl: string = process.env.DEEPSEEK_BASE_URL ?? "https://api.deepseek.com/chat/completions",
): LLMProvider {
  return {
    name: "deepseek",
    async generateStructured<T>(args: StructuredArgs<T>): Promise<T> {
      const model = routing.models[args.tier];
      let lastError = "";

      for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
        const user =
          attempt === 0
            ? args.user
            : `${args.user}\n\n上一次输出无法通过校验，请严格只输出符合要求的 JSON。错误：${lastError}`;

        // deepseek-reasoner 忽略采样参数，仅对 chat 类附带 temperature。
        const isReasoner = model.startsWith("deepseek-reasoner");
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
              ...(isReasoner ? {} : { temperature: 0.6 }),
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

        let data: { choices?: Array<{ message?: { content?: string } }> };
        try {
          data = JSON.parse(posted.text) as typeof data;
        } catch {
          lastError = "返回内容不是合法 JSON";
          if (attempt === MAX_ATTEMPTS - 1) throw new Error(`DeepSeek 输出解析失败：${lastError}`);
          continue;
        }
        const content = data.choices?.[0]?.message?.content ?? "";

        let parsed: unknown;
        try {
          parsed = JSON.parse(content);
        } catch {
          lastError = "返回内容不是合法 JSON";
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
      // 不可达
      throw new Error("DeepSeek 生成失败");
    },
  };
}
