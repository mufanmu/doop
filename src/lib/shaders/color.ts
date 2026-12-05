import { convert, parseColor } from '@orshot/colorshot'
import { getShaderColorFromString } from '@paper-design/shaders'
import { parseDisplayP3 } from '../cssValues'

export { parseDisplayP3 as parseShaderDisplayP3 }

export function shaderColorInSpace(value: string, space: 'srgb' | 'display-p3'): [number, number, number, number] {
  const wide = parseDisplayP3(value)
  if (!wide && space === 'srgb') return getShaderColorFromString(value)
  const color = wide ?? parseColor(value)?.color
  if (!color) return getShaderColorFromString(value)
  const { coords, alpha } = convert(color, space)
  const clamp = (channel: number) => Math.min(1, Math.max(0, channel))
  return [clamp(coords[0]), clamp(coords[1]), clamp(coords[2]), clamp(alpha)]
}
