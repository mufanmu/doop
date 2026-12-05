import { toProcessedGemSmoke, toProcessedHeatmap, toProcessedLiquidMetal } from '@paper-design/shaders'
import { api } from '../api'
import type { ShaderId } from './document'
import type { ShaderImage, ShaderImageMode } from './types'

function dataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

async function checkImage(file: Blob, mask: boolean) {
  const url = URL.createObjectURL(file)
  const image = new Image()
  image.src = url
  try {
    await image.decode()
    const width = image.naturalWidth
    const height = image.naturalHeight
    const ratio = Math.min(1, 2048 / Math.max(width, height))
    if (!mask && file.type !== 'image/svg+xml' && Math.max(width, height) <= 4096) return { file, width, height }
    // Canvas image mode rasterizes uploaded SVGs locally and leaves their code inert.
    const buffer = document.createElement('canvas')
    buffer.width = Math.max(1, Math.round(width * ratio))
    buffer.height = Math.max(1, Math.round(height * ratio))
    const context = buffer.getContext('2d')
    if (!context) throw new Error('shader-image-canvas-unavailable')
    context.drawImage(image, 0, 0, buffer.width, buffer.height)
    const raster = await new Promise<Blob>((resolve, reject) =>
      buffer.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('shader-image-encode-failed')))),
    )
    let preview: string | undefined
    if (mask) {
      const thumb = document.createElement('canvas')
      const scale = 64 / Math.max(width, height)
      thumb.width = Math.max(1, Math.round(width * scale))
      thumb.height = Math.max(1, Math.round(height * scale))
      thumb.getContext('2d')?.drawImage(buffer, 0, 0, thumb.width, thumb.height)
      preview = thumb.toDataURL()
    }
    return { file: raster, width, height, preview }
  } finally {
    URL.revokeObjectURL(url)
  }
}

async function prepareImage(id: ShaderId, file: File, mode: ShaderImageMode) {
  const { file: checked, width, height, preview } = await checkImage(file, mode.endsWith('mask'))
  const source = new File([checked], 'shader-image', { type: checked.type })
  const image: ShaderImage = { name: file.name, width, height, ...(preview ? { preview } : {}) }
  if (id === 'liquid-metal') return { image, blob: (await toProcessedLiquidMetal(source)).pngBlob }
  if (id === 'gem-smoke') return { image, blob: (await toProcessedGemSmoke(source)).pngBlob }
  if (id === 'heatmap') return { image, blob: (await toProcessedHeatmap(source)).blob }
  return { image, blob: checked }
}

export async function uploadShaderImage(canvasId: string, id: ShaderId, mode: ShaderImageMode, file: File) {
  const { image, blob } = await prepareImage(id, file, mode)
  const { url } = await api.uploadAsset(canvasId, blob)
  // The project can be restored on a different local port or device.
  const texture = new URL(url, location.origin).pathname
  return { image, texture }
}

const builtinImages = new Map<string, Promise<{ image: ShaderImage; texture: string }>>()

export function defaultShaderImage(id: ShaderId, mode?: ShaderImageMode) {
  if (!mode || mode === 'optional-mask') return
  const name = mode === 'required-mask' ? 'diamond.png' : 'flowers.webp'
  const cached = builtinImages.get(name)
  if (cached) return cached
  const pending = (async () => {
    const response = await fetch(`/shaders/${name}`)
    if (!response.ok) throw new Error('shader-sample-image-unavailable')
    const blob = await response.blob()
    const result = await prepareImage(id, new File([blob], name, { type: blob.type }), mode)
    return { image: result.image, texture: await dataUrl(result.blob) }
  })()
  builtinImages.set(name, pending)
  void pending.catch(() => builtinImages.delete(name))
  return pending
}
