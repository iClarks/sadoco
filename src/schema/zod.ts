/**
 * 课件数据模型 · Zod 运行时校验
 *
 * 与 types.ts 同源。用途：
 *  1. LLM 产出 → 解析校验 → 不合规则重试/修复（见 docs/04-ai-pipeline.md）
 *  2. 持久化前再校验，保证库中数据始终合法
 *  3. 经 zod-to-json-schema 转换后作为 LLM 结构化生成的约束
 *
 * 通过 z.infer 反推的类型应与 types.ts 保持一致（CI 可加同构断言测试）。
 */
import { z } from "zod";

/**
 * 媒体 src 白名单：仅允许 https、站内相对路径、data:image。
 * 课件内容可能来自 LLM（用户一句话经模型产出）或 PPT 导入，渲染层会直接用作 <img>/<video> 的 src，
 * 故在 schema 边界堵住 javascript:/不可信协议（同时作用于「LLM 产出校验」与「持久化前复校验」两条路径）。
 */
export const safeMediaSrc = z
  .string()
  .max(2048)
  .refine(
    (s) => /^https:\/\//i.test(s) || s.startsWith("/") || /^data:image\//i.test(s),
    { message: "src 仅允许 https、站内相对路径或 data:image" },
  );

// ===== 枚举 =====

export const gradeLevelSchema = z.enum([
  "preschool",
  "primary",
  "junior",
  "senior",
  "vocational",
  "higher",
  "adult",
]);

export const deckSourceSchema = z.enum(["prompt", "pptx-import"]);

export const pedagogyRoleSchema = z.enum([
  "cover",
  "intro",
  "explain",
  "example",
  "interaction",
  "summary",
]);

export const slideLayoutSchema = z.enum([
  "title",
  "single",
  "two-column",
  "media-left",
  "media-right",
  "media-full",
  "centered",
]);

export const slideTransitionSchema = z.enum(["none", "fade", "slide"]);

// ===== 内容块 =====

const blockBase = { id: z.string().min(1).max(80) };

export const headingBlockSchema = z.object({
  ...blockBase,
  type: z.literal("heading"),
  level: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  text: z.string().max(500),
});

export const textBlockSchema = z.object({
  ...blockBase,
  type: z.literal("text"),
  text: z.string().max(5000),
  emphasis: z.boolean().optional(),
});

export const bulletListBlockSchema = z.object({
  ...blockBase,
  type: z.literal("bulletList"),
  ordered: z.boolean().optional(),
  items: z.array(z.string().max(2000)).max(50),
});

export const imageBlockSchema = z.object({
  ...blockBase,
  type: z.literal("image"),
  src: safeMediaSrc,
  alt: z.string().max(500).optional(),
  caption: z.string().max(500).optional(),
});

export const codeBlockSchema = z.object({
  ...blockBase,
  type: z.literal("code"),
  language: z.string().max(50),
  code: z.string().max(20000),
});

export const quoteBlockSchema = z.object({
  ...blockBase,
  type: z.literal("quote"),
  text: z.string().max(5000),
  cite: z.string().max(200).optional(),
});

export const tableBlockSchema = z.object({
  ...blockBase,
  type: z.literal("table"),
  headers: z.array(z.string().max(500)).max(20),
  rows: z.array(z.array(z.string().max(2000)).max(20)).max(200),
});

export const mediaBlockSchema = z.object({
  ...blockBase,
  type: z.literal("media"),
  kind: z.enum(["video", "audio"]),
  src: safeMediaSrc,
});

export const formulaBlockSchema = z.object({
  ...blockBase,
  type: z.literal("formula"),
  latex: z.string().max(4000),
});

export const contentBlockSchema = z.discriminatedUnion("type", [
  headingBlockSchema,
  textBlockSchema,
  bulletListBlockSchema,
  imageBlockSchema,
  codeBlockSchema,
  quoteBlockSchema,
  tableBlockSchema,
  mediaBlockSchema,
  formulaBlockSchema,
]);

// ===== 互动块 =====

const interactiveRuntimeSchema = z.object({
  live: z.boolean(),
  sessionId: z.string().optional(),
});

const interactiveBase = {
  ...blockBase,
  prompt: z.string().max(4000),
  runtime: interactiveRuntimeSchema.optional(),
};

export const pollBlockSchema = z.object({
  ...interactiveBase,
  type: z.literal("poll"),
  options: z.array(z.string().max(500)).max(20),
  multi: z.boolean().optional(),
});

export const mcqBlockSchema = z.object({
  ...interactiveBase,
  type: z.literal("mcq"),
  options: z.array(z.string().max(500)).max(20),
  answerIndex: z.number().int().nonnegative(),
  explanation: z.string().max(4000).optional(),
});

export const trueFalseBlockSchema = z.object({
  ...interactiveBase,
  type: z.literal("trueFalse"),
  answer: z.boolean(),
  explanation: z.string().max(4000).optional(),
});

export const quizBlockSchema = z.object({
  ...interactiveBase,
  type: z.literal("quiz"),
  questions: z.array(mcqBlockSchema).max(50),
  timeLimitSec: z.number().int().positive().optional(),
});

export const discussionWallBlockSchema = z.object({
  ...interactiveBase,
  type: z.literal("discussionWall"),
  mode: z.enum(["danmu", "list"]),
});

