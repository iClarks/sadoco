/**
 * Postgres TLS options. Same rules as the previous SayDoCo service: a sslmode
 * already in DATABASE_URL is left for node-postgres; otherwise PGSSL decides.
 *
 * @param {{ DATABASE_URL?: string, PGSSL?: string }} env
 * @returns {false | { rejectUnauthorized: boolean } | undefined}
 */
export function resolvePgSsl(env) {
  const url = env.DATABASE_URL ?? ''
  if (/[?&]sslmode=/.test(url)) return undefined
  switch ((env.PGSSL ?? '').trim().toLowerCase()) {
    case 'false':
    case 'disable':
    case 'off':
      return false
    case 'no-verify':
      return { rejectUnauthorized: false }
    case 'require':
    case 'true':
    case 'on':
      return { rejectUnauthorized: true }
    default:
      return undefined
  }
}
