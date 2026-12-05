import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const webkit = process.argv.includes('--webkit')
const shell = join(root, webkit ? 'desktop/src-tauri' : 'desktop/src-tauri-chromium')
const staging = join(shell, 'target/personal-service')
const node = realpathSync(process.execPath)
const nodeVersion = readFileSync(join(root, '.node-version'), 'utf8').trim()
if (process.platform !== 'darwin' || process.versions.node !== nodeVersion) {
  throw new Error(`Run this build on macOS with a standalone Node ${nodeVersion} distribution.`)
}
const nodeLicense = resolve(dirname(node), '../LICENSE')
const integration = process.argv.includes('--integration')
const origin = integration ? 'http://127.0.0.1:14963' : 'http://127.0.0.1:14960'
const env = { ...process.env, PATH: `${dirname(node)}:${process.env.PATH ?? ''}` }
const runBun = (args, cwd, changes = {}) =>
  execFileSync('bun', args, { cwd, env: { ...env, ...changes }, stdio: 'inherit' })

runBun(['run', 'build'], root)
rmSync(staging, { recursive: true, force: true })
mkdirSync(join(staging, 'scripts'), { recursive: true })
for (const file of ['package.json', 'bun.lock', 'LICENSE', 'dist', 'server', 'shared', 'scripts/start-personal.mjs']) {
  cpSync(join(root, file), join(staging, file), { recursive: true })
}
cpSync(node, join(staging, 'node'))
cpSync(nodeLicense, join(staging, 'NODE-LICENSE'))
runBun(['install', '--production', '--frozen-lockfile', '--ignore-scripts'], staging)

const config = JSON.parse(readFileSync(join(root, 'desktop/src-tauri-chromium/tauri.personal.conf.json'), 'utf8'))
config.identifier = integration ? 'design.doop.desktop.personal-integration' : 'design.doop.desktop.personal-trial'
config.productName = integration ? 'Doop 个人联调版' : 'Doop 个人试用版'
config.build.devUrl = origin
config.app.security.capabilities[0].remote.urls = [origin]
config.plugins['deep-link'].desktop.schemes = [integration ? 'doop-personal-integration' : 'doop-personal-trial']
config.bundle = { resources: { 'target/personal-service/': 'personal-service/' } }

runBun(
  [
    'x',
    webkit ? '@tauri-apps/cli@2.13.0' : '@tauri-apps/cli@3.0.0-alpha.6',
    'build',
    '--debug',
    '--bundles',
    'app',
    '--no-sign',
    '--config',
    JSON.stringify(config),
  ],
  shell,
  {
    CARGO_TARGET_DIR: join(shell, 'target'),
    DOOP_APP_URL: origin,
    DOOP_DEV_URL: origin,
    DOOP_PERSONAL_DESKTOP: '1',
    DOOP_BUNDLED_PERSONAL_SERVICE: '1',
  },
)
const app = join(shell, 'target/debug/bundle/macos', `${config.productName}.app`)
execFileSync('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' })
execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' })
