/**
 * 哪些课件导航不能进 Service Worker 缓存。
 * 公开的匿名预览/播放可以缓存，便于离线授课。
 * 带登录态的同一 URL 会包含答案或备注；编辑页和打印页始终含备课内容，不能缓存。
 */

const EDIT_OR_PRINT = /^\/deck\/[^/]+\/(?:edit|print)(?:\/|$)/;
const PUBLIC_DECK = /^\/deck\/[^/]+(?:\/play)?\/?$/;
const SESSION_COOKIE = /^(?:__Host-|__Secure-)?authjs\.session-token(?:\.\d+)?$/;

export function hasAuthSessionCookie(cookieHeader: string | null | undefined): boolean {
  if (!cookieHeader) return false;
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=");
    const name = (eq === -1 ? part : part.slice(0, eq)).trim();
    if (SESSION_COOKIE.test(name)) return true;
  }
  return false;
}

/** 为 true 时该请求必须 NetworkOnly，不能写入运行时缓存。 */
export function deckRequestBypassesCache(
  pathname: string,
  cookieHeader: string | null | undefined,
): boolean {
  if (EDIT_OR_PRINT.test(pathname)) return true;
  if (!PUBLIC_DECK.test(pathname)) return false;
  return hasAuthSessionCookie(cookieHeader);
}
