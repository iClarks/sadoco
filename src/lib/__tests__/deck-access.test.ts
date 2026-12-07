import { describe, expect, it } from "vitest";
import { fixtureDecks } from "@/schema/fixtures/decks";
import { canEditDeck, redactDeckForViewer, speakerNotesForViewer, viewerCanSeeAnswers } from "../deck-access";

describe("备课材料可见性", () => {
  it("只有所有者能看答案", () => {
    expect(viewerCanSeeAnswers("u1", "u1")).toBe(true);
    expect(viewerCanSeeAnswers("u2", "u1")).toBe(false);
    expect(viewerCanSeeAnswers(undefined, "u1")).toBe(false);
    expect(viewerCanSeeAnswers("u1", null)).toBe(false);
  });

  it("非所有者的副本去掉判断题答案、解析和备注，且不改原件", () => {
    const deck = structuredClone(fixtureDecks[1]);
    const original = structuredClone(deck);
    const redacted = redactDeckForViewer(deck, null, "u_owner");
    expect(deck).toEqual(original);

    const tf = redacted.sections
      .flatMap((s) => s.slides)
      .flatMap((sl) => sl.blocks)
      .find((b) => b.type === "trueFalse");
    expect(tf && "answer" in tf ? tf.answer : "missing").toBeUndefined();
    expect(tf && "explanation" in tf ? tf.explanation : "missing").toBeUndefined();
    expect(redacted.sections.every((s) => s.slides.every((sl) => sl.speakerNotes === undefined))).toBe(
      true,
    );

    const full = redactDeckForViewer(deck, "u_owner", "u_owner");
    expect(full).toBe(deck);
  });

  it("未认领课件只有创建者会话能编辑，所有者仍可编辑自己的", () => {
    expect(canEditDeck({ userId: "u1", ownerId: null, creatorCookieOwnsDeck: true })).toBe(true);
    expect(canEditDeck({ userId: "u2", ownerId: null, creatorCookieOwnsDeck: false })).toBe(false);
    expect(canEditDeck({ userId: undefined, ownerId: null, creatorCookieOwnsDeck: true })).toBe(false);
    expect(canEditDeck({ userId: "u1", ownerId: "u1", creatorCookieOwnsDeck: false })).toBe(true);
    expect(canEditDeck({ userId: "u2", ownerId: "u1", creatorCookieOwnsDeck: true })).toBe(false);
  });

  it("播放页备注只留给所有者", () => {
    const notes = ["讲给老师看"];
    expect(speakerNotesForViewer(notes, "u1", "u1")).toEqual(notes);
    expect(speakerNotesForViewer(notes, "u2", "u1")).toEqual([]);
    expect(speakerNotesForViewer(notes, undefined, null)).toEqual([]);
  });
});
