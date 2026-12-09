import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// Vite 8 does not export ./bin/vite.js, so require.resolve('vite/bin/vite.js') throws.
const viteBin = fileURLToPath(new URL('../node_modules/vite/bin/vite.js', import.meta.url))
const node = process.execPath

const apiArgs = []
if (existsSync(new URL('../.env', import.meta.url))) apiArgs.push('--env-file=.env')
apiArgs.push('server/index.mjs')

const api = spawn(node, apiArgs, {
  stdio: 'inherit',
  env: {
    ...process.env,
    PORT: '8787',
    HOST: '127.0.0.1',
  },
})
const web = spawn(node, [viteBin], { stdio: 'inherit', env: process.env })

let stopping = false
function shutdown(code = 0) {
  if (stopping) return
  stopping = true
  api.kill('SIGTERM')
  web.kill('SIGTERM')
  setTimeout(() => process.exit(code), 50)
}

process.on('SIGINT', () => shutdown(0))
process.on('SIGTERM', () => shutdown(0))
api.on('exit', (code) => {
  if (!stopping && code) shutdown(code)
})
web.on('exit', (code) => {
  if (!stopping) shutdown(code ?? 0)
})
