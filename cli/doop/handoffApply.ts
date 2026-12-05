import {
  cpSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
  mkdtempSync,
} from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { HANDOFF_FORMAT } from '../../shared/developerHandoff.ts'
import { CliError } from './errors.ts'
import { json, sameCanvas, type VerifiedPackage } from './handoffPackage.ts'

const RECEIPT = '.doop-handoff.json'

function generated(bundle: VerifiedPackage | undefined): Map<string, Buffer> {
  return new Map(
    [...(bundle?.files ?? [])]
      .filter(([path]) => path.startsWith('generated/'))
      .map(([path, bytes]) => [basename(path), bytes]),
  )
}

function fileBytes(path: string): Buffer | undefined {
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (!stat) return undefined
  if (!stat.isFile()) throw new CliError(`expected a regular file: ${path}`)
  return readFileSync(path)
}

function equal(left: Buffer | undefined, right: Buffer | undefined): boolean {
  return left === undefined ? right === undefined : !!right && left.equals(right)
}

function recordConflicts(
  target: string,
  names: string[],
  base: Map<string, Buffer>,
  local: Map<string, Buffer>,
  next: Map<string, Buffer>,
) {
  const output = mkdtempSync(join(dirname(target), `${basename(target)}-doop-conflicts-`))
  const sides = { base, local, incoming: next }
  for (const [side, files] of Object.entries(sides)) {
    const folder = join(output, side)
    mkdirSync(folder)
    for (const name of names) {
      const bytes = files.get(name)
      if (bytes) writeFileSync(join(folder, name), bytes)
    }
  }
  writeFileSync(
    join(output, 'conflicts.json'),
    json(
      names.map((name) => ({
        file: name,
        absent: Object.entries(sides)
          .filter(([, files]) => !files.has(name))
          .map(([side]) => side),
      })),
    ),
  )
  return output
}

/** Updates a dedicated generated directory. Compare the whole write set before staging any
 * changes, including removals. The implicit original is an empty directory on first install. */
export function installHandoff(target: string, bundle: VerifiedPackage, baseline?: VerifiedPackage) {
  if (baseline) sameCanvas(baseline.manifest, bundle.manifest)
  const parent = dirname(target)
  if (parent === target) throw new CliError('choose a dedicated generated directory')
  mkdirSync(parent, { recursive: true })
  const lock = join(parent, `.${basename(target)}.doop-install`)
  try {
    mkdirSync(lock)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    throw new CliError(
      `an install is active or was interrupted: ${lock}`,
      1,
      'if interrupted, keep or restore the prior directory from before/ before removing the lock',
    )
  }
  const previous = join(lock, 'before')
  const stage = join(lock, 'next')
  let keepLock = false
  try {
    const stat = lstatSync(target, { throwIfNoEntry: false })
    if (stat && !stat.isDirectory()) throw new CliError(`expected a generated directory: ${target}`)
    const receiptBytes = stat && fileBytes(join(target, RECEIPT))
    if (receiptBytes) {
      const receipt = JSON.parse(receiptBytes.toString('utf8')) as { format?: string; revision?: string } | null
      if (!baseline || receipt?.format !== HANDOFF_FORMAT || receipt.revision !== baseline.manifest.revision)
        throw new CliError(
          'the installed revision does not match --base',
          1,
          'pass the package used for the last install as --base',
        )
    } else if (baseline || (stat && readdirSync(target).length)) {
      throw new CliError('install to a new directory or a directory initialized by doop handoff apply')
    }

    const base = generated(baseline)
    const incoming = generated(bundle)
    const names = [...new Set([...base.keys(), ...incoming.keys()])].sort()
    const local = new Map<string, Buffer>()
    const conflicts: string[] = []
    const changes: string[] = []
    const kept: string[] = []
    for (const name of names) {
      const was = base.get(name)
      const here = stat ? fileBytes(join(target, name)) : undefined
      const next = incoming.get(name)
      if (here !== undefined) local.set(name, here)
      if (equal(here, next)) continue
      if (equal(here, was)) changes.push(name)
      else if (equal(was, next)) kept.push(name)
      else conflicts.push(name)
    }
    if (conflicts.length)
      return { conflicts, evidence: recordConflicts(target, conflicts, base, local, incoming), changes: [], kept }

    if (stat) cpSync(target, stage, { recursive: true, verbatimSymlinks: true })
    else mkdirSync(stage)
    for (const name of changes) {
      const bytes = incoming.get(name)
      const staged = join(stage, name)
      rmSync(staged, { force: true })
      if (bytes) writeFileSync(staged, bytes, { flag: 'wx' })
    }
    rmSync(join(stage, RECEIPT), { force: true })
    writeFileSync(join(stage, RECEIPT), json({ format: HANDOFF_FORMAT, revision: bundle.manifest.revision }), {
      flag: 'wx',
    })

    if (stat) renameSync(target, previous)
    try {
      // Recheck the managed write set after taking the original out of the path. An editor
      // save between comparison and staging is kept by restoring the original directory.
      if (stat && names.some((name) => !equal(fileBytes(join(previous, name)), local.get(name))))
        throw new CliError('generated files changed during install; run the command again')
      if (lstatSync(target, { throwIfNoEntry: false })) throw new CliError('the destination appeared during install')
      renameSync(stage, target)
    } catch (error) {
      if (stat) {
        keepLock = true
        if (lstatSync(target, { throwIfNoEntry: false }))
          throw new CliError(`installation stopped; the original directory is in ${previous}`)
        renameSync(previous, target)
        keepLock = false
      }
      throw error
    }
    return { conflicts, changes, kept }
  } finally {
    if (!keepLock) rmSync(lock, { recursive: true, force: true })
  }
}
