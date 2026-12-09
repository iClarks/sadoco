import { lookup as dnsLookup } from 'node:dns/promises'
import { isIP } from 'node:net'

function coded(code) {
  const err = new Error(code)
  err.code = code
  return err
}

export function isPrivateIp(ip) {
  const mapped = String(ip || '')
    .toLowerCase()
    .replace(/^::ffff:/, '')
  if (!mapped) return true
  if (mapped.includes(':')) {
    return mapped === '::1' || mapped === '::' || mapped.startsWith('fc') || mapped.startsWith('fd') || mapped.startsWith('fe80')
  }
  const parts = mapped.split('.').map((part) => Number(part))
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true
  const a = parts[0]
  const b = parts[1]
  if (a === 0 || a === 10 || a === 127) return true
  if (a === 169 && b === 254) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 168) return true
  if (a === 100 && b >= 64 && b <= 127) return true
  if (a >= 224) return true
  return false
}

/**
 * https URL whose hostname resolves only to public addresses.
 * The default DeepSeek key never uses this — it is pinned to api.deepseek.com.
 * Stored user keys are sent only to the URL saved with them, after this check.
 */
export async function assertPublicHttps(raw, lookup = dnsLookup) {
  let url
  try {
    url = new URL(String(raw || '').trim())
  } catch {
    throw coded('invalid_url')
  }
  if (url.protocol !== 'https:') throw coded('invalid_url')
  if (url.username || url.password) throw coded('invalid_url')
  const host = url.hostname.toLowerCase().replace(/\.$/, '')
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^\d+$/.test(host)
  ) {
    throw coded('invalid_url')
  }
  if (isIP(host)) {
    if (isPrivateIp(host)) throw coded('invalid_url')
    return url
  }
  let records
  try {
    records = await lookup(host, { all: true, verbatim: true })
  } catch {
    throw coded('invalid_url')
  }
  if (!Array.isArray(records) || records.length === 0) throw coded('invalid_url')
  for (const rec of records) {
    if (!rec?.address || isPrivateIp(rec.address)) throw coded('invalid_url')
  }
  return url
}
