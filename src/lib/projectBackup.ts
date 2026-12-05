import {
  PROJECT_BACKUP_LIMIT,
  PROJECT_BACKUP_MEDIA_TYPE,
  PROJECT_BACKUP_PREFIX_BYTES,
  projectBackupManifest,
  projectBackupManifestSize,
  projectBackupFileName,
} from '../../shared/projectBackup'
import { ApiError, req } from './api'
import { saveBlob } from './download'

export async function previewProjectBackup(file: File) {
  if (file.size > PROJECT_BACKUP_LIMIT) return null
  const prefix = new Uint8Array(await file.slice(0, PROJECT_BACKUP_PREFIX_BYTES).arrayBuffer())
  const length = projectBackupManifestSize(prefix)
  if (!length || file.size < PROJECT_BACKUP_PREFIX_BYTES + length) return null
  const json = await file.slice(PROJECT_BACKUP_PREFIX_BYTES, PROJECT_BACKUP_PREFIX_BYTES + length).text()
  const parsed = projectBackupManifest.safeParse(JSON.parse(json))
  return parsed.success ? parsed.data : null
}

export function backupCapabilities() {
  return req<{ canExport: boolean; canRestore: boolean }>('/api/project-backups')
}

export async function downloadProjectBackup(canvas: { id: string; name: string }, includeFonts: boolean) {
  const response = await fetch(`/api/project-backups/${encodeURIComponent(canvas.id)}/download`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ includeFonts }),
  })
  if (!response.ok) throw new ApiError(response.status, await response.text())
  const blob = await response.blob()
  saveBlob(blob, projectBackupFileName(canvas.name))
  return Number(response.headers.get('X-Doop-Backup-Linked') ?? 0)
}

export function restoreProjectBackup(file: File) {
  return req<{ id: string; name: string }>('/api/project-backups/restore', {
    method: 'POST',
    headers: { 'Content-Type': PROJECT_BACKUP_MEDIA_TYPE },
    body: file,
  })
}
