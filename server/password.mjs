import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

const scryptAsync = promisify(scrypt)
const N = 16384
const r = 8
const p = 1
const MAXMEM = 64 * 1024 * 1024

/** Hash a password. The stored string is not reversible. */
export async function hashPassword(password) {
  const salt = randomBytes(16)
  const key = Buffer.from(await scryptAsync(password, salt, 32, { N, r, p, maxmem: MAXMEM }))
  return `scrypt$${N}$${r}$${p}$${salt.toString('base64url')}$${key.toString('base64url')}`
}

/** Constant-time check against a hash this server produced. */
export async function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$')
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false
  const n = Number(parts[1])
  const rr = Number(parts[2])
  const pp = Number(parts[3])
  if (![n, rr, pp].every((x) => Number.isInteger(x) && x > 0)) return false
  // Reject poisoned rows that would turn a login into a memory bomb.
  if (n > 131072 || rr > 16 || pp > 4) return false
  let salt
  let expected
  try {
    salt = Buffer.from(parts[4], 'base64url')
    expected = Buffer.from(parts[5], 'base64url')
  } catch {
    return false
  }
  if (!salt.length || !expected.length || expected.length > 64) return false
  const key = Buffer.from(
    await scryptAsync(password, salt, expected.length, { N: n, r: rr, p: pp, maxmem: MAXMEM }),
  )
  if (key.length !== expected.length) return false
  return timingSafeEqual(key, expected)
}
