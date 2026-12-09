// Fail the production build if a model or account secret was inlined into
// the client bundle. Build-time key env vars are intentionally unread.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

const banned = [
  'VITE_DEEPSEEK_API_KEY',
  'DEEPSEEK_API_KEY',
  'VITE_UNSPLASH_KEY',
  'VITE_PEXELS_KEY',
  'VITE_PIXABAY_KEY',
  'AUTH_SECRET',
  'DATABASE_URL',
]

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const file = path.join(dir, name)
    if (statSync(file).isDirectory()) walk(file, out)
    else if (/\.(js|html|css|json|webmanifest)$/.test(name)) out.push(file)
  }
  return out
}

const hits = []
for (const file of walk('dist')) {
  const text = readFileSync(file, 'utf8')
  for (const needle of banned) {
    if (text.includes(needle)) hits.push(`${file} contains ${needle}`)
  }
  if (/sk-[A-Za-z0-9]{16,}/.test(text)) hits.push(`${file} contains a key-like token`)
}
if (hits.length) {
  console.error('check-no-secrets:\n - ' + hits.join('\n - '))
  process.exit(1)
}
console.log('check-no-secrets: ok')
