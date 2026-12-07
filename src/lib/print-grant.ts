/**
 * PDF 导出用的短时授权。
 * Playwright 打开打印页时没有老师的登录 cookie，所以所有者导出时由导出路由签发
 * 一份绑到课件 id、两分钟内有效的 HMAC。学生直接打开 /print 没有这份签名，看不到答案。
 */
import { createHmac, timingSafeEqual } from "node:crypto";

const TTL_MS = 2 * 60 * 1000;

function sign(secret: string, msg: string): string {
  return createHmac("sha256", secret).update(msg).digest("base64url");
}

export function signPrintGrant(
  deckId: string,
  secret: string,
  now = Date.now(),
): { exp: string; sig: string } {
  const exp = String(now + TTL_MS);
  return { exp, sig: sign(secret, `${deckId}.${exp}`) };
}

export function verifyPrintGrant(
  deckId: string,
  exp: string | undefined,
  sig: string | undefined,
  secret: string | undefined,
  now = Date.now(),
): boolean {
  if (!deckId || !exp || !sig || !secret) return false;
  if (!/^\d+$/.test(exp)) return false;
  const expN = Number(exp);
  if (expN < now || expN > now + TTL_MS + 30_000) return false;
  const expected = sign(secret, `${deckId}.${exp}`);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** 打印页 query。full 为 false 时不带答案授权，也不带备注。 */
export function buildPrintPath(opts: {
  deckId: string;
  layout: "landscape" | "portrait";
  notes: boolean;
  full: boolean;
  secret: string;
  now?: number;
}): string {
  const q = new URLSearchParams({ layout: opts.layout });
  if (opts.full && opts.notes) q.set("notes", "1");
  if (opts.full && opts.secret) {
    const grant = signPrintGrant(opts.deckId, opts.secret, opts.now);
    q.set("exp", grant.exp);
    q.set("sig", grant.sig);
  }
  return `/deck/${encodeURIComponent(opts.deckId)}/print?${q.toString()}`;
}
