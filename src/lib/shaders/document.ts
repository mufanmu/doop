import * as paper from '@paper-design/shaders'
import { DOOP_ATTR } from '../../../shared/doopAttrs'
import { newElementId } from '../../../shared/elementId'
import { GLSL_TYPE, type ShaderDefinition, type ShaderPreviewParameters } from '../../../shared/shaderDefinition'
import { parseShaderDisplayP3, shaderColorInSpace } from './color'
import { translateShader } from './labels'
import { shaderCatalog, type ShaderId } from './catalogData'
import { vertexShaderSource } from './paperVertex'
import type { ShaderCatalogEntry, ShaderSettings, ShaderValue } from './types'
import type { Locale } from '../i18n'

export type { ShaderId } from './catalogData'
export const SHADER_SIZE = { width: 800, height: 600 }
const VERTEX = 'paper-vertex'
const FRAGMENT = 'paper-fragment'

const fragments: Record<ShaderId, string> = {
  'paper-texture': paper.paperTextureFragmentShader,
  'fluted-glass': paper.flutedGlassFragmentShader,
  water: paper.waterFragmentShader,
  'image-dithering': paper.imageDitheringFragmentShader,
  'halftone-dots': paper.halftoneDotsFragmentShader,
  'halftone-cmyk': paper.halftoneCmykFragmentShader,
  'lens-distortion': paper.lensDistortionFragmentShader,
  heatmap: paper.heatmapFragmentShader,
  'liquid-metal': paper.liquidMetalFragmentShader,
  'gem-smoke': paper.gemSmokeFragmentShader,
  'mesh-gradient': paper.meshGradientFragmentShader,
  'static-mesh-gradient': paper.staticMeshGradientFragmentShader,
  'static-radial-gradient': paper.staticRadialGradientFragmentShader,
  dithering: paper.ditheringFragmentShader,
  'grain-gradient': paper.grainGradientFragmentShader,
  'dot-orbit': paper.dotOrbitFragmentShader,
  'dot-grid': paper.dotGridFragmentShader,
  warp: paper.warpFragmentShader,
  spiral: paper.spiralFragmentShader,
  swirl: paper.swirlFragmentShader,
  waves: paper.wavesFragmentShader,
  'neuro-noise': paper.neuroNoiseFragmentShader,
  'perlin-noise': paper.perlinNoiseFragmentShader,
  'simplex-noise': paper.simplexNoiseFragmentShader,
  voronoi: paper.voronoiFragmentShader,
  'pulsing-border': paper.pulsingBorderFragmentShader,
  metaballs: paper.metaballsFragmentShader,
  'color-panels': paper.colorPanelsFragmentShader,
  'smoke-ring': paper.smokeRingFragmentShader,
  'god-rays': paper.godRaysFragmentShader,
}

export function shaderEntry(id: ShaderId): ShaderCatalogEntry {
  return shaderCatalog[id]
}

function isShaderId(id: string | undefined): id is ShaderId {
  return !!id && Object.hasOwn(shaderCatalog, id)
}

export function shaderPreset(entry: ShaderCatalogEntry, name?: string): ShaderSettings {
  const first = entry.presets[0]
  const preset = entry.presets.find((p) => p.name === name) ?? first
  return {
    preset: preset?.name ?? null,
    values: {
      ...paper.defaultObjectSizing,
      frame: 0,
      speed: 0,
      margin: 0,
      ...first?.values,
      ...preset?.values,
    },
  }
}

function jsonObject(text: string | null): Record<string, unknown> {
  try {
    const object: unknown = JSON.parse(text ?? '{}')
    if (object && typeof object === 'object' && !Array.isArray(object)) return object as Record<string, unknown>
  } catch {
    // A frame's HTML may be hand-edited.
  }
  return {}
}

function isImageInfo(value: unknown): value is NonNullable<ShaderSettings['image']> {
  if (!value || typeof value !== 'object') return false
  const info = value as Partial<NonNullable<ShaderSettings['image']>>
  return (
    typeof info.name === 'string' &&
    typeof info.width === 'number' &&
    typeof info.height === 'number' &&
    (info.preview === undefined || typeof info.preview === 'string')
  )
}

