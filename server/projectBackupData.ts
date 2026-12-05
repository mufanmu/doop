import { and, eq, getTableColumns, inArray, isNull, type Column } from 'drizzle-orm'
import type { PgInsertValue, PgTable } from 'drizzle-orm/pg-core'
import { z } from 'zod'
import { PROP_TYPES } from '../shared/components.ts'
import { db, type Db } from './db/index.ts'
import * as t from './db/schema.ts'

/* A project is one canvas. Select its design/history tables explicitly. The canvas shell,
   upload records and run history drop fields that refer to sharing, accounts or connections. */
const {
  ownerId: _owner,
  workspaceId: _workspace,
  linkAccess: _access,
  publishedAt: _published,
  copyCount: _copies,
  ...canvasColumns
} = getTableColumns(t.canvases)
const { runner: _taskRunner, queuedByUserId: _payer, ...taskColumns } = getTableColumns(t.tasks)
const { runner: _feedbackRunner, ...feedbackColumns } = getTableColumns(t.feedback)
const {
  ownerId: _fontOwner,
  workspaceId: _fontWorkspace,
  uploadedBy: _fontUploader,
  ...fontColumns
} = getTableColumns(t.fonts)
const assetColumns = {
  id: t.assets.id,
  canvasId: t.assets.canvasId,
  mime: t.assets.mime,
  ext: t.assets.ext,
  size: t.assets.size,
  uploadedBy: t.assets.uploadedBy,
  createdAt: t.assets.createdAt,
  description: t.assets.description,
  describedAt: t.assets.describedAt,
  describedBy: t.assets.describedBy,
  describeAttempts: t.assets.describeAttempts,
}

type Reader = Pick<Db, 'select'>
type Writer = Pick<Db, 'select' | 'insert'>

export async function readProject(tx: Reader, canvasId: string, userId: string) {
  const [canvas] = await tx
    .select(canvasColumns)
    .from(t.canvases)
    .where(and(eq(t.canvases.id, canvasId), eq(t.canvases.ownerId, userId), isNull(t.canvases.workspaceId)))
  if (!canvas) return null
  const [
    frames,
    frameVersions,
    components,
    componentRevisions,
    libraryComponents,
    tokens,
    guidelines,
    guidelineVersions,
    references,
    decisions,
    proposals,
    comments,
    activity,
    tasks,
    feedback,
    refs,
  ] = await Promise.all([
    tx.select().from(t.frames).where(eq(t.frames.canvasId, canvasId)).orderBy(t.frames.id),
    tx.select().from(t.frameVersions).where(eq(t.frameVersions.canvasId, canvasId)).orderBy(t.frameVersions.id),
    tx.select().from(t.components).where(eq(t.components.canvasId, canvasId)).orderBy(t.components.id),
    tx
      .select()
      .from(t.componentRevisions)
      .where(eq(t.componentRevisions.canvasId, canvasId))
      .orderBy(t.componentRevisions.componentId, t.componentRevisions.rev),
    tx
      .select()
      .from(t.libraryComponents)
      .where(eq(t.libraryComponents.canvasId, canvasId))
      .orderBy(t.libraryComponents.id),
    tx.select().from(t.designTokens).where(eq(t.designTokens.canvasId, canvasId)).orderBy(t.designTokens.name),
    tx.select().from(t.guidelines).where(eq(t.guidelines.canvasId, canvasId)).orderBy(t.guidelines.name),
    tx
      .select()
      .from(t.guidelineVersions)
      .where(eq(t.guidelineVersions.canvasId, canvasId))
      .orderBy(t.guidelineVersions.id),
    tx
      .select()
      .from(t.memoryReferences)
      .where(eq(t.memoryReferences.canvasId, canvasId))
      .orderBy(t.memoryReferences.id),
    tx.select().from(t.decisions).where(eq(t.decisions.canvasId, canvasId)).orderBy(t.decisions.id),
    tx.select().from(t.memoryProposals).where(eq(t.memoryProposals.canvasId, canvasId)).orderBy(t.memoryProposals.id),
    tx.select().from(t.comments).where(eq(t.comments.canvasId, canvasId)).orderBy(t.comments.id),
    tx.select().from(t.activity).where(eq(t.activity.canvasId, canvasId)).orderBy(t.activity.id),
    tx.select(taskColumns).from(t.tasks).where(eq(t.tasks.canvasId, canvasId)).orderBy(t.tasks.id),
    tx.select(feedbackColumns).from(t.feedback).where(eq(t.feedback.canvasId, canvasId)).orderBy(t.feedback.id),
    tx
      .select(getTableColumns(t.assetRefs))
      .from(t.assetRefs)
      .innerJoin(t.frames, eq(t.assetRefs.frameId, t.frames.id))
      .where(eq(t.frames.canvasId, canvasId))
      .orderBy(t.assetRefs.frameId, t.assetRefs.assetId),
  ])
  return {
    canvas,
    frames,
    frameVersions,
    components,
    componentRevisions,
    libraryComponents,
    tokens,
    guidelines,
    guidelineVersions,
    references,
    decisions,
    proposals,
    comments,
    activity,
    tasks,
    feedback,
    refs,
  }
}

