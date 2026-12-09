import { describe, expect, it } from "vitest";
import { deckRequestBypassesCache, hasAuthSessionCookie } from "../sw-cache";

describe("deckRequestBypassesCache", () => {
  it("编辑页和打印页一律不缓存", () => {
    expect(deckRequestBypassesCache("/deck/deck_abc/edit", null)).toBe(true);
    expect(deckRequestBypassesCache("/deck/deck_abc/print", "")).toBe(true);
    expect(deckRequestBypassesCache("/deck/deck_abc/print/", "theme=dark")).toBe(true);
  });

  it("匿名的预览和播放可以缓存，带会话 cookie 则不缓存", () => {
    expect(deckRequestBypassesCache("/deck/deck_abc", null)).toBe(false);
    expect(deckRequestBypassesCache("/deck/deck_abc/play", "saydoco_created=1")).toBe(false);
    const session = "__Secure-authjs.session-token=abc";
    expect(deckRequestBypassesCache("/deck/deck_abc", session)).toBe(true);
    expect(deckRequestBypassesCache("/deck/deck_abc/play/", session)).toBe(true);
  });

  it("其它路径不受这条规则影响", () => {
    expect(deckRequestBypassesCache("/", "__Secure-authjs.session-token=abc")).toBe(false);
    expect(deckRequestBypassesCache("/course/crs_abc", "__Secure-authjs.session-token=abc")).toBe(false);
    expect(deckRequestBypassesCache("/deck/deck_abc/export", null)).toBe(false);
  });

  it("识别分片会话 cookie，不把值里的同名文本当成 cookie 名", () => {
    expect(hasAuthSessionCookie("authjs.session-token.0=chunk")).toBe(true);
    expect(hasAuthSessionCookie("__Host-authjs.session-token=chunk")).toBe(true);
    expect(hasAuthSessionCookie("other=authjs.session-token")).toBe(false);
  });
});
