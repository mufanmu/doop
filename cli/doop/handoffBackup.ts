import { lstatSync, readFileSync } from 'node:fs'
import { z } from 'zod'
import type { HandoffSnapshot } from '../../shared/developerHandoff.ts'
import { PROJECT_BACKUP_LIMIT } from '../../shared/projectBackup.ts'
import { readBackupJson, readProjectBackupArchive } from '../../shared/projectBackupArchive.ts'
import { CliError } from './errors.ts'
import { json, type HandoffFiles } from './handoffPackage.ts'
import { hashOf } from './project.ts'

const state = z.object({
  canvas: z.object({ id: z.string(), tokenThemes: z.array(z.string()).nullable() }),
  frames: z.array(z.object({ id: z.string(), updatedAt: z.number() })),
  components: z.array(z.object({ id: z.string(), rev: z.number() })),
  tokens: z.array(z.object({ name: z.string(), value: z.string(), updatedAt: z.number() })),
})

export function includeProjectBackup(
  path: string,
  snapshot: HandoffSnapshot,
  payload: HandoffFiles,
  licenses: Map<string, Buffer>,
) {
  try {
    const size = lstatSync(path)
    if (!size.isFile() || size.size > PROJECT_BACKUP_LIMIT) throw new Error('Choose a .doop-backup file up to 128 MB.')
    const bytes = readFileSync(path)
    const { manifest, contents } = readProjectBackupArchive(bytes, hashOf)
    const checked = state.safeParse(readBackupJson(contents.get('project.json')!))
    if (!checked.success || checked.data.canvas.id !== snapshot.canvas.id || manifest.project.id !== snapshot.canvas.id)
      throw new Error('The project backup belongs to a different Doop canvas or has damaged metadata.')
    const project = checked.data
    const frames = new Map(project.frames.map((frame) => [frame.id, String(frame.updatedAt)]))
    const components = new Map(project.components.map((component) => [component.id, component.rev]))
    const tokens = new Map(project.tokens.map((token) => [token.name, token]))
    if (
      snapshot.frames.some((frame) => frames.get(frame.id) !== frame.version) ||
      snapshot.components.some((component) => components.get(component.id) !== component.rev) ||
      snapshot.tokens.length !== tokens.size ||
      snapshot.tokens.some(
        (token) =>
          tokens.get(token.name)?.updatedAt !== token.updatedAt || tokens.get(token.name)?.value !== token.value,
      ) ||
      json(project.canvas.tokenThemes ?? []) !== json(snapshot.themes)
    )
      throw new Error('Download a new project backup after the latest artboard, component and token changes.')
    for (const font of manifest.fonts.uploaded) {
      const source = font.path.replace(/^assets\//, '/a/')
      const license = licenses.get(source)
      if (!license)
        throw new Error(
          `The editable backup contains a font without a redistribution license: ${font.family ?? font.path}.`,
        )
      payload.set(`fonts/${hashOf(license)}.license.txt`, license)
    }
    const file = 'editable/project.doop-backup'
    payload.set(file, bytes)
    return { file, sha256: hashOf(bytes), linked: manifest.linked }
  } catch (error) {
    throw new CliError(`could not include the editable Doop backup: ${(error as Error).message}`)
  }
}
