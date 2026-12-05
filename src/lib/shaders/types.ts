export type ShaderValue = number | boolean | string | string[]
export type ShaderValues = Record<string, ShaderValue>

type Section = 'parameters' | 'image' | 'transform' | 'grain' | 'margin' | 'advanced' | 'colors'
type Field = { name: string; group: Section; uniform?: string }

export type ShaderNumber = Field & {
  kind: 'number'
  range?: readonly [number, number]
  min?: number
  max?: number
  step?: number
  unit?: '%' | '°' | 'ms'
}

export type ShaderControl =
  | ShaderNumber
  | (Field &
      (
        | { kind: 'color' | 'boolean' }
        | { kind: 'palette'; max: number }
        | { kind: 'choice'; options: Record<string, number> }
      ))

export type ShaderImageMode = 'required' | 'optional' | 'required-mask' | 'optional-mask'
export type ShaderImage = { name: string; width: number; height: number; preview?: string }

export interface ShaderSettings {
  values: ShaderValues
  preset: string | null
  image?: ShaderImage
}

export interface ShaderCatalogEntry {
  name: string
  controls: readonly ShaderControl[]
  presets: readonly { name: string; values: ShaderValues }[]
  image?: ShaderImageMode
  mipmaps?: boolean
  imageFlag?: boolean
  noise?: boolean
}

export type ShaderGroup = { name: string; ids: readonly string[] }
