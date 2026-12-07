/**
 * PUT /api/decks/[id] 访问控制路由测试（内存模式，CI 无需 DB）。
 * 覆盖 401（未登录）/403（他人课件）/认领（匿名课件）/id 校验/version 自增。
 */
import { describe, expect, it, vi, beforeEach } from "vitest";
import type { Deck } from "@/schema/types";
import { fixtureDecks } from "@/schema/fixtures/decks";

// 必须在导入被测路由前 mock，使路由内的 auth 指向可控实现（避免加载真实 NextAuth）。
vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { auth } from "@/auth";
import { CREATED_DECKS_COOKIE, appendCreatedDeck } from "@/lib/created-decks";
import { getDeckRecord, newDeckId, saveDeck } from "@/lib/deck-store";
import { GET, PUT } from "../[id]/route";

const CLAIM_SECRET = "test-secret-for-claim";

const mockedAuth = vi.mocked(auth);

function makeDeck(id: string, overrides: Partial<Deck> = {}): Deck {
  return { ...structuredClone(fixtureDecks[0]), id, version: 1, ...overrides };
}

function putReq(id: string, body: unknown, cookie?: string): Request {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (cookie) headers.cookie = cookie;
  return new Request(`http://localhost/api/decks/${id}`, {
    method: "PUT",
    headers,
    body: JSON.stringify(body),
  });
}

function creatorCookie(deckId: string): string {
  return `${CREATED_DECKS_COOKIE}=${appendCreatedDeck(undefined, deckId, CLAIM_SECRET)}`;
}

function params(id: string) {
  return { params: Promise.resolve({ id }) };
}

beforeEach(() => {
  mockedAuth.mockReset();
  process.env.AUTH_SECRET = CLAIM_SECRET;
});

describe("PUT /api/decks/[id] 写保护", () => {
  it("未登录返回 401", async () => {
    const id = newDeckId();
    await saveDeck(makeDeck(id), { ownerId: null });
    mockedAuth.mockResolvedValue(null as never);
    const res = await PUT(putReq(id, makeDeck(id)), params(id));
    expect(res.status).toBe(401);
  });

  it("编辑他人课件返回 403", async () => {
    const id = newDeckId();
    await saveDeck(makeDeck(id), { ownerId: "u_owner" });
    mockedAuth.mockResolvedValue({ user: { id: "u_other" } } as never);
    const res = await PUT(putReq(id, makeDeck(id)), params(id));
    expect(res.status).toBe(403);
  });

  it("其他登录用户不能认领匿名课件", async () => {
    const id = newDeckId();
    await saveDeck(makeDeck(id, { version: 1 }), { ownerId: null });
    mockedAuth.mockResolvedValue({ user: { id: "u_other" } } as never);
    const res = await PUT(putReq(id, makeDeck(id, { version: 1 })), params(id));
    expect(res.status).toBe(403);
    expect((await getDeckRecord(id))?.ownerId).toBeNull();
  });

  it("创建者 cookie 可以认领匿名课件：200，owner 写入，version 自增", async () => {
    const id = newDeckId();
    await saveDeck(makeDeck(id, { version: 1 }), { ownerId: null });
    mockedAuth.mockResolvedValue({ user: { id: "u_me" } } as never);
    const res = await PUT(putReq(id, makeDeck(id, { version: 1 }), creatorCookie(id)), params(id));
    expect(res.status).toBe(200);
    const json = (await res.json()) as { version: number };
    expect(json.version).toBe(2);
    const rec = await getDeckRecord(id);
    expect(rec?.ownerId).toBe("u_me");
  });

  it("别的课件的创建者 cookie 不能认领这一份", async () => {
    const id = newDeckId();
    await saveDeck(makeDeck(id, { version: 1 }), { ownerId: null });
    mockedAuth.mockResolvedValue({ user: { id: "u_me" } } as never);
    const res = await PUT(putReq(id, makeDeck(id, { version: 1 }), creatorCookie("deck_other")), params(id));
    expect(res.status).toBe(403);
    expect((await getDeckRecord(id))?.ownerId).toBeNull();
  });

  it("owner 本人编辑：200", async () => {
    const id = newDeckId();
    await saveDeck(makeDeck(id, { version: 1 }), { ownerId: "u_me" });
    mockedAuth.mockResolvedValue({ user: { id: "u_me" } } as never);
    const res = await PUT(putReq(id, makeDeck(id, { version: 1 })), params(id));
    expect(res.status).toBe(200);
  });

  it("body.id 与路径 id 不一致返回 400", async () => {
    const id = newDeckId();
    await saveDeck(makeDeck(id), { ownerId: "u_me" });
    mockedAuth.mockResolvedValue({ user: { id: "u_me" } } as never);
    const res = await PUT(putReq(id, makeDeck("deck_mismatch")), params(id));
    expect(res.status).toBe(400);
  });

  it("非所有者读取时去掉判断题答案和备注", async () => {
    const id = newDeckId();
    await saveDeck(makeDeck(id), { ownerId: "u_owner" });
    mockedAuth.mockResolvedValue(null as never);
    const res = await GET(new Request(`http://localhost/api/decks/${id}`), params(id));
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      deck: { sections: Array<{ slides: Array<{ speakerNotes?: string; blocks: Array<Record<string, unknown>> }> }> };
    };
    const slides = json.deck.sections.flatMap((s) => s.slides);
    expect(slides.every((sl) => sl.speakerNotes === undefined)).toBe(true);
    const mcq = slides.flatMap((sl) => sl.blocks).find((b) => b.type === "mcq");
    expect(mcq?.answerIndex).toBeUndefined();
    expect(mcq?.explanation).toBeUndefined();
  });

  it("所有者读取时保留答案", async () => {
    const id = newDeckId();
    await saveDeck(makeDeck(id), { ownerId: "u_owner" });
    mockedAuth.mockResolvedValue({ user: { id: "u_owner" } } as never);
    const res = await GET(new Request(`http://localhost/api/decks/${id}`), params(id));
    const json = (await res.json()) as {
      deck: { sections: Array<{ slides: Array<{ speakerNotes?: string; blocks: Array<Record<string, unknown>> }> }> };
    };
    const slides = json.deck.sections.flatMap((s) => s.slides);
    expect(slides.some((sl) => typeof sl.speakerNotes === "string")).toBe(true);
    const mcq = slides.flatMap((sl) => sl.blocks).find((b) => b.type === "mcq");
    expect(mcq?.answerIndex).toBe(1);
  });

  it("不存在的课件返回 404", async () => {
    const id = newDeckId();
    mockedAuth.mockResolvedValue({ user: { id: "u_me" } } as never);
    const res = await PUT(putReq(id, makeDeck(id)), params(id));
    expect(res.status).toBe(404);
  });
});
