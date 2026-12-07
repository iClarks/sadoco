import { describe, expect, it } from "vitest";
import { buildPrintPath, signPrintGrant, verifyPrintGrant } from "../print-grant";

const SECRET = "print-secret";
const NOW = 1_700_000_000_000;

describe("打印授权", () => {
  it("所有者的签名能打开同一份课件，过期、错课件、错密钥都不行", () => {
    const grant = signPrintGrant("deck_a", SECRET, NOW);
    expect(verifyPrintGrant("deck_a", grant.exp, grant.sig, SECRET, NOW + 1_000)).toBe(true);
    expect(verifyPrintGrant("deck_b", grant.exp, grant.sig, SECRET, NOW + 1_000)).toBe(false);
    expect(verifyPrintGrant("deck_a", grant.exp, grant.sig, "nope", NOW + 1_000)).toBe(false);
    expect(verifyPrintGrant("deck_a", grant.exp, grant.sig, SECRET, NOW + 3 * 60_000)).toBe(false);
    expect(verifyPrintGrant("deck_a", undefined, undefined, SECRET, NOW)).toBe(false);
  });

  it("非所有者的打印地址不带答案授权和备注", () => {
    const path = buildPrintPath({
      deckId: "deck_a",
      layout: "portrait",
      notes: true,
      full: false,
      secret: SECRET,
      now: NOW,
    });
    const q = new URL(path, "http://localhost").searchParams;
    expect(q.get("layout")).toBe("portrait");
    expect(q.get("notes")).toBeNull();
    expect(q.get("sig")).toBeNull();
  });

  it("所有者的打印地址带有效签名，并在要求时带上备注", () => {
    const path = buildPrintPath({
      deckId: "deck_a",
      layout: "landscape",
      notes: true,
      full: true,
      secret: SECRET,
      now: NOW,
    });
    const q = new URL(path, "http://localhost").searchParams;
    expect(q.get("notes")).toBe("1");
    expect(verifyPrintGrant("deck_a", q.get("exp") ?? undefined, q.get("sig") ?? undefined, SECRET, NOW + 1_000)).toBe(
      true,
    );
  });
});