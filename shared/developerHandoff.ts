import type { ComponentDef, InstanceOverrides } from './components.ts'
import type { DesignToken } from './designTokens.ts'
import type { CustomFont } from './fonts.ts'
import type { CanvasPageInfo, FrameApproval } from './types.ts'

export const HANDOFF_FORMAT = 'doop-developer-handoff'
export const HANDOFF_SCHEMA = 1
export const HANDOFF_MARKER = '<!-- Doop developer handoff. Read-only design reference. -->'
export const HANDOFF_WIDTHS = [375, 520, 521, 800] as const

export type HandoffComponent = Pick<
  ComponentDef,
  | 'id'
  | 'name'
  | 'description'
  | 'template'
  | 'rawCss'
  | 'head'
  | 'props'
  | 'slots'
  | 'rev'
  | 'renderRev'
  | 'mainFrameId'
  | 'code'
  | 'source'
  | 'status'
>

export type HandoffPropSource = 'instance-override' | 'component-prop-default' | 'template-binding'

export interface HandoffInstance {
  id: string
  props: Record<string, string>
  propSources: Record<string, HandoffPropSource>
  overrides: InstanceOverrides
}

export interface HandoffFrame {
  id: string
  pageId: string
  name: string
  width: number
  height: number
  version: string
  approval: Omit<FrameApproval, 'approvedByUserId'>
  source: string
  rendered: string
  instances: HandoffInstance[]
  dependencies: { tokens: string[]; components: string[] }
}

export interface HandoffSnapshot {
  schemaVersion: typeof HANDOFF_SCHEMA
  doopVersion: string
  assetOrigin: string
  canvas: { id: string; name: string; pages: CanvasPageInfo[] }
  frames: HandoffFrame[]
  components: HandoffComponent[]
  tokens: DesignToken[]
  themes: string[]
  fonts: CustomFont[]
}
