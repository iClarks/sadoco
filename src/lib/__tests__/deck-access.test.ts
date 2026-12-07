import { describe, expect, it } from "vitest";
import { fixtureDecks } from "@/schema/fixtures/decks";
import { redactDeckForViewer, viewerCanSeeAnswers } from "../deck-access";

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
});
