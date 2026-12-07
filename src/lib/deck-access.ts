/**
 * 课件「链接即可读」只覆盖讲授内容。参考答案与演讲者备注是备课材料，
 * 仅所有者可见。匿名课件（owner 为 null）在被认领前不对任何登录者开放这些字段。
 */
import type { Block, Deck } from "@/schema/types";

export function viewerCanSeeAnswers(
  userId: string | null | undefined,
  ownerId: string | null,
): boolean {
  return Boolean(userId) && ownerId !== null && ownerId === userId;
}

/**
 * 已归属课件只有所有者可改。
 * 尚未归属的课件只有创建它的浏览器会话可认领；其他登录用户不行。
 */
export function canEditDeck(input: {
  userId: string | null | undefined;
  ownerId: string | null;
  creatorCookieOwnsDeck: boolean;
}): boolean {
  if (!input.userId) return false;
  if (input.ownerId) return input.ownerId === input.userId;
  return input.creatorCookieOwnsDeck;
}

/** 播放页备注只交给所有者。非所有者得到空数组，避免备注进入客户端载荷。 */
export function speakerNotesForViewer<T>(
  notes: T[],
  userId: string | null | undefined,
  ownerId: string | null,
): T[] {
  return viewerCanSeeAnswers(userId, ownerId) ? notes : [];
}

function redactBlock(block: Block): Block {
  if (block.type === "mcq") {
    return { ...block, answerIndex: undefined, explanation: undefined } as unknown as Block;
  }
  if (block.type === "trueFalse") {
    return { ...block, answer: undefined, explanation: undefined } as unknown as Block;
  }
  if (block.type === "quiz") {
    return {
      ...block,
      questions: block.questions.map((q) => ({
        ...q,
        answerIndex: undefined,
        explanation: undefined,
      })),
    } as unknown as Block;
  }
  return block;
}

/** 非所有者拿到的副本去掉答案、解析和演讲者备注。不修改入参（内存库与调用方共享引用）。 */
export function redactDeckForViewer(
  deck: Deck,
  userId: string | null | undefined,
  ownerId: string | null,
): Deck {
  if (viewerCanSeeAnswers(userId, ownerId)) return deck;
  return {
    ...deck,
    sections: deck.sections.map((section) => ({
      ...section,
      slides: section.slides.map((slide) => ({
        ...slide,
        speakerNotes: undefined,
        blocks: slide.blocks.map(redactBlock),
      })),
    })),
  };
}
