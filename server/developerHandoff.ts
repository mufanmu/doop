import packageJson from '../package.json' with { type: 'json' }
import { activeComponents } from '../shared/components.ts'
import { HANDOFF_SCHEMA, type HandoffInstance, type HandoffSnapshot } from '../shared/developerHandoff.ts'
import { DOOP_ATTR } from '../shared/doopAttrs.ts'
import { isElementId } from '../shared/elementId.ts'
import { decodeQuotes, usesFamily } from '../shared/fonts.ts'
import { componentClosure, composeFrameHtml, sharedDependencies } from '../shared/frameCompose.ts'
import { canvasPages, framePageId } from '../shared/pages.ts'
import type { Canvas, Frame } from '../shared/types.ts'
import { isFrameMidStream } from './actions.ts'
import { compactFrameHtml } from './componentActions.ts'
import { attrOf, describeInstanceProps, findMarked, readInstance } from './componentEngine.ts'
import { contextFor } from './components.ts'
import { env } from './env.ts'
import { fontsForCanvas } from './fonts.ts'
import { resourcesOf } from './frameCompose.ts'
import { pendingFrames } from './propagation.ts'

function frameInstances(frame: Frame): HandoffInstance[] {
  if (!frame.html.includes(DOOP_ATTR.instance)) return []
  const ctx = contextFor(frame.canvasId)
  return findMarked(frame.html, DOOP_ATTR.instance).flatMap(({ el }) => {
    const id = attrOf(el, DOOP_ATTR.id)
    if (!isElementId(id)) return []
    const revision = ctx.atRev(attrOf(el, DOOP_ATTR.instance)!, Number(attrOf(el, DOOP_ATTR.rev)))
    const instance = readInstance(el, revision, ctx)
    return instance
      ? [{ id, overrides: instance.overrides, ...describeInstanceProps(revision, instance.overrides) }]
      : []
  })
}

/** Same selection and two forms as `pull --ready --expand`, gathered in one store read.
 * The route holds the loaded canvas and settles propagation first. Asset URLs are immutable. */
export function handoffSnapshot(canvas: Canvas): HandoffSnapshot | undefined {
  const resources = resourcesOf(canvas)
  const definitions = canvas.components ?? []
  const mains = new Set(activeComponents(definitions).map((component) => component.mainFrameId))
  const ready = canvas.frames.filter(
    (frame) => frame.approval?.status === 'ready_for_dev' && !frame.demo && !frame.hidden && !mains.has(frame.id),
  )
  if (pendingFrames(canvas.id) || ready.some((frame) => isFrameMidStream(frame.id))) return undefined

  const frames = ready.map((frame) => {
    const { approvedByUserId: _account, ...approval } = frame.approval!
    return {
      id: frame.id,
      pageId: framePageId(canvas, frame),
      name: frame.name,
      width: frame.width,
      height: frame.height,
      version: String(frame.updatedAt),
      approval,
      source: compactFrameHtml(frame),
      rendered: composeFrameHtml(frame.html, resources),
      instances: frameInstances(frame),
      dependencies: sharedDependencies(frame.html, resources),
    }
  })
  const components = componentClosure(
    frames.flatMap((frame) => frame.dependencies.components),
    definitions,
  ).map(
    ({
      history: _history,
      css: _scoped,
      createdAt: _created,
      updatedAt: _updated,
      updatedBy: _author,
      deletedAt: _deletedAt,
      deletedBy: _deletedBy,
      ...component
    }) => component,
  )
  const rendered = frames.map((frame) => decodeQuotes(frame.rendered))
  const fonts = fontsForCanvas(canvas).filter((face) =>
    rendered.some((html) => html.includes(face.url) || usesFamily(html, face.family)),
  )
  return {
    schemaVersion: HANDOFF_SCHEMA,
    doopVersion: packageJson.version,
    assetOrigin: new URL(env.BETTER_AUTH_URL).origin,
    canvas: { id: canvas.id, name: canvas.name, pages: canvasPages(canvas) },
    frames,
    components,
    tokens: [...resources.tokens],
    themes: [...resources.themes],
    fonts,
  }
}
