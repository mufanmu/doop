import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

process.chdir(fileURLToPath(new URL('..', import.meta.url)))
if (!existsSync('dist/index.html')) {
  console.error('Build Doop once with bun run build before opening the personal workspace.')
  process.exit(1)
}
const port = process.env.PORT || '14700'
const directory = process.env.DOOP_DATA_DIR || 'data.personal'
mkdirSync(directory, { recursive: true, mode: 0o700 })
Object.assign(process.env, {
  NODE_ENV: 'production',
  DOOP_LOCAL_PERSONAL: 'true',
  DOOP_DATA_DIR: directory,
  PORT: port,
  HOST: process.env.HOST || '127.0.0.1',
  BETTER_AUTH_URL: process.env.BETTER_AUTH_URL || `http://127.0.0.1:${port}`,
  BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET || randomBytes(32).toString('hex'),
})
await import('../server/index.ts')
