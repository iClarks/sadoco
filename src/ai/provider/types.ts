/**
 * LLM Provider 抽象层
 *
 * 目标（docs/04-ai-pipeline.md）：默认国产模型、合规可控；按任务分级路由；不绑定厂商。
 * generateStructured 强制产出贴合 Zod schema 的合规对象（解析+校验+一次修复重试）。
 *
 * 每次调用同时携带：
 *  - system/user/schema：真实模型据此生成；
 *  - mock：无 Key（离线/CI）时由 MockProvider 据此确定性合成，保证全流程可跑通。
 */
import type { ZodType } from "zod";

export type ModelTier = "light" | "standard" | "heavy";

/** Mock 合成配方：key 决定合成什么，input 提供素材。真实 Provider 忽略它。 */
export interface MockRecipe {
  key: "intent" | "outline" | "section" | "validate" | "refine" | "coursePlan" | "courseScene";
  input: unknown;
}

export interface StructuredArgs<T> {
  system: string;
  user: string;
  schema: ZodType<T>;
  tier: ModelTier;
  mock: MockRecipe;
}

export interface LLMProvider {
  readonly name: string;
  generateStructured<T>(args: StructuredArgs<T>): Promise<T>;
}

/** 模型路由表：任务档位 → 具体模型名（来自环境变量）。 */
export interface ModelRouting {
  provider: string;
  models: Record<ModelTier, string>;
}

// 各 Provider 的分级默认模型（仅在未显式配置 LLM_MODEL_* 时生效）。
// 注意：使用当前在线的模型名，避免写死已停用的版本（如 gemini-2.5-*、gemini-1.5-*、claude-3-*、claude-sonnet-4-5、gpt-4o、gpt-5、o3）。
// Claude 的 claude / anthropic 是同一套默认值（provider id 与别名）。
const CLAUDE_MODELS: Record<ModelTier, string> = {
  // 2026-12 在线快照：Haiku 5.5 低延迟，Sonnet 5.5 均衡，Opus 5.5 更强。
  // 长程推理可显式设 LLM_MODEL_HEAVY=claude-fable-5-2。
  light: "claude-haiku-5-5",
  standard: "claude-sonnet-5-5",
  heavy: "claude-opus-5-5",
};

const OPENAI_MODELS: Record<ModelTier, string> = {
  // 2026-12 官方 Chat Completions 在线模型（developers.openai.com/api/docs/models）：
  // Luna 高吞吐低成本，Sol 性价比，Astra 最强。不用已宣布停用的 gpt-5 / gpt-4o / o3。
  light: "gpt-6-luna",
  standard: "gpt-6.2-sol",
  heavy: "gpt-6.2-astra",
};

const GEMINI_MODELS: Record<ModelTier, string> = {
  // 2026-12 Generative Language API v1beta。gemini-2.5-* 对新 Key 返回 404。
  // standard 用 gemini-3.6-flash：官方已把 gemini-3.5-flash 转到这个稳定 ID（非 preview）。
  // heavy 用 gemini-3.8-flash（2.5 Pro 的替代）。不用 TTS / image / preview 变体。
  light: "gemini-3.5-flash-lite",
  standard: "gemini-3.6-flash",
  heavy: "gemini-3.8-flash",
};

const PROVIDER_DEFAULTS: Record<string, Record<ModelTier, string>> = {
  // 2026-07-24 起 deepseek-chat / deepseek-reasoner 已停用（请求 400 Model Not Exist）。
  // light/standard 用 deepseek-flash（V4.1 Flash）；heavy 用 deepseek-v4-pro。
  // 结构化调用在适配层关闭思考，避免默认 high effort 打满档位超时。
  deepseek: { light: "deepseek-flash", standard: "deepseek-flash", heavy: "deepseek-v4-pro" },
  gemini: GEMINI_MODELS,
  claude: CLAUDE_MODELS,
  anthropic: CLAUDE_MODELS,
  openai: OPENAI_MODELS,
};

export function loadRoutingFromEnv(
  env: Record<string, string | undefined> = process.env,
): ModelRouting {
  const provider = env.LLM_DEFAULT_PROVIDER ?? "deepseek";
  const d = PROVIDER_DEFAULTS[provider] ?? PROVIDER_DEFAULTS.deepseek;
  return {
    provider,
    models: {
      light: env.LLM_MODEL_LIGHT ?? d.light,
      standard: env.LLM_MODEL_STANDARD ?? d.standard,
      heavy: env.LLM_MODEL_HEAVY ?? d.heavy,
    },
  };
}

export { PROVIDER_DEFAULTS };
