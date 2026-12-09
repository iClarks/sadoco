import { describe, expect, it } from "vitest";
import {
  CREATED_DECKS_COOKIE,
  LEGACY_CREATED_DECKS_COOKIE,
  appendCreatedDeck,
  createdDeckIdsFromRequest,
  createdDeckTokenFromHeader,
  mergedCreatedDeckIds,
  openCreatedDecks,
  sealCreatedDecks,
} from "../created-decks";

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

  it("仍认改名前的创建者 cookie，并在写下新 cookie 时带上那些 id", () => {
    expect(CREATED_DECKS_COOKIE).toBe("saydoco_created");
    expect(LEGACY_CREATED_DECKS_COOKIE).toBe("sadoco_created");
    const legacy = sealCreatedDecks(["deck_old"], SECRET);
    const header = `${LEGACY_CREATED_DECKS_COOKIE}=${legacy}`;
    const prev = process.env.AUTH_SECRET;
    process.env.AUTH_SECRET = SECRET;
    try {
      const req = new Request("http://localhost/api/decks", { headers: { cookie: header } });
      expect(createdDeckIdsFromRequest(req)).toEqual(["deck_old"]);
    } finally {
      if (prev === undefined) delete process.env.AUTH_SECRET;
      else process.env.AUTH_SECRET = prev;
    }

    const next = appendCreatedDeck(createdDeckTokenFromHeader(header, SECRET), "deck_new", SECRET);
    expect(openCreatedDecks(next, SECRET)).toEqual(["deck_old", "deck_new"]);
    expect(mergedCreatedDeckIds(next, legacy, SECRET)).toEqual(["deck_old", "deck_new"]);
  });
});
