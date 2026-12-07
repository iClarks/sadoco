import { describe, expect, it } from "vitest";
import { appendCreatedDeck, openCreatedDecks, sealCreatedDecks } from "../created-decks";

const SECRET = "claim-secret";

describe("创建者 cookie", () => {
  it("签名名单可以读回，篡改后变空", () => {
    const token = appendCreatedDeck(undefined, "deck_a", SECRET);
    expect(openCreatedDecks(token, SECRET)).toEqual(["deck_a"]);
    expect(openCreatedDecks(token, "other-secret")).toEqual([]);
    expect(openCreatedDecks(`${token}x`, SECRET)).toEqual([]);
    expect(openCreatedDecks(undefined, SECRET)).toEqual([]);
  });

  it("追加时去重，并丢掉更早的 id", () => {
    let token = sealCreatedDecks(
      Array.from({ length: 40 }, (_, i) => `deck_${i}`),
      SECRET,
    );
    token = appendCreatedDeck(token, "deck_new", SECRET);
    const ids = openCreatedDecks(token, SECRET);
    expect(ids).toHaveLength(40);
    expect(ids.at(-1)).toBe("deck_new");
    expect(ids).not.toContain("deck_0");
    token = appendCreatedDeck(token, "deck_new", SECRET);
    expect(openCreatedDecks(token, SECRET).filter((id) => id === "deck_new")).toHaveLength(1);
  });
});
