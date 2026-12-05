import { DOOP_ATTR } from '../../shared/doopAttrs'
import type { Frame } from '../../shared/types'
import { api, ApiError } from './api'
import { frameSource } from './frameCompose'
import { useStore } from './store'

const rectangle = `div[${DOOP_ATTR.drawing}="rectangle"]`
const excluded = `[${DOOP_ATTR.locked}],[${DOOP_ATTR.instance}]`

function uniqueElement(doc: Document, attr: string, value: string): Element | null {
  const found = doc.querySelectorAll(`[${attr}="${CSS.escape(value)}"]`)
  return found.length === 1 ? found[0]! : null
}

/** Carry one native rectangle's inline style onto an independently changed document.
 * Both the layer identity and its complete old markup must still be unique. */
function reapplyRectangleStyle(before: string, after: string, current: string): string | null {
  const parser = new DOMParser()
  const original = parser.parseFromString(before, 'text/html')
  const edited = parser.parseFromString(after, 'text/html')
  const live = parser.parseFromString(current, 'text/html')

  for (const layer of original.querySelectorAll(rectangle)) {
    const attr = layer.hasAttribute(DOOP_ATTR.id) ? DOOP_ATTR.id : 'id'
    const id = layer.getAttribute(attr)
    if (!id || uniqueElement(original, attr, id) !== layer || layer.closest(excluded)) continue
    const next = uniqueElement(edited, attr, id)
    if (!next?.matches(rectangle) || layer.getAttribute('style') === next.getAttribute('style')) continue
    const held = uniqueElement(live, attr, id)
    const find = layer.outerHTML
    if (!held || held.closest(excluded) || held.outerHTML !== find) return null

    const style = next.getAttribute('style')
    if (style === null) layer.removeAttribute('style')
    else layer.setAttribute('style', style)
    if (!original.isEqualNode(edited)) return null

    const at = current.indexOf(find)
    if (at < 0 || at !== current.lastIndexOf(find)) return null
    return current.slice(0, at) + next.outerHTML + current.slice(at + find.length)
  }
  return null
}

type FrameHtmlWrite = { before: Frame; frame: Frame; merged: boolean } | { conflict: Frame }

/** Use the ordinary versioned save, with at most one retry after reading the
 * version a competing save left. The retry never writes a stale document. */
export async function writeFrameHtmlEdit(base: Frame, before: string, after: string): Promise<FrameHtmlWrite> {
  let current = base
  for (let attempt = 0; attempt < 2; attempt++) {
    const html = current.html === before ? after : reapplyRectangleStyle(before, after, current.html)
    if (html === null || current.locked) return { conflict: current }
    if (html === current.html) return { before: current, frame: current, merged: html !== after }
    try {
      const saved = await api.updateFrame(current.id, { html }, current.updatedAt)
      return { before: current, frame: { ...saved, html: frameSource(saved.html) }, merged: html !== after }
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 409) throw error
      const remote = error.body.frame as Frame | undefined
      if (!remote || remote.id !== base.id) throw error
      current = { ...remote, html: frameSource(remote.html) }
    }
  }
  return { conflict: current }
}

/** A delayed reply must not replace a later version already seen in the room. */
export function acceptFrameHtmlReply(frame: Frame): void {
  const store = useStore.getState()
  const held = store.canvas?.frames.find((item) => item.id === frame.id)
  if (held && store.canvas?.id === frame.canvasId && held.updatedAt <= frame.updatedAt) store.upsertFrame(frame)
}
