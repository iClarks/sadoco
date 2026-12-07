/**
 * Postgres TLS 选项。应用连接池（src/lib/db.ts）与迁移脚本（scripts/db-init.mjs）共用，
 * 避免「应用认 PGSSL、启动迁移不认」导致按文档配置后容器起不来。
 *
 * 优先级：连接串已带 sslmode → 交给 pg 解析（返回 undefined，避免双重配置）；
 * 否则看 PGSSL：require | no-verify | false。未设置则不强制（本地 docker PG）。
 *
 * @param {{ DATABASE_URL?: string, PGSSL?: string }} env
 * @returns {false | { rejectUnauthorized: boolean } | undefined}
 */
export function resolvePgSsl(env) {
  const url = env.DATABASE_URL ?? "";
  if (/[?&]sslmode=/.test(url)) return undefined;
  switch ((env.PGSSL ?? "").trim().toLowerCase()) {
    case "false":
    case "disable":
    case "off":
      return false;
    case "no-verify":
      return { rejectUnauthorized: false };
    case "require":
    case "true":
    case "on":
      return { rejectUnauthorized: true };
    default:
      return undefined;
  }
}
