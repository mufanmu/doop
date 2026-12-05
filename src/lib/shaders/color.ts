import { convert, parseColor } from '@orshot/colorshot'
import { getShaderColorFromString } from '@paper-design/shaders'

export function parseShaderDisplayP3(css: string) {
  if (!/^\s*color\(\s*display-p3\s/i.test(css)) return null
  const parsed = parseColor(css)
  if (parsed?.format !== 'display-p3' || !parsed.color.coords.every(Number.isFinite)) return null
  return parsed.color
}

export function shaderColorInSpace(value: string, space: 'srgb' | 'display-p3'): [number, number, number, number] {
  const wide = parseShaderDisplayP3(value)
  if (!wide && space === 'srgb') return getShaderColorFromString(value)
  const color = wide ?? parseColor(value)?.color
  if (!color) return getShaderColorFromString(value)
  const { coords, alpha } = convert(color, space)
  const clamp = (channel: number) => Math.min(1, Math.max(0, channel))
  return [clamp(coords[0]), clamp(coords[1]), clamp(coords[2]), clamp(alpha)]
}