export const wordCloudBlockSchema = z.object({
  ...interactiveBase,
  type: z.literal("wordCloud"),
});

export const interactiveBlockSchema = z.discriminatedUnion("type", [
  pollBlockSchema,
  mcqBlockSchema,
  trueFalseBlockSchema,
  quizBlockSchema,
  discussionWallBlockSchema,
  wordCloudBlockSchema,
]);

// 全部块（内容 + 互动）
export const blockSchema = z.union([contentBlockSchema, interactiveBlockSchema]);

// ===== 节 / 页 / 顶层 =====

export const slideSchema = z.object({
  id: z.string().min(1).max(80),
  layout: slideLayoutSchema,
  blocks: z.array(blockSchema).max(50),
  // 与 draftSlideSchema.speakerNotes 上限对齐，避免「入站合法但精修产物校验不过」的非对称
  speakerNotes: z.string().max(2000).optional(),
  transition: slideTransitionSchema.optional(),
  pedagogyRole: pedagogyRoleSchema.optional(),
});

export const sectionSchema = z.object({
  id: z.string().min(1).max(80),
  title: z.string().max(200),
  summary: z.string().max(2000).optional(),
  slides: z.array(slideSchema).max(50),
});

export const deckMetaSchema = z.object({
  title: z.string().max(300),
  subject: z.string().max(80).optional(),
  gradeLevel: gradeLevelSchema.optional(),
  durationMinutes: z.number().int().positive().optional(),
  language: z.string().max(35).default("zh-CN"),
  objectives: z.array(z.string().max(500)).max(30).optional(),
  source: deckSourceSchema,
});

export const deckSchema = z.object({
  id: z.string().min(1).max(80),
  version: z.number().int().nonnegative(),
  meta: deckMetaSchema,
  templateId: z.string().min(1).max(64),
  theme: z
    .object({
      colors: z
        .object({
          primary: z.string().max(32),
          secondary: z.string().max(32),
          accent: z.string().max(32),
          background: z.string().max(32),
          surface: z.string().max(32),
          text: z.string().max(32),
          muted: z.string().max(32),
        })
        .partial()
        .optional(),
      fontFamily: z
        .object({ heading: z.string().max(200).optional(), body: z.string().max(200).optional() })
        .optional(),
      fontScale: z.number().min(0.5).max(2).optional(),
      logoUrl: safeMediaSrc.optional(), // 校徽作为 <img src> 渲染，复用媒体白名单（https/相对/data:image）
    })
    .optional(),
  sections: z.array(sectionSchema).max(50),
  createdAt: z.string().max(40),
  updatedAt: z.string().max(40),
}).superRefine(checkMcqBounds);

// 大纲（生成流水线 M2 用，轻量结构）
export const outlineSchema = z.object({
  title: z.string().max(200),
  sections: z
    .array(
      z.object({
        title: z.string().max(200),
        points: z.array(z.string().max(1000)).max(20),
        pedagogyRole: pedagogyRoleSchema.optional(),
      }),
    )
    .max(30),
});

export type DeckParsed = z.infer<typeof deckSchema>;
export type OutlineParsed = z.infer<typeof outlineSchema>;

// ===== 跨字段校验：mcq/quiz 的 answerIndex 不得越界 =====
// 不直接给 *BlockSchema 挂 refine（它们要被 discriminatedUnion 与 .omit/.extend 复用），
// 而在聚合边界（Deck / 草稿页）统一做超精校验。

function addMcqBoundIssues(blocks: readonly unknown[], ctx: z.RefinementCtx, base: (string | number)[]) {
  blocks.forEach((blk, bi) => {
    const b = blk as { type?: string; options?: unknown[]; answerIndex?: number; questions?: unknown[] };
    if (
      b.type === "mcq" &&
      Array.isArray(b.options) &&
      typeof b.answerIndex === "number" &&
      b.answerIndex >= b.options.length
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "answerIndex 超出 options 范围",
        path: [...base, bi, "answerIndex"],
      });
    }
    if (b.type === "quiz" && Array.isArray(b.questions)) {
      b.questions.forEach((qq, qi) => {
        const q = qq as { options?: unknown[]; answerIndex?: number };
        if (
          Array.isArray(q.options) &&
          typeof q.answerIndex === "number" &&
          q.answerIndex >= q.options.length
        ) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "quiz answerIndex 超出 options 范围",
            path: [...base, bi, "questions", qi, "answerIndex"],
          });
        }
      });
    }
  });
}

/** 用于 deckSchema.superRefine：遍历全 deck 校验 mcq/quiz 答案下标。 */
export function checkMcqBounds(
  deck: { sections: ReadonlyArray<{ slides: ReadonlyArray<{ blocks: readonly unknown[] }> }> },
  ctx: z.RefinementCtx,
) {
  deck.sections.forEach((s, si) =>
    s.slides.forEach((sl, li) =>
      addMcqBoundIssues(sl.blocks, ctx, ["sections", si, "slides", li, "blocks"]),
    ),
  );
}

/** 用于 draftSlideSchema.superRefine：校验单页（精修产出）的 mcq/quiz 答案下标。 */
export function checkSlideMcqBounds(slide: { blocks: readonly unknown[] }, ctx: z.RefinementCtx) {
  addMcqBoundIssues(slide.blocks, ctx, ["blocks"]);
}
