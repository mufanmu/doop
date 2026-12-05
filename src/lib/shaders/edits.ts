import type { Frame } from '../../../shared/types'
import { api } from '../api'
import { queueDrawingSave } from '../drawing'
import { requestFrame } from '../frameBridge'
import { frameCenterPosition, stageViewportSize } from '../framePlacement'
import { historyEpoch, recordCreate, recordUpdate } from '../history'
import { getLocale } from '../i18n'
import { isLayerLocked } from '../layerEdits'
import { canEditOpenCanvas, useStore } from '../store'
import { defaultShaderImage } from './assets'
import {
  findShader,
  shaderDocument,
  shaderEntry,
  shaderPreset,
  shaderPreviewEdit,
  SHADER_SIZE,
  writeShader,
  type ShaderId,
} from './document'
import { translateShader } from './labels'
import type { ShaderSettings } from './types'

function currentShader(frame: Frame, selector: string) {
  return findShader(new DOMParser().parseFromString(frame.html, 'text/html'), selector)
}

export function addShader(id: ShaderId): Promise<void> {
  const state = useStore.getState()
  const canvasId = state.canvas?.id
  if (!canvasId || !canEditOpenCanvas(state)) return Promise.resolve()
  const pageId = state.activePageId
  const position = frameCenterPosition(state.viewport, stageViewportSize(), SHADER_SIZE)
  const locale = getLocale()
  const epoch = historyEpoch()
  return queueDrawingSave(
    async () => {
      const entry = shaderEntry(id)
      const settings = shaderPreset(entry)
      const source = await defaultShaderImage(id, entry.image)
      if (source) settings.image = source.image
      const nodeId = `doop-shader-${crypto.randomUUID()}`
      const frame = await api.createFrame(canvasId, {
        name: translateShader(locale, entry.name),
        html: shaderDocument(id, nodeId, locale, settings, source?.texture),
        pageId: pageId ?? undefined,
        ...position,
        ...SHADER_SIZE,
      })
      const current = useStore.getState()
      if (current.canvas?.id !== canvasId || historyEpoch() !== epoch) return
      current.upsertFrame(frame)
      recordCreate(frame)
      if (current.activePageId !== pageId) return
      current.setTool('select')
      current.select(frame.id)
      current.pickElement({ frameId: frame.id, selector: `#${nodeId}` })
      current.openElementPanel()
    },
    translateShader(locale, 'Could not insert the shader'),
  )
}

type ShaderChange = { settings: ShaderSettings; texture?: string }
type MutateShader = (previous: ShaderChange) => ShaderChange

/** A slider paints its changes immediately in the live runtime. Only a
 * completed gesture writes a frame and opens one normal undo step. */
export function previewShaderEdit(frame: Frame, selector: string, settings: ShaderSettings) {
  const live = currentShader(frame, selector)
  if (live)
    void requestFrame(frame.id, 'doop:shader-preview', { selector, edit: shaderPreviewEdit(live.entry, settings) })
}

export function saveShaderEdit(frame: Frame, selector: string, mutate: MutateShader): Promise<void> {
  const initial = currentShader(frame, selector)
  if (!initial) return Promise.resolve()
  const epoch = historyEpoch()
  const locale = getLocale()
  return queueDrawingSave(
    async () => {
      const state = useStore.getState()
      const latest = state.canvas?.frames.find(({ id }) => id === frame.id)
      if (!latest || historyEpoch() !== epoch || isLayerLocked(latest, selector)) return
      const doc = new DOMParser().parseFromString(latest.html, 'text/html')
      const live = findShader(doc, selector)
      if (!live || live.id !== initial.id || live.node.id !== initial.node.id) return
      const { settings, texture } = mutate(live)
      writeShader(live.node, live.entry, settings, texture)
      const html = '<!doctype html>\n' + doc.documentElement.outerHTML
      if (html === latest.html) return
      try {
        const saved = await api.updateFrame(frame.id, { html }, latest.updatedAt)
        if (useStore.getState().canvas?.id === frame.canvasId && historyEpoch() === epoch) {
          useStore.getState().upsertFrame(saved)
          recordUpdate(frame.id, { html: latest.html }, { html: saved.html }, true)
        }
      } catch (error) {
        const current = useStore.getState().canvas?.frames.find(({ id }) => id === frame.id)
        const saved = current && currentShader(current, selector)
        if (current && saved) previewShaderEdit(current, selector, saved.settings)
        throw error
      }
    },
    translateShader(locale, 'Could not save the shader'),
  )
}
