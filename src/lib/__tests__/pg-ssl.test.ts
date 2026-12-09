import { describe, expect, it } from "vitest";
import { resolvePgSsl } from "../pg-ssl.mjs";

describe("resolvePgSsl", () => {
  it("未配置时不强制 TLS", () => {
    expect(resolvePgSsl({ DATABASE_URL: "postgresql://localhost/saydoco" })).toBeUndefined();
    expect(resolvePgSsl({})).toBeUndefined();
  });

  it("PGSSL=require 校验证书，no-verify 关闭校验，false 明文", () => {
    expect(resolvePgSsl({ PGSSL: "require" })).toEqual({ rejectUnauthorized: true });
    expect(resolvePgSsl({ PGSSL: "true" })).toEqual({ rejectUnauthorized: true });
    expect(resolvePgSsl({ PGSSL: "no-verify" })).toEqual({ rejectUnauthorized: false });
    expect(resolvePgSsl({ PGSSL: "false" })).toBe(false);
  });

  it("连接串已声明 sslmode 时交给 pg，不再叠一层", () => {
    expect(
      resolvePgSsl({
        DATABASE_URL: "postgresql://localhost/saydoco?sslmode=require",
        PGSSL: "require",
      }),
    ).toBeUndefined();
  });
});
