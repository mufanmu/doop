import {
  PROJECT_BACKUP_LIMIT,
  PROJECT_BACKUP_MAGIC,
  PROJECT_BACKUP_PREFIX_BYTES,
  projectBackupManifest,
  projectBackupManifestSize,
} from './projectBackup.ts'

export function readBackupJson(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    throw new Error('The project metadata is damaged.')
  }
}

/** Both restore and developer handoff use the original archive and verify each of its entries. */
export function readProjectBackupArchive<T extends Uint8Array>(file: T, digest: (bytes: Uint8Array) => string) {
  if (file.length > PROJECT_BACKUP_LIMIT) throw new Error('This backup is larger than 128 MB.')
  const length = projectBackupManifestSize(file)
  if (!length) throw new Error('Choose a Doop project backup (.doop-backup).')
  const start = PROJECT_BACKUP_PREFIX_BYTES
  const header = file.subarray(start, start + length)
  const expected = Array.from(file.subarray(PROJECT_BACKUP_MAGIC.length + 4, start), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')
  if (digest(header) !== expected) throw new Error('The manifest checksum did not match.')
  const parsed = projectBackupManifest.safeParse(readBackupJson(header))
  if (!parsed.success) throw new Error('The backup format is invalid or needs a newer version of Doop.')
  const manifest = parsed.data
  const contents = new Map<string, T>()
  let at = start + length
  for (const entry of manifest.files) {
    // Both Uint8Array and Buffer return a view of the same type here.
    const bytes = file.subarray(at, at + entry.bytes) as T
    if (contents.has(entry.path) || bytes.length !== entry.bytes || digest(bytes) !== entry.sha256)
      throw new Error(`The checksum or size did not match for ${entry.path}.`)
    at += entry.bytes
    contents.set(entry.path, bytes)
  }
  if (at !== file.length || !contents.has('project.json'))
    throw new Error('The file list and backup size do not match.')
  return { manifest, contents }
}