export async function readProjectAssets(tx: Reader, canvasId: string, ids: string[]) {
  const owned = await tx.select().from(t.assets).where(eq(t.assets.canvasId, canvasId))
  const assets = new Map(owned.map((asset) => [asset.id, asset]))
  const remaining = ids.filter((id) => !assets.has(id))
  for (let at = 0; at < remaining.length; at += 500) {
    const found = await tx
      .select()
      .from(t.assets)
      .where(inArray(t.assets.id, remaining.slice(at, at + 500)))
    for (const asset of found) assets.set(asset.id, asset)
  }
  return assets
}

export function portableAsset(row: typeof t.assets.$inferSelect) {
  return {
    id: row.id,
    canvasId: row.canvasId,
    mime: row.mime,
    ext: row.ext,
    size: row.size,
    uploadedBy: row.uploadedBy,
    createdAt: row.createdAt,
    description: row.description,
    describedAt: row.describedAt,
    describedBy: row.describedBy,
    describeAttempts: row.describeAttempts,
  }
}

export function readPersonalFonts(tx: Reader, ownerId: string) {
  return tx
    .select(fontColumns)
    .from(t.fonts)
    .where(and(eq(t.fonts.ownerId, ownerId), isNull(t.fonts.workspaceId)))
    .orderBy(t.fonts.id)
}

type Project = NonNullable<Awaited<ReturnType<typeof readProject>>>
export type ProjectBackupData = Project & {
  assets: ReturnType<typeof portableAsset>[]
  fonts: Awaited<ReturnType<typeof readPersonalFonts>>
}

const text = z.string()
const id = text
  .min(1)
  .max(200)
  .regex(/^[A-Za-z0-9_:-]+$/)
const number = z.number()
const timestamp = z.number().int().nonnegative()
const prop = z.strictObject({
  name: text,
  type: z.enum(PROP_TYPES),
  default: text.optional(),
  options: z.array(text).optional(),
  description: text.optional(),
})
const code = z.strictObject({ path: text.optional(), name: text.optional(), snippet: text.optional() })
const componentFields = {
  head: z.array(text),
  props: z.array(prop),
}
const definitionFields = {
  ...componentFields,
  code,
  slots: z.array(z.strictObject({ name: text, suggested: z.array(text) })),
}

/* Use the allowlisted table columns for scalar validation. JSON columns need their own shape
   because the database cannot validate what the editor will read back from them. */
function row(columns: Record<string, Column>, json: Record<string, z.ZodType> = {}) {
  const fields = Object.entries(columns).map(([name, column]) => {
    const check =
      json[name] ??
      (column.dataType === 'string'
        ? text
        : column.dataType === 'boolean'
          ? z.boolean()
          : column.columnType === 'PgDoublePrecision'
            ? number
            : column.dataType === 'number'
              ? number.int()
              : z.never())
    return [name, column.notNull ? check : check.nullable()] as const
  })
  return z.strictObject(Object.fromEntries(fields))
}

