import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'

function keyBytes(secret) {
  return createHash('sha256').update('saydoco-model-key-v1\0').update(String(secret)).digest()
}

/** AES-256-GCM. The ciphertext does not contain the plaintext. Rotating AUTH_SECRET makes stored keys unreadable. */
export function encryptSecret(plain, secret, aad) {
  if (typeof secret !== 'string' || secret.length < 16) {
    const err = new Error('unavailable')
    err.code = 'unavailable'
    throw err
  }
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', keyBytes(secret), iv)
  cipher.setAAD(Buffer.from(String(aad || '')))
  const enc = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return `v1.${Buffer.concat([iv, tag, enc]).toString('base64url')}`
}

export function decryptSecret(payload, secret, aad) {
  if (typeof payload !== 'string' || !payload.startsWith('v1.')) {
    const err = new Error('failed')
    err.code = 'failed'
    throw err
  }
  const buf = Buffer.from(payload.slice(3), 'base64url')
  if (buf.length < 12 + 16 + 1) {
    const err = new Error('failed')
    err.code = 'failed'
    throw err
  }
  const iv = buf.subarray(0, 12)
  const tag = buf.subarray(12, 28)
  const enc = buf.subarray(28)
  const decipher = createDecipheriv('aes-256-gcm', keyBytes(secret), iv)
  decipher.setAAD(Buffer.from(String(aad || '')))
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8')
}

export function scrubSecrets(text, secrets) {
  let out = String(text ?? '')
  for (const secret of secrets) {
    if (typeof secret === 'string' && secret.length >= 8) out = out.split(secret).join('[redacted]')
  }
  return out
}