export function findShader(doc: Document, selector: string) {
  try {
    const node = doc.querySelector<HTMLCanvasElement>(selector)
    const id = node?.getAttribute(DOOP_ATTR.shaderEffect) ?? undefined
    if (node?.tagName !== 'CANVAS' || !isShaderId(id)) return null
    const entry = shaderEntry(id)
    const data = jsonObject(node.getAttribute(DOOP_ATTR.shaderSettings))
    const settings = shaderPreset(entry, typeof data.preset === 'string' ? data.preset : undefined)
    if (data.preset === null) settings.preset = null
    if (isImageInfo(data.image)) settings.image = data.image
    const values = jsonObject(JSON.stringify(data.values))
    for (const { name, kind } of entry.controls) {
      const value = values[name]
      if (kind === 'number' && typeof value === 'number' && Number.isFinite(value)) settings.values[name] = value
      if (kind === 'boolean' && typeof value === 'boolean') settings.values[name] = value
      if ((kind === 'color' || kind === 'choice') && typeof value === 'string') settings.values[name] = value
      if (kind === 'palette' && Array.isArray(value) && value.length && value.every((c) => typeof c === 'string'))
        settings.values[name] = value
    }
    const { u_image: texture } = jsonObject(node.getAttribute(DOOP_ATTR.shaderTextures))
    return { node, id, entry, settings, texture: typeof texture === 'string' && settings.image ? texture : undefined }
  } catch {
    return null
  }
}

let noiseTexture: string | undefined

function runtimeUniforms(entry: ShaderCatalogEntry, settings: ShaderSettings) {
  const { values, image } = settings
  const uniforms: ShaderDefinition['uniforms'] = {
    u_fit: paper.ShaderFitOptions[values.fit as keyof typeof paper.ShaderFitOptions] ?? 1,
    u_originX: Number(values.originX),
    u_originY: Number(values.originY),
    u_rotation: Number(values.rotation),
    u_scale: Math.max(0.01, Number(values.scale)),
    u_offsetX: Number(values.offsetX),
    u_offsetY: Number(values.offsetY),
    u_worldWidth: Number(values.worldWidth),
    u_worldHeight: Number(values.worldHeight),
  }
  const wide = entry.controls.some((field) => {
    const value = values[field.name]
    if (field.kind === 'palette' && Array.isArray(value)) return value.slice(0, field.max).some(parseShaderDisplayP3)
    return field.kind === 'color' && typeof value === 'string' && !!parseShaderDisplayP3(value)
  })
  const p3Uniforms: NonNullable<ShaderDefinition['p3Uniforms']> = {}
  if (entry.imageFlag) uniforms.u_isImage = !!image
  for (const field of entry.controls) {
    const { name, kind } = field
    if (['fit', 'frame', 'speed', 'margin'].includes(name)) continue
    const value = values[name]
    const uniform = field.uniform ?? `u_${name}`
    if (kind === 'palette' && Array.isArray(value)) {
      const palette = value.slice(0, field.max)
      uniforms[uniform] = palette.map((color) => shaderColorInSpace(color, 'srgb'))
      if (wide) p3Uniforms[uniform] = palette.map((color) => shaderColorInSpace(color, 'display-p3'))
      uniforms.u_colorsCount = palette.length
    } else if (kind === 'choice' && typeof value === 'string' && Object.hasOwn(field.options, value)) {
      uniforms[uniform] = field.options[value]!
    } else if (kind === 'color' && typeof value === 'string') {
      uniforms[uniform] = shaderColorInSpace(value, 'srgb')
      if (wide) p3Uniforms[uniform] = shaderColorInSpace(value, 'display-p3')
    } else if (typeof value === 'boolean' || typeof value === 'number') {
      uniforms[uniform] = value
    }
  }
  return { uniforms, p3Uniforms: wide ? p3Uniforms : undefined }
}