const backupData = z.strictObject({
  canvas: row(canvasColumns, {
    id,
    pages: z.array(z.strictObject({ id, name: text, startFrameId: id.optional(), background: text.optional() })),
    guides: z.array(z.strictObject({ id, pageId: id, axis: z.enum(['v', 'h']), at: number })),
    tokenThemes: z.array(text),
  }),
  frames: z.array(
    row(getTableColumns(t.frames), {
      id,
      pageId: id,
      approval: z.strictObject({
        status: z.enum(['ready_for_dev', 'needs_review']),
        approvedBy: text,
        approvedByUserId: text,
        approvedAt: timestamp,
        approvedFrameUpdatedAt: timestamp,
        approvedVia: text.optional(),
      }),
    }),
  ),
  frameVersions: z.array(row(getTableColumns(t.frameVersions))),
  components: z.array(
    row(getTableColumns(t.components), {
      ...definitionFields,
      source: z.strictObject({ canvasId: id, componentId: id, rev: number.int(), library: z.literal(true).optional() }),
      legacyHistory: z.array(
        z.strictObject({
          ...componentFields,
          rev: number.int(),
          renderRev: number.int().optional(),
          template: text,
          rawCss: text,
          savedAt: timestamp,
          savedBy: text,
        }),
      ),
    }),
  ),
  componentRevisions: z.array(row(getTableColumns(t.componentRevisions), componentFields)),
  libraryComponents: z.array(
    row(getTableColumns(t.libraryComponents), { ...definitionFields, nested: z.record(id, id) }),
  ),
  tokens: z.array(row(getTableColumns(t.designTokens), { themes: z.record(text, text) })),
  guidelines: z.array(row(getTableColumns(t.guidelines))),
  guidelineVersions: z.array(row(getTableColumns(t.guidelineVersions))),
  references: z.array(row(getTableColumns(t.memoryReferences))),
  decisions: z.array(row(getTableColumns(t.decisions))),
  proposals: z.array(row(getTableColumns(t.memoryProposals))),
  comments: z.array(row(getTableColumns(t.comments), { elementOrigin: z.strictObject({ x: number, y: number }) })),
  activity: z.array(row(getTableColumns(t.activity))),
  tasks: z.array(row(taskColumns)),
  feedback: z.array(row(feedbackColumns)),
  refs: z.array(row(getTableColumns(t.assetRefs))),
  assets: z.array(row(assetColumns, { id, ext: text.regex(/^[a-z0-9]+$/), size: number.int().positive() })),
  fonts: z.array(row(fontColumns, { id, assetId: id, ext: text.regex(/^[a-z0-9]+$/) })),
})

export function parseProjectData(input: unknown): ProjectBackupData | null {
  const result = backupData.safeParse(input)
  /* Each shape above uses the same column set as readProject and readPersonalFonts. */
  return result.success ? (result.data as unknown as ProjectBackupData) : null
}

/* Batch by field count to keep parameter counts bounded even for years of history. */
async function insertRows<T extends PgTable>(tx: Writer, table: T, rows: PgInsertValue<T>[]) {
  for (let start = 0; start < rows.length; start += 100) await tx.insert(table).values(rows.slice(start, start + 100))
}

export async function insertProject(tx: Writer, project: ProjectBackupData, ownerId: string, savedAt: number) {
  await tx.insert(t.canvases).values({ ...project.canvas, ownerId })
  await insertRows(tx, t.frames, project.frames)
  await insertRows(tx, t.frameVersions, project.frameVersions)
  await insertRows(tx, t.components, project.components)
  await insertRows(tx, t.componentRevisions, project.componentRevisions)
  await insertRows(tx, t.libraryComponents, project.libraryComponents)
  await insertRows(tx, t.designTokens, project.tokens)
  await insertRows(tx, t.guidelines, project.guidelines)
  await insertRows(tx, t.guidelineVersions, project.guidelineVersions)
  await insertRows(tx, t.memoryReferences, project.references)
  await insertRows(tx, t.decisions, project.decisions)
  await insertRows(tx, t.memoryProposals, project.proposals)
  await insertRows(tx, t.activity, project.activity)
  /* The receiving machine has no live agent from the source run. Keep its messages and IDs,
     pause outstanding work and let the person choose when to retry it. */
  const interrupted = { failedAt: savedAt, failureReason: 'Paused when the project was restored.' }
  await insertRows(
    tx,
    t.comments,
    project.comments.map((c) =>
      (c.forAgent || c.claimedBy) && !c.resolvedAt && !c.failedAt ? { ...c, ...interrupted } : c,
    ),
  )
  await insertRows(
    tx,
    t.feedback,
    project.feedback.map((f) => (!f.completedAt && !f.failedAt ? { ...f, ...interrupted } : f)),
  )
  await insertRows(
    tx,
    t.tasks,
    project.tasks.map((task) =>
      task.endedAt
        ? task
        : task.queuedBy
          ? { ...task, ...interrupted, failedAt: task.failedAt ?? savedAt }
          : { ...task, endedAt: savedAt },
    ),
  )
  await insertRows(tx, t.assetRefs, project.refs)
}

export async function insertProjectMedia(tx: Writer, project: ProjectBackupData, ownerId: string) {
  await insertRows(
    tx,
    t.assets,
    project.assets.map((asset) => ({ ...asset, ownerId })),
  )
  const fonts = project.fonts.map((font) => ({ ...font, ownerId, uploadedBy: ownerId, workspaceId: null }))
  await insertRows(tx, t.fonts, fonts)
  return fonts
}

export const readProjectTransaction = <T>(read: (tx: Reader) => Promise<T>) =>
  db.transaction(read, { isolationLevel: 'repeatable read', accessMode: 'read only' })
