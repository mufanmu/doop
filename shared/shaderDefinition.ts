export const GLSL_TYPE = 'text/x-glsl'

interface ShaderAttributes {
  source: string
  vertex?: string | null
  uniforms?: string | null
  p3Uniforms?: string | null
  textures?: string | null
  time?: string | null
  speed?: string | null
  mipmaps?: string | null
}

type ShaderUniform = number | boolean | number[] | number[][]
type Rgba = [number, number, number, number]
type ShaderColorUniform = Rgba | Rgba[]

export interface ShaderPreviewParameters {
  uniforms: string
  p3Uniforms?: string
  speed: string
  time: string
}

export interface ShaderDefinition {
  entry: string
  source: string
  vertexEntry?: string
  vertex?: string
  modules: Record<string, string>
  uniforms: Record<string, ShaderUniform>
  p3Uniforms?: Record<string, ShaderColorUniform>
  textures: Record<string, string>
  time: number
  speed: number
  mipmaps?: string[]
}

/** Also serialized into Doop's offline preview. Keep dependencies inside this function. */
export function readShaderDefinition(attributes: ShaderAttributes, lookup: (id: string) => string | undefined) {
  const name = /^[A-Za-z_][\w-]{0,79}$/
  const uniformName = /^[A-Za-z_]\w{0,79}$/
  const modules = new Map<string, string>()
  let remaining = 128 * 1024

  function include(id: string, stack: string[]): string {
    if (!name.test(id)) throw new Error('invalid-shader-source-id')
    if (stack.includes(id)) throw new Error(`cyclic-shader-module:${id}`)
    if (stack.length >= 16 || (!modules.has(id) && modules.size >= 32)) throw new Error('shader-module-limit')
    const code = lookup(id)
    if (!code?.trim()) throw new Error(`missing-shader-source:${id}`)
    remaining -= code.length
    if (remaining < 0) throw new Error('shader-source-size-limit')
    modules.set(id, code)
    return code.replace(/^[\t ]*#\s*include\b[^\r\n]*/gm, (line) => {
      const dependency = /^\s*#\s*include\s+<([\w-]+)>[\t ]*$/.exec(line)?.[1]
      if (!dependency) throw new Error('invalid-shader-include')
      return include(dependency, [...stack, id])
    })
  }

  function entries(raw: string | null | undefined, limit: number): [string, unknown][] {
    const value: unknown = JSON.parse(raw ?? '{}')
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid-shader-parameters')
    const result = Object.entries(value)
    if (
      result.length > limit ||
      result.some(
        ([key]) =>
          !uniformName.test(key) ||
          key === 'u_time' ||
          key === 'u_resolution' ||
          (attributes.vertex && key === 'u_pixelRatio'),
      )
    )
      throw new Error('invalid-shader-uniform-name-or-limit')
    return result
  }

  const float = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(Math.fround(value))
  const vector = (value: unknown): value is number[] =>
    Array.isArray(value) && value.length >= 2 && value.length <= 4 && value.every(float)
  const rgba = (value: unknown): value is Rgba =>
    vector(value) && value.length === 4 && value.every((channel) => channel >= 0 && channel <= 1)
  const entry = attributes.source.trim()
  const vertexEntry = attributes.vertex?.trim()
  try {
    const source = include(entry, [])
    const vertex = vertexEntry ? include(vertexEntry, []) : undefined
    const uniforms = Object.fromEntries(
      entries(attributes.uniforms, vertex ? 64 : 32).map(([key, value]): [string, ShaderUniform] => {
        if (float(value) || typeof value === 'boolean' || vector(value)) return [key, value]
        if (
          Array.isArray(value) &&
          value.length >= 1 &&
          value.length <= 40 &&
          value.every(vector) &&
          value.every((v) => v.length === value[0]?.length)
        )
          return [key, value]
        throw new Error(`invalid-shader-uniform:${key}`)
      }),
    )
    const p3Uniforms = Object.fromEntries(
      entries(attributes.p3Uniforms, vertex ? 64 : 32).map(([key, value]): [string, ShaderColorUniform] => {
        const base = uniforms[key]
        if (vector(base) && base.length === 4 && rgba(value)) return [key, value]
        if (
          Array.isArray(base) &&
          Array.isArray(value) &&
          base.length === value.length &&
          base.every((item) => vector(item) && item.length === 4) &&
          value.every(rgba)
        )
          return [key, value]
        throw new Error(`invalid-shader-p3-uniform:${key}`)
      }),
    )
    const textures = Object.fromEntries(
      entries(attributes.textures, 4).map(([key, value]): [string, string] => {
        if (Object.hasOwn(uniforms, key) || typeof value !== 'string' || !value.trim())
          throw new Error(`invalid-shader-texture:${key}`)
        return [key, value.trim()]
      }),
    )
    const time = Number(attributes.time ?? 0)
    const speed = Number(attributes.speed ?? 0)
    const mipmaps = attributes.mipmaps?.trim().split(/\s+/).filter(Boolean)
    if (!float(time) || !float(speed)) throw new Error('invalid-shader-time-or-speed')
    if (mipmaps?.some((key) => !Object.hasOwn(textures, key))) throw new Error('missing-shader-mipmap-texture')
    const definition: ShaderDefinition = {
      entry,
      source,
      ...(vertex ? { vertexEntry, vertex } : {}),
      modules: Object.fromEntries(modules),
      uniforms,
      ...(Object.keys(p3Uniforms).length ? { p3Uniforms } : {}),
      textures,
      time,
      speed,
      ...(mipmaps?.length ? { mipmaps } : {}),
    }
    return { definition }
  } catch (error) {
    return { reason: error instanceof SyntaxError ? 'invalid-shader-parameter-json' : (error as Error).message }
  }
}