export function shaderPreviewEdit(entry: ShaderCatalogEntry, settings: ShaderSettings): ShaderPreviewParameters {
  const { uniforms, p3Uniforms } = runtimeUniforms(entry, settings)
  return {
    uniforms: JSON.stringify(uniforms),
    ...(p3Uniforms ? { p3Uniforms: JSON.stringify(p3Uniforms) } : {}),
    speed: String(settings.values.speed ?? 0),
    time: String(Number(settings.values.frame ?? 0) / 1000),
  }
}

export function writeShader(
  node: HTMLCanvasElement,
  entry: ShaderCatalogEntry,
  settings: ShaderSettings,
  texture?: string,
) {
  const edit = shaderPreviewEdit(entry, settings)
  const textures: Record<string, string> = {}
  if (entry.image) textures.u_image = texture ?? paper.emptyPixel
  if (entry.noise) {
    noiseTexture ??= paper.getShaderNoiseTexture()?.src
    if (noiseTexture) textures.u_noiseTexture = noiseTexture
  }
  node.setAttribute(DOOP_ATTR.shaderSettings, JSON.stringify(settings))
  node.setAttribute(DOOP_ATTR.shaderUniforms, edit.uniforms)
  if (edit.p3Uniforms) node.setAttribute(DOOP_ATTR.shaderP3Uniforms, edit.p3Uniforms)
  else node.removeAttribute(DOOP_ATTR.shaderP3Uniforms)
  node.setAttribute(DOOP_ATTR.shaderTextures, JSON.stringify(textures))
  node.setAttribute(DOOP_ATTR.shaderSpeed, edit.speed)
  node.setAttribute(DOOP_ATTR.shaderTime, edit.time)
  if (entry.mipmaps) node.setAttribute(DOOP_ATTR.shaderMipmaps, 'u_image')
}

export function editShaderValue(settings: ShaderSettings, name: string, value: ShaderValue): ShaderSettings {
  const values = { ...settings.values, [name]: value }
  if (name === 'margin') for (const side of ['Left', 'Right', 'Top', 'Bottom']) values[`margin${side}`] = value
  return { ...settings, preset: null, values }
}

export function shaderDocument(
  id: ShaderId,
  nodeId: string,
  locale: Locale,
  settings: ShaderSettings,
  texture?: string,
  size = SHADER_SIZE,
): string {
  const entry = shaderEntry(id)
  const doc = new DOMParser().parseFromString('<!doctype html><html><head></head><body></body></html>', 'text/html')
  const label = translateShader(locale, entry.name)
  doc.documentElement.style.cssText = 'width:100%;height:100%;margin:0;'
  doc.body.style.cssText = 'width:100%;height:100%;margin:0;'
  doc.body.setAttribute(DOOP_ATTR.canvasElement, 'true')
  const canvas = doc.createElement('canvas')
  canvas.id = nodeId
  canvas.setAttribute(DOOP_ATTR.id, newElementId())
  canvas.width = size.width
  canvas.height = size.height
  canvas.style.cssText = 'display:block;position:absolute;inset:0;width:100%;height:100%;margin:0;'
  canvas.setAttribute(DOOP_ATTR.name, label)
  canvas.setAttribute(DOOP_ATTR.shaderEffect, id)
  canvas.setAttribute(DOOP_ATTR.shader, FRAGMENT)
  canvas.setAttribute(DOOP_ATTR.shaderVertex, VERTEX)
  canvas.setAttribute('aria-label', label)
  writeShader(canvas, entry, settings, texture)
  for (const [name, source] of [
    [VERTEX, vertexShaderSource],
    [FRAGMENT, fragments[id]],
  ] as const) {
    const block = doc.createElement('script')
    block.type = GLSL_TYPE
    block.setAttribute(DOOP_ATTR.shaderSource, name)
    block.textContent = source
    canvas.append(block)
  }
  doc.body.append(canvas)
  return '<!doctype html>\n' + doc.documentElement.outerHTML
}
