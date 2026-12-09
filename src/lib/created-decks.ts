/**
 * 匿名课件的创建者证明。
 * 未登录时创建的课件 owner 为 null。把课件 id 放进 HttpOnly、HMAC 签名的 cookie，
 * 之后只有这个浏览器会话能认领并编辑。签名用 AUTH_SECRET，别人改不了名单。
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export const CREATED_DECKS_COOKIE = "saydoco_created";
/** 改名前的创建者 cookie。过期之前仍然认。 */
export const LEGACY_CREATED_DECKS_COOKIE = "sadoco_created";
const MAX_IDS = 40;

function sign(secret: string, payload: string): string {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

export function sealCreatedDecks(ids: string[], secret: string): string {
  const payload = JSON.stringify(ids);
  return `${Buffer.from(payload).toString("base64url")}.${sign(secret, payload)}`;
}

/** 签名不对或格式坏时返回空名单（拒绝认领，而不是抛给页面）。 */
export function openCreatedDecks(token: string | undefined, secret: string | undefined): string[] {
  if (!token || !secret) return [];
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return [];
  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  let payload: string;
  try {
    payload = Buffer.from(body, "base64url").toString("utf8");
  } catch {
    return [];
  }
  const expected = sign(secret, payload);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return [];
  try {
    const ids = JSON.parse(payload) as unknown;
    if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string" || !id)) return [];
    return ids;
  } catch {
    return [];
  }
}

export function appendCreatedDeck(token: string | undefined, deckId: string, secret: string): string {
  const ids = openCreatedDecks(token, secret).filter((id) => id !== deckId);
  ids.push(deckId);
  return sealCreatedDecks(ids.slice(-MAX_IDS), secret);
}

/** 两枚 cookie 里的课件 id。当前 cookie 的名单排在后面，截断时优先保住较新的。 */
export function mergedCreatedDeckIds(
  current: string | undefined,
  legacy: string | undefined,
  secret: string | undefined,
): string[] {
  const ids = openCreatedDecks(legacy, secret);
  const seen = new Set(ids);
  for (const id of openCreatedDecks(current, secret)) {
    if (seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

/** 把两枚 cookie 合成一个 token，新写下的 cookie 仍带着旧名单。 */
export function createdDeckTokenFromHeader(header: string | null, secret: string): string | undefined {
  const ids = mergedCreatedDeckIds(
    cookieValue(header, CREATED_DECKS_COOKIE),
    cookieValue(header, LEGACY_CREATED_DECKS_COOKIE),
    secret,
  );
  if (!ids.length) return undefined;
  return sealCreatedDecks(ids, secret);
}

export function cookieValue(header: string | null, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return undefined;
}

export function createdDeckIdsFromRequest(req: Request): string[] {
  const header = req.headers.get("cookie");
  return mergedCreatedDeckIds(
    cookieValue(header, CREATED_DECKS_COOKIE),
    cookieValue(header, LEGACY_CREATED_DECKS_COOKIE),
    process.env.AUTH_SECRET,
  );
}
