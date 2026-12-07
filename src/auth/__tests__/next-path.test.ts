import { describe, expect, it } from "vitest";
import { safeNextPath } from "../next-path";

describe("safeNextPath", () => {
  it("保留站内课件编辑路径", () => {
    expect(safeNextPath("/deck/deck_abc/edit")).toBe("/deck/deck_abc/edit");
    expect(safeNextPath("/deck/deck_abc/edit?layout=portrait#notes")).toBe(
      "/deck/deck_abc/edit?layout=portrait#notes",
    );
  });

  it("缺省或外部地址回到首页", () => {
    expect(safeNextPath(null)).toBe("/");
    expect(safeNextPath("")).toBe("/");
    expect(safeNextPath("https://evil.example/phish")).toBe("/");
    expect(safeNextPath("//evil.example")).toBe("/");
    expect(safeNextPath("/\\evil.example")).toBe("/");
    expect(safeNextPath("javascript:alert(1)")).toBe("/");
  });
});
