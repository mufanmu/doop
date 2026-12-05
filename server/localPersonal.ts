import { randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import type { IncomingMessage } from 'node:http'
import path from 'node:path'
import { and, isNull } from 'drizzle-orm'
import { dataDir } from './dataDir.ts'
import { db } from './db/index.ts'
import { user } from './db/auth-schema.ts'
import { canvases } from './db/schema.ts'
import { env } from './env.ts'

export const personalLocal = env.DOOP_LOCAL_PERSONAL
export const personalOrigin = new URL(env.BETTER_AUTH_URL)
const loopback = new Set(['localhost', '127.0.0.1', '[::1]'])
export const personalHost = '127.0.0.1'
const marker = path.join(dataDir, '.doop-personal-owner')
const browserSite = new Set(['same-origin', 'none'])
const artboardMedia = new Set(['image', 'font', 'audio', 'video'])

export function validatePersonalConfig() {
  if (!personalLocal) return
  if (env.DATABASE_URL) throw new Error('Personal Doop uses the embedded database. Remove DATABASE_URL.')
  if (env.HOST && env.HOST !== personalHost) throw new Error('Personal Doop must listen on 127.0.0.1.')
  if (!loopback.has(personalOrigin.hostname) || !['http:', 'https:'].includes(personalOrigin.protocol))
    throw new Error('Personal Doop requires a loopback BETTER_AUTH_URL.')
}

let identity: { id: string; name: string; email: string; image: null; role: null }
let recoveryNeeded = false

/**
 * Pin a single identity in the data directory. The existing account ID keeps
 * its designs, histories and asset references intact. Other records stay in
 * the directory so it can be restored with the original version.
 */
export async function initPersonalOwner() {
  const [users, designs] = await Promise.all([
    db.select({ id: user.id, banned: user.banned }).from(user),
    db.selectDistinct({ ownerId: canvases.ownerId, workspaceId: canvases.workspaceId }).from(canvases),
  ])
  let pinned: string | undefined
  try {
    pinned = readFileSync(marker, 'utf8').trim()
    if (!pinned) throw new Error('The personal owner marker is empty.')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  if (pinned && env.DOOP_LOCAL_OWNER_ID && pinned !== env.DOOP_LOCAL_OWNER_ID)
    throw new Error(
      'This data directory already has a different personal owner. Restore a fresh copy to select an owner.',
    )
  const ids = new Set(users.map((row) => row.id))
  for (const design of designs) if (design.ownerId) ids.add(design.ownerId)
  const selected =
    pinned ?? env.DOOP_LOCAL_OWNER_ID ?? (ids.size === 1 ? users.find((row) => !row.banned)?.id : undefined)
  if (selected && !users.some((row) => row.id === selected && !row.banned))
    throw new Error('The selected personal owner is missing or disabled in this data directory.')
  const id = selected ?? `local-${randomUUID()}`
  const email = `${id.startsWith('local-') ? id : 'workspace'}@doop.invalid`
  await db.transaction(async (tx) => {
    if (!selected) await tx.insert(user).values({ id, name: 'Personal workspace', email })
    /* Pre-account designs can only be attributed when the data has never
       contained account or team identities. */
    if (!pinned && !ids.size && designs.every((design) => !design.workspaceId)) {
      await tx
        .update(canvases)
        .set({ ownerId: id })
        .where(and(isNull(canvases.ownerId), isNull(canvases.workspaceId)))
    }
  })
  if (!pinned) writeFileSync(marker, `${id}\n`, { flag: 'wx', mode: 0o600 })
  identity = { id, name: 'Personal workspace', email, image: null, role: null }
  recoveryNeeded = designs.some((design) =>
    design.ownerId ? design.ownerId !== id : ids.size > 0 || !!design.workspaceId,
  )
}

export function personalOwner() {
  return identity
}

export function personalRecoveryNeeded() {
  return recoveryNeeded
}

export function personalCanvasVisible(ownerId: string | null | undefined): boolean {
  return !!ownerId && ownerId === identity?.id
}

function requestOrigin(req: IncomingMessage): string | null {
  const remote = req.socket.remoteAddress
  if (remote !== '127.0.0.1' && remote !== '::1' && remote !== '::ffff:127.0.0.1') return null
  const host = req.headers.host
  /* Compare exact loopback authorities. In particular localhost.example
     and a Host supplied by a website never acquire the local identity. */
  for (const hostname of loopback) {
    for (const port of [personalOrigin.port, String(env.PORT)]) {
      if (host === (port ? `${hostname}:${port}` : hostname)) return `${personalOrigin.protocol}//${host}`
    }
  }
  return null
}

export function permitsPersonalRequest(req: IncomingMessage, pathname: string): boolean {
  const expected = requestOrigin(req)
  if (!expected) return false
  const origin = req.headers.origin
  /* The artboard's sandbox has an opaque origin; fonts and media are its
     sole exception. Their rows still go through the canvas ownership gate. */
  if ((req.method === 'GET' || req.method === 'HEAD') && pathname.startsWith('/a/')) {
    const destination = req.headers['sec-fetch-dest']
    if (origin === 'null' || (!origin && typeof destination === 'string' && artboardMedia.has(destination))) return true
  }
  if (origin && origin !== expected) return false
  const fetchSite = req.headers['sec-fetch-site']
  return typeof fetchSite !== 'string' || browserSite.has(fetchSite) || origin === expected
}

const externalRoute =
  /^\/(?:\.well-known|relay|ingest|stripe|webhooks|gemini-cloud|local-agent|editor|cli|photos)(?:\/|$)|^\/api\/(?:admin|account-exists|oidc-config|agent|agent-allowance|agent-runners|model-account|custom-providers|community|automations|integrations|live-activities|billing|github|local-agent|mcp-consent|mcp-connections|product-feedback|webhooks)(?:\/|$)/
const externalCanvasRoute = /^\/api\/canvases\/[^/]+\/(?:publish|sync-keys|sync-flow|github|import|cards|webhooks)\b/

export function personalRouteUnavailable(method: string, pathname: string): boolean {
  // The read-only CLI bundle needs no hosted editor or OAuth installer.
  if ((method === 'GET' || method === 'HEAD') && pathname === '/cli/doop.mjs') return false
  pathname = pathname.toLowerCase()
  if (externalRoute.test(pathname) || externalCanvasRoute.test(pathname)) return true
  if (/^\/api\/(?:comments|feedback)\/[^/]+\/retry\b/.test(pathname)) return true
  if (/^\/api\/canvases\/[^/]+\/(?:claim|workspace|members)\b/.test(pathname)) return method !== 'GET'
  return /^\/api\/workspaces\b/.test(pathname) && !/^\/api\/workspaces\/[^/]+\/libraries(?:\/|$)/.test(pathname)
}
