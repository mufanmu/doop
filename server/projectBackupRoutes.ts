import express, { type Request, type Response } from 'express'
import { PROJECT_BACKUP_LIMIT, PROJECT_BACKUP_MEDIA_TYPE, projectBackupFileName } from '../shared/projectBackup.ts'
import { env } from './env.ts'
import { exportProjectBackup, loopbackHosts, ProjectBackupError, restoreProjectBackup } from './projectBackup.ts'
import { storageMode } from './storage.ts'
import { notifyUsers } from './userEvents.ts'

/** Authenticated routes for a local PGlite instance. Pass the actual bind host (including the
 * personal desktop's forced loopback host) rather than guessing from the request URL. */
export function projectBackupRouter(bindHost: string | undefined) {
  const router = express.Router()
  const origin = new URL(env.BETTER_AUTH_URL)
  const local = !!bindHost && loopbackHosts.has(bindHost) && loopbackHosts.has(origin.hostname) && !env.DATABASE_URL
  const canRestore = local && storageMode === 'disk'
  router.get('/', (_req, res) => res.json({ canExport: local, canRestore }))

  router.use((req, res, next) => {
    if (!local) return res.status(404).json({ error: 'Project backups are available in a local Doop workspace.' })
    const host = URL.parse(`${origin.protocol}//${req.get('host')}`)
    const site = req.get('sec-fetch-site')
    const from = req.get('origin')
    if (
      !req.socket.remoteAddress ||
      !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress) ||
      !host ||
      !loopbackHosts.has(host.hostname) ||
      (host.port !== origin.port && host.port !== String(env.PORT)) ||
      (from && from !== origin.origin && from !== host.origin) ||
      (site && site !== 'none' && site !== 'same-origin')
    )
      return res.status(403).json({ error: 'Open the local Doop workspace to use project backups.' })
    res.setHeader('Cache-Control', 'no-store')
    next()
  })

  let working = false
  async function takeTurn(res: Response, work: () => Promise<void>) {
    if (working) {
      res.status(409).json({ error: 'A backup or restore is already in progress.' })
      return
    }
    working = true
    try {
      await work()
    } catch (error) {
      if (error instanceof ProjectBackupError) res.status(error.status).json({ error: error.message })
      else {
        console.error('[project backup] operation failed', error)
        res
          .status(500)
          .json({ error: 'Doop could not finish the backup operation. Check available storage and try again.' })
      }
    } finally {
      working = false
    }
  }

  router.post('/:id/download', (req: Request<{ id: string }>, res) =>
    takeTurn(res, async () => {
      const { bytes, manifest } = await exportProjectBackup(
        req.params.id,
        req.user!.id,
        req.body?.includeFonts === true,
      )
      res.attachment(projectBackupFileName(manifest.project.name))
      res.setHeader('Content-Type', PROJECT_BACKUP_MEDIA_TYPE)
      res.setHeader('X-Doop-Backup-Linked', String(manifest.linked.length))
      res.send(bytes)
    }),
  )

  router.post('/restore', express.raw({ type: PROJECT_BACKUP_MEDIA_TYPE, limit: PROJECT_BACKUP_LIMIT }), (req, res) =>
    takeTurn(res, async () => {
      if (!canRestore)
        throw new ProjectBackupError(409, 'Use a local Doop folder with disk storage to restore this backup.')
      if (!Buffer.isBuffer(req.body)) throw new ProjectBackupError(400, 'Choose a Doop project backup file to restore.')
      const restored = await restoreProjectBackup(req.body, req.user!.id)
      notifyUsers([req.user!.id], { type: 'canvases' })
      res.status(201).json(restored)
    }),
  )
  const uploadError: express.ErrorRequestHandler = (error: unknown, _req, res, next) => {
    if (error && typeof error === 'object' && 'status' in error && error.status === 413) {
      res.status(413).json({ error: 'This backup is larger than 128 MB.' })
    } else next(error)
  }
  router.use(uploadError)
  return router
}
