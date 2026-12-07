import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist')

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json',
}

function insideDist(file) {
  const root = DIST.endsWith(path.sep) ? DIST : DIST + path.sep
  return file === DIST || file.startsWith(root)
}

/**
 * Serve the Vite build. Hash routes never hit the server; extensionless paths
 * fall back to index.html so a refresh of the app shell still loads.
 */
export async function serveStatic(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendText(res, 405, 'method not allowed')
    return
  }
  let rel = pathname
  try {
    rel = decodeURIComponent(pathname)
  } catch {
    sendText(res, 400, 'bad path')
    return
  }
  if (rel.includes('\0')) {
    sendText(res, 400, 'bad path')
    return
  }
  const candidate = path.normalize(path.join(DIST, rel))
  if (!insideDist(candidate)) {
    sendText(res, 403, 'forbidden')
    return
  }

  let file = candidate
  let info = await fileInfo(file)
  if (info?.isDirectory()) {
    file = path.join(file, 'index.html')
    info = await fileInfo(file)
  }
  if (!info?.isFile()) {
    if (path.extname(rel)) {
      sendText(res, 404, 'not found')
      return
    }
    file = path.join(DIST, 'index.html')
    info = await fileInfo(file)
    if (!info?.isFile()) {
      sendText(res, 404, 'not found')
      return
    }
  }

  const base = path.basename(file)
  const cache =
    base === 'index.html' || base === 'sw.js' || base.endsWith('.webmanifest') || base.startsWith('workbox-')
      ? 'no-cache'
      : 'public, max-age=31536000, immutable'
  res.writeHead(200, {
    'content-type': MIME[path.extname(file)] || 'application/octet-stream',
    'content-length': info.size,
    'cache-control': cache,
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'strict-origin-when-cross-origin',
  })
  if (req.method === 'HEAD') {
    res.end()
    return
  }
  createReadStream(file).pipe(res)
}

async function fileInfo(file) {
  try {
    return await stat(file)
  } catch {
    return null
  }
}

function sendText(res, status, message) {
  res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
  res.end(message)
}
