import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { formatColor } from '@orshot/colorshot'
import type { Frame } from '../../shared/types'
import { pickedSelectors, useStore } from '../lib/store'
import {
  editElementGeometry,
  editPickedLayers,
  type PickedLayerEdit,
  type InspectedLayer,
  type PanelEditPhase,
  inspectElement,
  frameShows,
  onFrameChange,
  onTextSelection,
  styleElement,
  styleGesture,
  type ElementInfo,
  type GeometryEdit,
  type StylePatch,
} from '../lib/frameBridge'
import { ancestorsOf, buildLayerTree, elementHtml, findLayer, layerName } from '../lib/layers'
import { replaceLayerHtml, standaloneSelector } from '../lib/layerEdits'
import {
  aspectRatio,
  borderSummary,
  colorAlpha,
  colorWithAlpha,
  commonValue,
  parseDisplayP3,
  rgbToHex,
  sizeMode,
  type SizeMode,
} from '../lib/cssValues'
import { flexSizeAxis } from '../lib/flexLayout'
import { cn } from '@/lib/utils'
import { LayerKindIcon } from './LayerKindIcon'
import { FlexLayoutControls, PaddingControls } from './FlexLayoutControls'
import {
  Panel,
  PanelBody,
  PanelClose,
  PanelHeader,
  PanelTab,
  PanelTabPanel,
  PanelTabs,
  PanelTabsRoot,
  type PanelSurface,
} from './ui/panel'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Pressable } from './ui/pressable'
import { Textarea } from './ui/textarea'
import { ImageFill } from './ImageFill'
import { AddBackgroundFill, BackgroundLayers, PaintToggle, addBackgroundLayer } from './BackgroundLayers'
import { FillColorPicker } from './FillColorPicker'
import {
  BlendControls,
  LINE_STYLES,
  OutlineControls,
  PropertyAction,
  RadiusControls,
  ShadowControls,
  FilterControls,
  type LayerStyles,
} from './ObjectAppearance'
import { cssInput } from '../lib/objectProperties'
import { addAutoLayout, patchFrames, type FramePatch } from '../lib/actions/edits'
import { normalizeRotation } from '../../shared/frameRotation'
import { TextFormatting, TextSpacing, UnderlineControls, VerticalTextAlign } from './TextFormatting'
import { SelectionColors } from './SelectionColors'
import { pendingHistoryStep, recordCanvasStyleBatch } from '../lib/history'
import { isPersonalLocal } from '../lib/personalLocal'
import { InteractionsPanel } from './InteractionsPanel'
import { ComponentSection } from './ComponentSection'
import { Tooltip } from './ui/tooltip'
import { faceLabel, familyWeights, fontStack, libraryFamilies } from '../../shared/fonts'
import { WEB_FONTS, webFontStack } from '../../shared/webFonts'
import { useCanvasFonts } from '../lib/customFonts'
import { DEVICE_FONTS } from '../lib/deviceFonts'
import {
  aliasOf,
  effectiveValue,
  frameTheme,
  isTokenName,
  nextTokenName,
  normalizeTokenName,
  resolveToken,
  sortTokens,
  tokenLabel,
  type DesignToken,
  type TokenType,
} from '../../shared/designTokens'
import { TOKEN_TYPE_LABEL, TokenSwatch } from './TokensPanel'
import { api } from '../lib/api'
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover'
import { BracesIcon, MinusIcon, PlusIcon, SlidersIcon } from './ui/icons'
import type { FieldToken } from './ui/property-field'
import {
  AlignCenterIcon,
  AlignJustifyIcon,
  AlignLeftIcon,
  AlignRightIcon,
  ArrowUpIcon,
  BoldIcon,
  LinkIcon,
  UnlinkIcon,
  AlignStartVerticalIcon,
  AlignCenterVerticalIcon,
  AlignEndVerticalIcon,
  AlignStartHorizontalIcon,
  AlignCenterHorizontalIcon,
  AlignEndHorizontalIcon,
  FlipHorizontal2Icon,
  FlipVertical2Icon,
  RotationIcon,
  TextIcon,
  TextSizeIcon,
  StrokeWidthIcon,
  ColumnGapIcon,
  RowGapIcon,
  DropletIcon,
} from './ui/icons'
import { Switch } from './ui/switch'
import { Segmented, SegmentedItem } from './ui/segmented'
import {
  ColorField,
  FieldUnit,
  NumberField,
  LengthField,
  PropertyScrubContext,
  PropertyRow,
  PropertySection,
  SelectField,
  StaticField,
} from './ui/property-field'
import { useT, type PlainMessageKey } from '../lib/i18n'
import { LayerExportSection } from './LayerExportSection'
import { ShaderProperties } from './ShaderProperties'
import { findShader } from '../lib/shaders/document'

const TAB_KEY = 'doop:element-panel-tab'
/* Only refreshes wait for streaming chunks to settle; a new selection is
   inspected immediately. */
const INSPECT_DELAY_MS = 120
/* how long the previous element's values may stand in (inert) for the next
   one's before the panel admits it is still reading: most reads land within
   a frame or two, and a skeleton flashed in between reads as the panel
   closing and reopening */
const STALE_GRACE_MS = 400
const HTML_SAVE_DELAY_MS = 700
/* One array for "none": a selector must answer the same reference for the same state
 * (zustand 5 reads it through useSyncExternalStore), and a fresh `[]` each call never settles. */
const NO_TOKENS: DesignToken[] = []

type Tab = 'design' | 'html'
type CanvasPick = { frame: Frame; selector: string }
type BoxChange = (info: ElementInfo) => FramePatch

function readTab(): Tab {
  try {
    return localStorage.getItem(TAB_KEY) === 'html' ? 'html' : 'design'
  } catch {
    return 'design'
  }
}

/** The element properties rail — the second panel at the right, opened from
 *  a Layers row. Reads the element's computed styles out of the live frame
 *  and writes edits back as inline styles; the HTML tab edits its markup. */
export function ElementPanel({
  frame,
  selector,
  canvasPicks,
  surface = 'floating',
  className,
  style,
}: {
  frame: Frame
  selector: string
  canvasPicks?: CanvasPick[]
  surface?: PanelSurface
  className?: string
  /** carries the right edge in either canvas layout */
  style?: CSSProperties
}) {
  /* the tab sticks across elements and visits: walking the tree in HTML
     view must not snap back to Design on every row */
  const t = useT()
  const dockedPersonal = surface === 'docked' && isPersonalLocal()
  const [tab, setTab] = useState<Tab>(readTab)
  const picks = useStore((s) => {
    if (s.selectedElement?.frameId !== frame.id || s.selectedElement.selector !== selector) return null
    const selectors = pickedSelectors(s)
    return selectors.length > 1 ? selectors : null
  })
  const multiple = picks !== null || !!canvasPicks
  const standalone = !multiple && standaloneSelector(frame) === selector
  const boxPreview = useRef<{ before: Frame; patch: FramePatch } | null>(null)
  const prototypeMode = useStore((s) => s.prototypeMode)
  /* Values belong to their element. A newly selected one keeps the previous
     values on screen, inert, until its own read lands (loading placeholders
     only once that takes a while), so old values are never edited and the
     panel does not blink between two layers. */
  const [read, setRead] = useState<{ frameId: string; selector: string; info: ElementInfo } | null>(null)
  const info = read?.frameId === frame.id && read.selector === selector ? read.info : null
  const [slowFor, setSlowFor] = useState<string | null>(null)
  const target = `${frame.id}:${selector}`
  /* the grace belongs to one visit: once the read lands, a later return to
     this layer gets its grace again */
  if (info && slowFor !== null) setSlowFor(null)
  const standIn = !info && read && slowFor !== target ? read : null
  useEffect(() => {
    if (info || multiple) return
    const timer = window.setTimeout(() => setSlowFor(target), STALE_GRACE_MS)
    return () => window.clearTimeout(timer)
  }, [info, target, multiple])
  const inspected = useRef<{ frameId: string; selector: string; ready: boolean } | null>(null)

  const tree = useMemo(() => buildLayerTree(frame.html), [frame.html])
  const node = useMemo(() => findLayer(tree, selector), [tree, selector])
  const ancestors = useMemo(() => ancestorsOf(tree, selector), [tree, selector])
  const parentNode = ancestors?.at(-1) ?? null
  const ordinaryLayer = !!node && !node.component && !ancestors?.some((ancestor) => ancestor.component)
  const hasText = useMemo(() => {
    if (info) return info.hasText
    try {
      const element = new DOMParser().parseFromString(frame.html, 'text/html').querySelector(selector)
      return Array.from(element?.childNodes ?? []).some(
        (child) => child.nodeType === Node.TEXT_NODE && /\S/.test(child.textContent ?? ''),
      )
    } catch {
      return false
    }
  }, [frame.html, selector, info])

  /* re-read after every html change — remote edits and our own saves alike —
     and when the runtime finishes rendering or loading fonts */
  useEffect(() => {
    if (multiple) return
    let live = true
    let timer: number | null = null
    let request = 0
    if (inspected.current?.frameId !== frame.id || inspected.current.selector !== selector) {
      inspected.current = { frameId: frame.id, selector, ready: false }
    }
    const read = () => {
      if (timer) window.clearTimeout(timer)
      const currentRequest = ++request
      inspectElement(frame.id, selector)
        .then((next) => {
          if (!live || currentRequest !== request || !next) return
          inspected.current = { frameId: frame.id, selector, ready: true }
          setRead({ frameId: frame.id, selector, info: next })
        })
        .catch(console.error)
    }
    /* a burst of render and font-load events shares one delayed read */
    const refresh = () => {
      if (timer) window.clearTimeout(timer)
      timer = window.setTimeout(read, INSPECT_DELAY_MS)
    }
    if (inspected.current.ready) refresh()
    else read()
    const off = onFrameChange(frame.id, refresh)
    const offSelection = onTextSelection(frame.id, refresh)
    return () => {
      live = false
      off()
      offSelection()
      if (timer) window.clearTimeout(timer)
    }
  }, [frame.id, frame.html, selector, multiple])

  function acceptInspection(next: ElementInfo) {
    setRead((r) =>
      r && (r.frameId !== frame.id || r.selector !== selector) ? r : { frameId: frame.id, selector, info: next },
    )
  }

  function updateRead(request: Promise<ElementInfo | null>) {
    void request
      .then((next) => {
        if (next) acceptInspection(next)
      })
      .catch(console.error)
  }

  function apply(styles: LayerStyles) {
    if (info)
      updateRead(
        styleElement(frame.id, selector, typeof styles === 'function' ? styles(info) : styles, { discrete: true }),
      )
  }

  function editGeometry(edit: GeometryEdit) {
    if (standalone && edit.kind === 'position') {
      editCanvasBox({ [edit.axis]: Math.round(edit.value) })
      return
    }
    if (standalone && edit.kind === 'rotate') {
      editCanvasBox({ rotation: normalizeRotation(edit.value) ?? 0 })
      return
    }
    if (info) updateRead(editElementGeometry(frame.id, selector, edit))
  }

  function editCanvasBox(patch: FramePatch) {
    const store = useStore.getState()
    const current = store.canvas?.frames.find((item) => item.id === frame.id)
    if (!current || current.locked) return
    const preview = boxPreview.current
    if (preview) {
      Object.assign(preview.patch, patch)
      store.patchFrameLocal(current.id, patch)
    } else patchFrames([{ frame: current, patch }])
  }

  function scrub(phase: 'begin' | 'commit' | 'cancel') {
    if (phase === 'begin' && standalone) boxPreview.current = { before: frame, patch: {} }
    if (phase !== 'begin' && boxPreview.current) {
      const { before, patch } = boxPreview.current
      boxPreview.current = null
      const current = useStore.getState()
      if (current.canvas?.frames.some((item) => item.id === before.id)) {
        if (phase === 'cancel') {
          const restore = Object.fromEntries(Object.keys(patch).map((key) => [key, before[key as keyof FramePatch]]))
          current.patchFrameLocal(before.id, restore)
        } else patchFrames([{ frame: before, patch }])
      }
    }
    updateRead(styleGesture(frame.id, selector, phase))
  }

  function selectTab(next: Tab) {
    setTab(next)
    try {
      localStorage.setItem(TAB_KEY, next)
    } catch {
      /* private mode: the choice just doesn't stick */
    }
  }

  /* closing the panel is only that: the element stays picked, its outline
     and grips in place, and later picks leave it closed until the rail's
     button opens it again */
  function close() {
    useStore.getState().closeProperties()
  }

  const name = node ? layerName(node) : selector.split(' > ').at(-1)
  const parentLabel = parentNode ? `${parentNode.tag}${parentNode.detail}` : 'body'

  return (
    <Panel
      surface={surface}
      className={cn(
        surface === 'floating' && 'top-2.5 max-h-[calc(100%-24px)] w-[244px] transition-[right] duration-150',
        surface === 'docked' && 'w-[244px] border-l',
        className,
      )}
      style={style}
    >
      <PanelTabsRoot
        value={prototypeMode ? 'prototype' : tab}
        onValueChange={(v) => {
          /* the Prototype tab is Prototype mode: picking it (or the tool
             rail's mode switch) turns the canvas connectors on as well */
          useStore.getState().setPrototypeMode(v === 'prototype')
          if (v !== 'prototype') selectTab(v === 'html' ? 'html' : 'design')
        }}
      >
        <PanelHeader className={cn('pl-2', dockedPersonal && 'order-2 border-t border-b-0')}>
          <PanelTabs>
            <PanelTab value="design">{t('inspector.tabDesign')}</PanelTab>
            <PanelTab value="html">{t('inspector.tabHtml')}</PanelTab>
            <PanelTab value="prototype">{t('inspector.tabPrototype')}</PanelTab>
          </PanelTabs>
          <PanelClose onClick={close} />
        </PanelHeader>
        <div
          className={cn(
            'flex flex-none items-center gap-[7px] border-b border-line-soft px-3 py-2.5',
            dockedPersonal && 'order-1 border-t border-b-0 py-1.5',
          )}
        >
          <span className="grid size-5 flex-none place-items-center text-ink-faint">
            <LayerKindIcon kind={node?.kind ?? 'box'} />
          </span>
          <span className="min-w-0 flex-1 truncate text-body font-medium text-ink">
            {multiple && tab === 'design' && !prototypeMode
              ? t('inspector.selectedLayerCount', { count: canvasPicks?.length ?? picks?.length ?? 0 })
              : name}
            {(!multiple || tab !== 'design' || prototypeMode) && (
              <small className="ml-[5px] text-caption font-normal text-ink-faint">
                {t('inspector.inParent', { parent: parentLabel })}
              </small>
            )}
          </span>
          {parentNode && (
            <Tooltip label={t('inspector.selectParent')} side="bottom" align="end">
              <Button
                variant="bare"
                size="icon-sm"
                className="size-[22px] text-ink-faint hover:bg-paper-deep hover:text-ink"
                aria-label={t('inspector.selectParent')}
                onClick={() =>
                  useStore.getState().setSelectedElement({ frameId: frame.id, selector: parentNode.selector })
                }
              >
                <ArrowUpIcon className="size-3.5" />
              </Button>
            </Tooltip>
          )}
        </div>
        <PanelTabPanel value="design">
          <PanelBody>
            {!multiple && <ComponentSection frame={frame} selector={selector} />}
            {canvasPicks ? (
              <CanvasPickedDesign key={canvasPicks.map((pick) => pick.frame.id).join(',')} picks={canvasPicks} />
            ) : picks ? (
              <PickedDesign key={JSON.stringify([frame.id, picks])} frame={frame} picks={picks} />
            ) : info ? (
              <PropertyScrubContext.Provider
                value={{ onStart: () => scrub('begin'), onEnd: (cancel) => scrub(cancel ? 'cancel' : 'commit') }}
              >
                <DesignTab
                  key={`${frame.id}:${selector}`}
                  frame={frame}
                  selector={selector}
                  info={info}
                  onInspect={acceptInspection}
                  apply={apply}
                  editGeometry={editGeometry}
                  editCanvasBox={standalone && !frame.locked ? (change) => editCanvasBox(change(info)) : undefined}
                  ordinaryLayer={ordinaryLayer}
                  dockedPersonal={dockedPersonal}
                />
                {info.hasChildren && !info.textOnly && !frame.locked && (
                  <SelectionColors picks={[{ frameId: frame.id, selector }]} />
                )}
              </PropertyScrubContext.Provider>
            ) : standIn ? (
              <div aria-busy="true" inert>
                <DesignTab
                  key={`${standIn.frameId}:${standIn.selector}`}
                  frame={frame}
                  selector={standIn.selector}
                  info={standIn.info}
                  apply={() => {}}
                  editGeometry={() => {}}
                />
              </div>
            ) : (
              <Waiting hasText={hasText} />
            )}
            {!multiple && <LayerExportSection frame={frame} target={{ selector, name: name ?? 'element' }} />}
          </PanelBody>
        </PanelTabPanel>
        <PanelTabPanel value="html">
          <HtmlTab key={`${frame.id}:${selector}`} frame={frame} selector={selector} />
        </PanelTabPanel>
        <PanelTabPanel value="prototype">
          <PanelBody>
            <InteractionsPanel frame={frame} selector={selector} />
          </PanelBody>
        </PanelTabPanel>
      </PanelTabsRoot>
    </Panel>
  )
}

const LOADING_SECTIONS: { title: PlainMessageKey; rows: PlainMessageKey[] }[] = [
  { title: 'inspector.sectionPosition', rows: ['inspector.rowType', 'inspector.rowOrder'] },
  { title: 'inspector.sectionLayout', rows: ['inspector.rowMinWidth', 'inspector.rowDisplay', 'inspector.rowGap'] },
  { title: 'inspector.sectionAppearance', rows: ['inspector.rowOpacity', 'inspector.rowRadius'] },
  { title: 'inspector.sectionFill', rows: ['inspector.rowColor'] },
  { title: 'inspector.sectionStroke', rows: ['inspector.rowColor', 'inspector.rowWidth'] },
  {
    title: 'inspector.sectionText',
    rows: ['inspector.rowFont', 'inspector.rowSize', 'inspector.rowWeight', 'inspector.rowColor', 'inspector.rowAlign'],
  },
]

function Waiting({ hasText }: { hasText: boolean }) {
  const t = useT()
  return (
    <div aria-busy="true">
      <span role="status" className="sr-only">
        {t('inspector.readingElement')}
      </span>
      <div aria-hidden="true">
        {LOADING_SECTIONS.filter((section) => section.title !== 'inspector.sectionText' || hasText).map((section) => (
          <PropertySection key={section.title} title={t(section.title)}>
            {section.rows.map((label) => (
              <PropertyRow key={label} label={t(label)}>
                <StaticField>
                  <span className="h-1.5 w-1/2 rounded-tag bg-ink/10" />
                </StaticField>
              </PropertyRow>
            ))}
          </PropertySection>
        ))}
      </div>
    </div>
  )
}

/* ---- Design tab ---- */

const DISPLAYS: { value: string; label: string }[] = [
  { value: 'block', label: 'block' },
  { value: 'flex', label: 'flex' },
  { value: 'grid', label: 'grid' },
  { value: 'inline-block', label: 'inline-block' },
  { value: 'inline-flex', label: 'inline-flex' },
  { value: 'inline', label: 'inline' },
  { value: 'none', label: 'none' },
]
const POSITIONS = ['static', 'relative', 'absolute', 'fixed', 'sticky']
const WEIGHTS = ['100', '200', '300', '400', '500', '600', '700', '800', '900']
const LAYER_ALIGNS = [
  { axis: 'x', edge: 'start', label: 'inspector.alignLayerLeft', Icon: AlignStartVerticalIcon },
  { axis: 'x', edge: 'center', label: 'inspector.centerLayerHorizontally', Icon: AlignCenterVerticalIcon },
  { axis: 'x', edge: 'end', label: 'inspector.alignLayerRight', Icon: AlignEndVerticalIcon },
  { axis: 'y', edge: 'start', label: 'inspector.alignLayerTop', Icon: AlignStartHorizontalIcon },
  { axis: 'y', edge: 'center', label: 'inspector.centerLayerVertically', Icon: AlignCenterHorizontalIcon },
  { axis: 'y', edge: 'end', label: 'inspector.alignLayerBottom', Icon: AlignEndHorizontalIcon },
] as const
const ALIGNS: { value: string; label: PlainMessageKey; Icon: typeof AlignLeftIcon }[] = [
  { value: 'left', label: 'inspector.alignLeft', Icon: AlignLeftIcon },
  { value: 'center', label: 'inspector.alignCenter', Icon: AlignCenterIcon },
  { value: 'right', label: 'inspector.alignRight', Icon: AlignRightIcon },
  { value: 'justify', label: 'inspector.justify', Icon: AlignJustifyIcon },
]
const BORDER_SIDES: Record<string, PlainMessageKey> = {
  top: 'inspector.sideTop',
  right: 'inspector.sideRight',
  bottom: 'inspector.sideBottom',
  left: 'inspector.sideLeft',
}

function fontName(value: string) {
  return (
    value
      .match(/^(?:"([^"]+)"|'([^']+)'|([^,]+))/)
      ?.slice(1)
      .find(Boolean)
      ?.trim() ?? value
  )
}

/** Keep the current stack intact, and offer fonts already supplied by the
 *  frame alongside system faces that need no additional font download. The
 *  canvas's custom fonts lead, in a group of their own; picking one is all it
 *  takes, since the save adds its @font-face to the frame. */
function fontOptions(
  info: ElementInfo,
  custom: readonly string[],
  groups: { custom: string; frame: string; web: string; device: string },
  deviceLabel: (key: PlainMessageKey) => string,
) {
  const current = fontName(info.fontFamily).toLowerCase()
  const library = custom.map((family) => ({
    /* the computed stack, when it is this family, so the select shows it */
    value: family.toLowerCase() === current ? info.fontFamily : fontStack(family),
    label: family,
    group: groups.custom,
  }))
  const frame = [info.fontFamily, ...info.fontFamilies].map((value) => ({
    value,
    label: fontName(value),
    group: groups.frame,
  }))
  const web = WEB_FONTS.map((font) => ({
    value: font.family.toLowerCase() === current ? info.fontFamily : webFontStack(font),
    label: font.family,
    group: groups.web,
  }))
  const device = DEVICE_FONTS.map((o) => ({ value: o.value, label: deviceLabel(o.label), group: groups.device }))
  const seen = new Set<string>()
  return [...library, ...frame, ...web, ...device].filter(({ value }) => {
    const family = fontName(value).toLowerCase()
    if (seen.has(family)) return false
    seen.add(family)
    return true
  })
}
const SIZE_MODES: { value: SizeMode; label: PlainMessageKey }[] = [
  { value: 'auto', label: 'inspector.sizeAuto' },
  { value: 'fixed', label: 'inspector.sizeFixed' },
  { value: 'fill', label: 'inspector.sizeFill' },
  { value: 'hug', label: 'inspector.sizeHug' },
]

function displayValue(info: ElementInfo): string {
  return DISPLAYS.some((d) => d.value === info.display) ? info.display : 'block'
}

function parentLayout(info: ElementInfo): string {
  const p = info.parent
  if (!p) return ''
  if (p.display === 'grid' || p.display === 'inline-grid') return 'grid'
  if (p.display === 'flex' || p.display === 'inline-flex') return `flex ${p.flexDirection.replace('-reverse', '')}`
  return p.display
}

/** The token a property is bound to inline, if any. */
/** The properties the Fill and Stroke sections write: SVG paint on a vector,
 *  the box's background and border elsewhere. */
function paintProperties(info: Pick<ElementInfo, 'vector' | 'textOnly'>) {
  if (info.vector) return { fill: 'fill', stroke: 'stroke' }
  if (info.textOnly) return { fill: 'color', stroke: '-webkit-text-stroke-color' }
  return { fill: 'background-color', stroke: 'border-color' }
}

function boundToken(
  info: Pick<ElementInfo, 'inline'>,
  property: string,
  tokens: readonly DesignToken[],
): DesignToken | undefined {
  const name = aliasOf(info.inline[property] ?? '')
  return name ? tokens.find((token) => token.name === name) : undefined
}

/** What a field shows while bound: the token's name, and its colour for a swatch. */
function fieldToken(
  token: DesignToken | undefined,
  tokens: readonly DesignToken[],
  theme: string | undefined,
  detach: () => void,
): FieldToken | undefined {
  if (!token) return undefined
  return {
    name: tokenLabel(token.name),
    ...(token.type === 'color'
      ? { swatch: resolveToken(tokens, token.name, theme) ?? effectiveValue(token, theme) }
      : {}),
    onDetach: detach,
  }
}

/** The trailing menu of a field: a popover listing the canvas's tokens of
 *  the field's types; its + opens a card beside it that makes a new token
 *  from the field's current value and binds the field to it. */
function TokenMenu({
  canvasId,
  types,
  tokens,
  theme,
  literal,
  onPick,
  placement = 'inline',
}: {
  canvasId: string
  types: readonly TokenType[]
  tokens: readonly DesignToken[]
  /** the frame's theme: values and swatches are shown as that theme resolves them */
  theme?: string
  /** the field's current value, what a new token is made from; null when there is none */
  literal: string | null
  onPick: (name: string) => void
  /** `inline` sits inside a field and shows on hover; `beside` is a field-height box next to a select */
  placement?: 'inline' | 'beside'
}) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const type = types[0]!
  const options = sortTokens(tokens.filter((token) => types.includes(token.type)))
  const typed = normalizeTokenName(name)
  const canCreate = isTokenName(typed) && value.trim() !== '' && !busy

  function startCreating() {
    setValue(literal ?? '')
    setName(tokenLabel(nextTokenName(tokens, type)))
    setError(null)
    setCreating(true)
  }

  function close() {
    setOpen(false)
    setCreating(false)
  }

  async function create() {
    if (!canCreate) return
    setBusy(true)
    setError(null)
    try {
      const { results, tokens: next } = await api.createTokens(canvasId, [{ name: typed, type, value: value.trim() }])
      const [result] = results
      if (result?.result === 'error') throw new Error(result.message)
      /* the room will send the same list; applying it now shows the chip at once */
      const state = useStore.getState()
      if (state.canvas?.id === canvasId) state.setTokensLocal(next, state.canvas.tokenThemes ?? [])
      onPick(typed)
      close()
    } catch (e) {
      setError(e instanceof Error ? e.message.replace(/^\d+\s*/, '') : t('inspector.tokenCreateFailed'))
    } finally {
      setBusy(false)
    }
  }

  const swatch = type === 'color' && /^(#|rgb|hsl|oklch|oklab|color\()/i.test(value.trim())
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setCreating(false)
      }}
    >
      <PopoverTrigger asChild>
        <Pressable
          layout="inline"
          focus="ring"
          aria-label={t('inspector.tokenPick')}
          title={t('inspector.tokenPick')}
          className={
            placement === 'beside'
              ? 'grid size-[26px] flex-none place-items-center rounded-row bg-sub text-ink-faint hover:bg-paper-deep hover:text-ink data-[state=open]:bg-paper-deep data-[state=open]:text-ink'
              : 'grid size-5 flex-none place-items-center rounded-tag text-ink-faint opacity-0 transition-opacity hover:bg-paper-deep hover:text-ink focus-visible:opacity-100 group-hover:opacity-100 data-[state=open]:bg-paper-deep data-[state=open]:text-ink data-[state=open]:opacity-100'
          }
        >
          <BracesIcon size={placement === 'beside' ? 12 : 11} />
        </Pressable>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[220px] p-1.5">
        <div className="flex h-6 items-center justify-between pr-0.5 pl-2">
          <span className="text-caption text-ink-faint">{t('inspector.tokenHeading')}</span>
          {literal !== null && (
            <Popover open={creating} onOpenChange={(next) => (next ? startCreating() : setCreating(false))}>
              <PopoverTrigger asChild>
                <Pressable
                  layout="inline"
                  focus="ring"
                  aria-label={t('inspector.tokenCreate')}
                  title={t('inspector.tokenCreate')}
                  className="grid size-5 place-items-center rounded-tag text-ink-faint hover:bg-paper-deep hover:text-ink data-[state=open]:bg-paper-deep data-[state=open]:text-ink"
                >
                  <PlusIcon size={12} />
                </Pressable>
              </PopoverTrigger>
              {/* beside the list, Figma's "create variable" sheet; a nested
                  popover so it stays inside the viewport like the list does */}
              <PopoverContent side="left" align="start" sideOffset={14} className="w-[220px] p-2.5">
                <form
                  className="flex flex-col gap-2"
                  onSubmit={(e) => {
                    e.preventDefault()
                    void create()
                  }}
                >
                  <span className="px-0.5 text-caption text-ink-faint">
                    {t('inspector.tokenNewTitle', { type: t(TOKEN_TYPE_LABEL[type]).toLowerCase() })}
                  </span>
                  <label className="flex h-7 items-center gap-1.5 rounded-row bg-sub px-2 focus-within:bg-surface focus-within:shadow-elevation-1-focus">
                    <span className="w-10 flex-none text-micro text-ink-faint">{t('inspector.tokenName')}</span>
                    <Input
                      variant="bare"
                      inputSize="auto"
                      aria-label={t('inspector.tokenNewName')}
                      autoFocus
                      className="font-mono text-caption md:text-caption"
                      value={name}
                      disabled={busy}
                      onChange={(e) => setName(e.target.value)}
                    />
                  </label>
                  <label className="flex h-7 items-center gap-1.5 rounded-row bg-sub px-2 focus-within:bg-surface focus-within:shadow-elevation-1-focus">
                    <span className="w-10 flex-none text-micro text-ink-faint">{t('inspector.tokenValue')}</span>
                    {swatch && (
                      <span className="size-3 flex-none rounded-tag border border-line" style={{ background: value }} />
                    )}
                    <Input
                      variant="bare"
                      inputSize="auto"
                      aria-label={t('inspector.tokenValue')}
                      className="font-mono text-caption md:text-caption"
                      value={value}
                      disabled={busy}
                      onChange={(e) => setValue(e.target.value)}
                    />
                  </label>
                  {error && <p className="px-0.5 text-micro text-accent-ink">{error}</p>}
                  <Pressable
                    type="submit"
                    focus="ring"
                    disabled={!canCreate}
                    className="h-7 rounded-row bg-ink text-center text-caption font-medium text-paper disabled:opacity-30"
                  >
                    {busy ? t('inspector.tokenCreating') : t('inspector.tokenCreateButton')}
                  </Pressable>
                </form>
              </PopoverContent>
            </Popover>
          )}
        </div>
        {options.length === 0 ? (
          <p className="px-2 py-1.5 text-caption text-ink-faint">
            {literal === null ? t('inspector.tokenNone') : t('inspector.tokenNoneCreate')}
          </p>
        ) : (
          <div
            role="listbox"
            aria-label={t('inspector.tokenPick')}
            className="flex max-h-[220px] flex-col overflow-y-auto"
          >
            {options.map((token) => (
              <Pressable
                key={token.name}
                role="option"
                aria-selected={false}
                className="flex h-7 items-center gap-2 rounded-row px-2 hover:bg-sub"
                onClick={() => {
                  onPick(token.name)
                  close()
                }}
              >
                <TokenSwatch token={token} tokens={tokens} size={12} theme={theme} />
                <span className="min-w-0 flex-1 truncate font-mono text-caption text-ink">
                  {tokenLabel(token.name)}
                </span>
                <span className="max-w-[40%] flex-none truncate font-mono text-micro text-ink-faint">
                  {effectiveValue(token, theme)}
                </span>
              </Pressable>
            ))}
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}

/** What the Fill and Stroke sections read: the layer's paint and the inline
 *  values its token bindings sit on. */
type PaintInfo = Pick<
  ElementInfo,
  'backgroundColor' | 'backgroundImage' | 'inline' | 'vector' | 'textOnly' | 'color' | 'textMixed' | 'properties'
>

/** A field bound to a token shows its name (`chip`); the menu beside it
 *  binds one (`menu`). A vector's paint lives on its shapes, so its token
 *  bindings do too. Swatches and values read as the frame's theme resolves them. */
function useTokenFields<T extends PaintInfo>(
  frame: Frame,
  selection: T[],
  apply: (patch: (info: T) => StylePatch) => void,
) {
  const tokens = useStore((state) => state.canvas?.tokens ?? NO_TOKENS)
  const bound = (property: string) =>
    commonValue(selection, (info) =>
      boundToken(info.vector ? { inline: { ...info.inline, ...info.vector.inline } } : info, property, tokens),
    ) ?? undefined
  const theme = frameTheme(frame.html) ?? undefined
  const chip = (property: string, literal: (info: T) => string | null) =>
    fieldToken(bound(property), tokens, theme, () => apply((el) => ({ [property]: literal(el) })))
  const menu = (
    property: string,
    types: readonly TokenType[],
    literal: (info: T) => string | null,
    placement: 'inline' | 'beside' = 'inline',
    /** written with the binding: the side effects the literal control has */
    extra: StylePatch = {},
  ) => (
    <TokenMenu
      canvasId={frame.canvasId}
      types={types}
      tokens={tokens}
      theme={theme}
      literal={commonValue(selection, literal)}
      placement={placement}
      onPick={(name) => apply(() => ({ [property]: `var(${name})`, ...extra }))}
    />
  )
  return { tokens, bound, chip, menu }
}

/* a colour and its number (fill opacity, stroke width): the number's column
   fits "100 %" and a two-digit "12 px" whole, the same in every such row */
const COLOR_ROW = 'grid grid-cols-[minmax(0,1fr)_72px] gap-1.5'

export function StrokeSection({
  frame,
  selection,
  apply,
}: {
  frame: Frame
  selection: ElementInfo[]
  apply: (styles: LayerStyles) => void
}) {
  const t = useT()
  const info = selection[0]!
  const vector = !!info.vector
  const text = info.textOnly
  const property = paintProperties(info).stroke
  const common = <V,>(read: (el: ElementInfo) => V) => commonValue(selection, read)
  const colorOf = (el: ElementInfo) => el.vector?.stroke ?? (text ? (el.properties[property] ?? '') : el.borderColor)
  const color = selection.some((el) => el.vector?.mixed.stroke)
    ? null
    : common((el) => rgbToHex(colorOf(el), true) ?? '')
  const vectorWidth = selection.some((el) => el.vector?.mixed.strokeWidth)
    ? null
    : common((el) => el.vector?.strokeWidth ?? null)
  const width = vector
    ? vectorWidth
    : common((el) =>
        text ? parseFloat(el.properties['-webkit-text-stroke-width'] || '0') : borderSummary(el.borderWidths).width,
      )
  const active = selection.some((el) =>
    vector
      ? el.vector?.stroke !== 'none' || el.vector.mixed.stroke
      : text
        ? parseFloat(el.properties['-webkit-text-stroke-width'] || '0') > 0
        : el.borderStyle !== 'none',
  )
  const { chip, menu } = useTokenFields(frame, selection, apply)
  const widthProp = vector ? 'stroke-width' : text ? '-webkit-text-stroke-width' : 'border-width'
  const type = vector || text ? 'inspector.sectionStroke' : 'inspector.sectionBorder'
  const alpha = selection.some((el) => el.vector?.mixed.strokeOpacity)
    ? null
    : common((el) => Math.round(colorAlpha(colorOf(el)) * (el.vector?.strokeOpacity ?? 1) * 1000) / 10)
  const literal = (el: ElementInfo) => (colorAlpha(colorOf(el)) < 1 ? colorOf(el) : rgbToHex(colorOf(el)))
  function writeWidth(value: string | null) {
    apply((el) => ({
      [widthProp]: value,
      ...(!vector && !text && el.borderStyle === 'none' && value && { 'border-style': 'solid' }),
    }))
  }
  function toggle() {
    if (vector) apply(active ? { stroke: 'none' } : { stroke: '#000000', 'stroke-width': '1px', 'stroke-opacity': '1' })
    else if (text) apply(active ? { [widthProp]: '0px' } : { [widthProp]: '1px' })
    else apply(active ? { 'border-style': 'none' } : { border: '1px solid #000000' })
  }
  return (
    <PropertySection
      title={t(type)}
      action={
        <PropertyAction
          label={t(
            vector || text
              ? active
                ? 'inspector.strokeRemove'
                : 'inspector.strokeAdd'
              : active
                ? 'inspector.removeBorder'
                : 'inspector.addBorder',
          )}
          Icon={active ? MinusIcon : PlusIcon}
          onClick={toggle}
        />
      }
    >
      {active && (
        <>
          <div className={COLOR_ROW}>
            <ColorField
              label={t('inspector.borderColor')}
              commitPickerOnChange
              value={color || null}
              mixed={color === null}
              placeholder={color === null ? t('inspector.mixed') : undefined}
              token={chip(property, literal)}
              trailing={menu(property, ['color'], literal, 'inline', vector ? { 'stroke-opacity': '1' } : {})}
              onCommit={(value) =>
                apply((el) => ({
                  [property]: value ? colorWithAlpha(value, colorAlpha(colorOf(el))) : vector ? 'none' : null,
                  ...(!vector && !text && value && el.borderStyle === 'none' && { 'border-style': 'solid' }),
                }))
              }
            />
            <NumberField
              label={t(text ? 'inspector.textOutlineWidth' : 'inspector.borderWidth')}
              prefix={<StrokeWidthIcon size="rail" />}
              value={width}
              unit="px"
              placeholder={t('inspector.mixed')}
              onCommit={(value) => writeWidth(`${value}px`)}
              onTextCommit={(draft) => {
                const value = cssInput(widthProp, draft)
                if (value === undefined) return false
                writeWidth(value)
                return true
              }}
            />
          </div>
          {vector ? (
            <div className="mt-1.5 flex items-center gap-1.5">
              <NumberField
                label={t('inspector.strokeOpacity')}
                value={alpha}
                unit="%"
                max={100}
                placeholder={t('inspector.mixed')}
                onCommit={(value) =>
                  apply((el) => ({
                    ...(el.vector?.stroke &&
                      CSS.supports('color', el.vector.stroke) && {
                        stroke: rgbToHex(el.vector.stroke, true) ?? colorWithAlpha(el.vector.stroke, 1),
                      }),
                    'stroke-opacity': String(value / 100),
                  }))
                }
              />
              <SelectField
                label={t('inspector.strokeOrder')}
                value={
                  selection.some((el) => el.vector?.mixed.paintOrder)
                    ? null
                    : common((el) => (el.vector?.paintOrder.startsWith('stroke') ? 'stroke' : 'normal'))
                }
                placeholder={t('inspector.mixed')}
                options={[
                  { value: 'normal', label: t('inspector.strokeAbove') },
                  { value: 'stroke', label: t('inspector.strokeBelow') },
                ]}
                onChange={(value) => apply({ 'paint-order': value })}
              />
              <Popover>
                <PopoverTrigger asChild>
                  <Button
                    variant="bare"
                    size="icon-sm"
                    className="size-6 text-ink-faint"
                    aria-label={t('inspector.strokeSettings')}
                  >
                    <SlidersIcon size="rail" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent side="left" align="start" className="p-2">
                  {(
                    [
                      ['stroke-linecap', 'lineCap', 'inspector.strokeLineCap', ['butt', 'round', 'square']],
                      [
                        'stroke-linejoin',
                        'lineJoin',
                        'inspector.strokeLineJoin',
                        ['miter', 'round', 'bevel', 'arcs', 'miter-clip'],
                      ],
                    ] as const
                  ).map(([css, key, label, options]) => (
                    <PropertyRow key={css} label={t(label)}>
                      <SelectField
                        label={t(label)}
                        value={
                          selection.some((el) => el.vector?.mixed[key])
                            ? null
                            : common((el) => el.vector?.[key] ?? options[0])
                        }
                        options={options
                          .filter((value) => CSS.supports(css, value))
                          .map((value) => ({ value: value as string, label: value }))}
                        placeholder={t('inspector.mixed')}
                        onChange={(value) => apply({ [css]: value })}
                      />
                    </PropertyRow>
                  ))}
                  <PropertyRow label={t('inspector.strokeDash')}>
                    <LengthField
                      label={t('inspector.strokeDash')}
                      value={
                        selection.some((el) => el.vector?.mixed.dashArray)
                          ? null
                          : common((el) => el.vector?.dashArray ?? '')
                      }
                      placeholder={t('inspector.mixed')}
                      onCommit={(draft) => {
                        const value = cssInput('stroke-dasharray', draft)
                        if (value === undefined) return false
                        apply({ 'stroke-dasharray': value })
                        return true
                      }}
                    />
                  </PropertyRow>
                </PopoverContent>
              </Popover>
            </div>
          ) : (
            !text && (
              <>
                <PropertyRow label={t('inspector.borderStyle')}>
                  <SelectField
                    label={t('inspector.borderStyle')}
                    value={common((el) => el.borderStyle)}
                    options={[...new Set([...LINE_STYLES, ...selection.map((el) => el.borderStyle)])].map((value) => ({
                      value,
                      label: value,
                    }))}
                    placeholder={t('inspector.mixed')}
                    onChange={(style) =>
                      apply((el) => {
                        const props = Object.keys(BORDER_SIDES).filter(
                          (side) => el.properties[`border-${side}-style`] !== 'none',
                        )
                        return props.length
                          ? Object.fromEntries(props.map((side) => [`border-${side}-style`, style]))
                          : { 'border-style': style }
                      })
                    }
                  />
                </PropertyRow>
                <div role="group" aria-label={t('inspector.borderSides')} className="mt-1.5 flex justify-between gap-1">
                  {Object.entries(BORDER_SIDES).map(([side, label], i) => {
                    const key = `border-${side}-style`
                    const drawn = common((el) => el.properties[key] !== 'none' && (el.borderWidths[i] ?? 0) > 0)
                    return (
                      <Button
                        key={side}
                        variant="bare"
                        size="sm"
                        className="h-6 min-w-0 flex-1 rounded-row px-1 text-caption capitalize aria-pressed:bg-paper-deep"
                        aria-pressed={drawn ?? 'mixed'}
                        onClick={() =>
                          apply((el) =>
                            drawn
                              ? { [key]: 'none' }
                              : {
                                  [key]: el.borderStyle === 'none' ? 'solid' : el.borderStyle,
                                  [`border-${side}-width`]: `${Math.max(1, borderSummary(el.borderWidths).width)}px`,
                                  [`border-${side}-color`]: el.borderColor,
                                },
                          )
                        }
                      >
                        {t(label)}
                      </Button>
                    )
                  })}
                </div>
              </>
            )
          )}
        </>
      )}
    </PropertySection>
  )
}

function fillPatch(info: PaintInfo, color: string | null, alpha: number, preserveFractionalAlpha = false): StylePatch {
  if (info.textOnly) return { color: color ? colorWithAlpha(color, alpha) : null }
  if (!info.vector) {
    return { 'background-color': color ? colorWithAlpha(color, alpha, preserveFractionalAlpha) : 'transparent' }
  }
  if (!color) return { fill: 'none' }
  return {
    fill: rgbToHex(color) ?? (CSS.supports('color', color) ? colorWithAlpha(color, 1) : color),
    'fill-opacity': String(Math.min(1, Math.max(0, alpha))),
  }
}

/** The Fill section: the paint's colour and opacity, token-bindable, and an
 *  image fill when the layer has one. The frame Inspector shows the same
 *  section for the frame's own fill. */
export function FillSection({
  frame,
  selector,
  info,
  bodyClassName,
  apply,
  selection: picked,
  applyEach,
  showAddLabel = false,
  inlineColor = false,
  alignRows = false,
  onInspect,
}: {
  frame: Frame
  selector: string
  info: PaintInfo & { image?: ElementInfo['image'] }
  bodyClassName?: string
  selection?: PaintInfo[]
  applyEach?: (patch: (info: PaintInfo) => StylePatch) => void
  apply: (styles: StylePatch) => void
  showAddLabel?: boolean
  inlineColor?: boolean
  alignRows?: boolean
  onInspect?: (next: ElementInfo) => void
}) {
  const selection = picked ?? [info]
  const t = useT()
  const fillProperty = commonValue(selection, (el) => paintProperties(el).fill)
  function fillOf(item: PaintInfo) {
    const fillColor = item.vector ? item.vector.fill : item.textOnly ? item.color : item.backgroundColor
    const p3 = inlineColor ? parseDisplayP3(fillColor) : null
    const fill = p3 ? formatColor({ ...p3, alpha: 1 }, 'display-p3') : rgbToHex(fillColor, true)
    const fillAlpha =
      item.vector && fillColor === 'none' ? 0 : (p3?.alpha ?? colorAlpha(fillColor)) * (item.vector?.fillOpacity ?? 1)
    return { fill, fillColor, fillAlpha }
  }
  const hasVectorFill = selection.some((el) => el.vector?.fill !== 'none' || el.vector?.mixed.fill)
  const shown = selection.some((el) => el.vector?.mixed.fill || (el.textOnly && el.textMixed?.color))
    ? null
    : commonValue(selection, (item) => {
        const { fill, fillAlpha } = fillOf(item)
        return fillAlpha === 0 && fill === '#000000' ? '' : (fill ?? '')
      })
  const p3 = shown ? parseDisplayP3(shown) : null
  const alpha = selection.some((el) => el.vector?.mixed.fillOpacity || (el.textOnly && el.textMixed?.color))
    ? null
    : commonValue(selection, (item) => Math.round(fillOf(item).fillAlpha * 1000) / 10)
  const editPaint = (patch: (item: PaintInfo) => StylePatch) => {
    if (applyEach) applyEach(patch)
    else apply(patch(info))
  }
  /* the fill as the document has it: a translucent one keeps its alpha */
  const fillLiteral = (el: PaintInfo) => {
    const { fill, fillAlpha, fillColor } = fillOf(el)
    return fill && fillAlpha < 1 ? fillColor : fill
  }
  const { chip, menu } = useTokenFields(frame, selection, editPaint)
  const hasColor = selection.some((el) => fillOf(el).fillAlpha > 0)
  const boxFill = fillProperty === 'background-color'
  const addFill = () => editPaint((item) => fillPatch(item, '#000000', 1))
  const showAddRow = boxFill && showAddLabel
  const action = boxFill ? (
    <AddBackgroundFill
      hasColor={hasColor}
      addBase={addFill}
      addLayer={(value) => editPaint((item) => addBackgroundLayer(item, value))}
      showLabel={showAddRow}
    />
  ) : info.vector ? (
    <PaintToggle active={hasVectorFill} onClick={addFill} />
  ) : undefined
  const fillLabel = t('inspector.fillColor')
  const token = fillProperty ? chip(fillProperty, fillLiteral) : undefined
  const tokenMenu = fillProperty
    ? menu(
        fillProperty,
        ['color'],
        fillLiteral,
        inlineColor ? 'beside' : 'inline',
        /* a token carries its own alpha: a vector's earlier fill-opacity goes */
        info.vector ? { 'fill-opacity': '1' } : {},
      )
    : undefined

  function commitColor(color: string | null, opacity?: number) {
    const explicitAlpha = opacity ?? (color?.includes('/') ? parseDisplayP3(color)?.alpha : undefined)
    editPaint((item) => {
      const { fill, fillAlpha } = fillOf(item)
      return fillPatch(
        item,
        color,
        explicitAlpha ?? (fillAlpha === 0 && (!fill || fill === '#000000') ? 1 : fillAlpha),
        inlineColor,
      )
    })
  }

  function parseFillText(text: string) {
    const css = text.startsWith('p3 ') ? `color(display-p3 ${text.slice(3)})` : text
    return parseDisplayP3(css) && CSS.supports('color', css) ? css : null
  }

  async function readPickerPaint() {
    await pendingHistoryStep()
    const store = useStore.getState()
    const current = store.canvas?.frames.find((item) => item.id === frame.id)
    if (!current || !(await frameShows(frame.id, current.html))) return null
    const next = await inspectElement(frame.id, selector)
    const live = useStore.getState().canvas?.frames.find((item) => item.id === frame.id)
    if (!next || live?.html !== current.html) return null
    onInspect?.(next)
    const { fill, fillAlpha } = fillOf(next)
    if (fillAlpha === 0 && fill === '#000000') return { value: '', alpha: 1 }
    return { value: fill ?? '', alpha: fillAlpha }
  }

  const colorFields = (
    <>
      <ColorField
        label={fillLabel}
        selectOnFocus={inlineColor}
        commitPickerOnChange
        value={p3 ? `P3 ${p3.coords.join(' ')}` : shown || null}
        mixed={shown === null}
        placeholder={shown === null ? t('inspector.mixed') : undefined}
        className={inlineColor ? 'col-span-2 col-start-1 row-start-1 gap-1 pr-[52px] pl-[3px]' : undefined}
        token={token}
        trailing={inlineColor ? undefined : tokenMenu}
        swatch={
          inlineColor && !token ? (
            <FillColorPicker
              label={fillLabel}
              value={shown ?? ''}
              alpha={shown ? fillOf(info).fillAlpha : 1}
              readPaint={readPickerPaint}
              onCommit={commitColor}
            />
          ) : undefined
        }
        parseText={inlineColor ? parseFillText : undefined}
        onCommit={commitColor}
      />
      <NumberField
        label={t('inspector.fillOpacity')}
        prefix={inlineColor ? undefined : <DropletIcon size="rail" />}
        className={inlineColor ? 'fill-opacity-inline z-10 col-start-2 row-start-1' : undefined}
        max={100}
        slider={[0, 100]}
        value={alpha}
        placeholder={t('inspector.mixed')}
        unit="%"
        onCommit={(v) =>
          editPaint((item) => {
            const { fill, fillColor } = fillOf(item)
            return item.vector && !fill
              ? { 'fill-opacity': String(v / 100) }
              : fillPatch(item, fill ?? fillColor, v / 100, inlineColor)
          })
        }
      />
    </>
  )
  return (
    <PropertySection
      title={t('inspector.sectionFill')}
      alignRows={alignRows}
      action={showAddRow ? undefined : action}
      bodyClassName={bodyClassName}
    >
      {showAddRow && (
        <div className={cn('flex h-8 items-center', !alignRows && (inlineColor ? 'mb-[9px]' : 'mb-2'))}>{action}</div>
      )}
      {!picked && boxFill && info.image && (
        <ImageFill key={`${frame.id}:${selector}`} frame={frame} selector={selector} image={info.image} apply={apply} />
      )}
      {!picked && boxFill && (
        <BackgroundLayers
          frameId={frame.id}
          selector={selector}
          info={info}
          apply={apply}
          hasImageEditor={info.image?.kind === 'background'}
        />
      )}
      {info.vector && !picked && info.vector.fill.startsWith('url(') && (
        <StaticField>
          <span className="truncate" title={info.vector.fill}>
            {t('inspector.vectorPaintSource')}
          </span>
        </StaticField>
      )}
      {(!info.vector || hasVectorFill) && (
        <div
          className={cn(
            inlineColor ? 'flex items-center gap-1 [&>button]:size-6' : COLOR_ROW,
            boxFill && info.backgroundImage !== 'none' && 'mt-1.5',
          )}
        >
          {inlineColor ? (
            <>
              <div className="isolate grid w-full max-w-[208px] min-w-0 grid-cols-[minmax(0,1fr)_48px]">
                {colorFields}
              </div>
              {tokenMenu}
            </>
          ) : (
            colorFields
          )}
        </div>
      )}
    </PropertySection>
  )
}

function PickedDesign({ frame, picks }: { frame: Frame; picks: string[] }) {
  const [layers, setLayers] = useState<InspectedLayer[] | null>(null)
  const t = useT()
  const request = useRef(0)
  const scrubbing = useRef(false)
  const targets = useMemo(() => picks.map((selector) => ({ selector })), [picks])
  const send = useCallback(
    (edits: PickedLayerEdit[], phase: PanelEditPhase) => {
      const id = ++request.current
      void editPickedLayers(frame.id, edits, phase)
        .then((next) => {
          if (id === request.current && next) setLayers(next)
        })
        .catch(console.error)
    },
    [frame.id],
  )
  useEffect(() => {
    send(targets, 'read')
    let timer: number | undefined
    const off = onFrameChange(frame.id, () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => send(targets, 'read'), INSPECT_DELAY_MS)
    })
    return () => {
      off()
      window.clearTimeout(timer)
    }
  }, [frame.id, frame.html, targets, send])

  if (!layers) return <Waiting hasText={false} />
  const primary = layers.at(-1)
  if (!primary) return <StaticField>{t('inspector.noEditableLayers')}</StaticField>
  const editable = layers.map(({ selector }) => ({ selector }))
  const phase = () => (scrubbing.current ? 'preview' : 'apply')
  return (
    <PropertyScrubContext.Provider
      value={{
        onStart: () => {
          scrubbing.current = true
          send(editable, 'begin')
        },
        onEnd: (cancel) => {
          scrubbing.current = false
          send(editable, cancel ? 'cancel' : 'commit')
        },
      }}
    >
      {layers.length < picks.length && (
        <p className="px-3 py-1.5 text-caption text-ink-faint">
          {t('inspector.editableLayerCount', { editable: layers.length, total: picks.length })}
        </p>
      )}
      <DesignTab
        frame={frame}
        selector={primary.selector}
        info={primary.info}
        selection={layers.map(({ info }) => info)}
        apply={(styles) =>
          send(
            layers.map(({ selector, info }) => ({
              selector,
              styles: typeof styles === 'function' ? styles(info) : styles,
            })),
            phase(),
          )
        }
        editGeometry={(geometry) =>
          send(
            editable.map(({ selector }) => ({ selector, geometry })),
            phase(),
          )
        }
      />
      <SelectionColors picks={picks.map((selector) => ({ frameId: frame.id, selector }))} />
    </PropertyScrubContext.Provider>
  )
}

function CanvasPickedDesign({ picks }: { picks: CanvasPick[] }) {
  const t = useT()
  const [layers, setLayers] = useState<(CanvasPick & { info: ElementInfo })[] | null>(null)
  const request = useRef(0)
  const preview = useRef<Map<string, { frame: Frame; patch: FramePatch }> | null>(null)
  const send = useCallback(
    async (
      targets: (CanvasPick & { styles?: StylePatch; geometry?: GeometryEdit })[],
      phase: PanelEditPhase,
      batch?: string,
    ) => {
      const ticket = phase === 'begin' || phase === 'preview' ? null : ++request.current
      const replies = await Promise.all(
        targets.map(async ({ frame, selector, styles, geometry }) => {
          if (frame.locked) return null
          const result = await editPickedLayers(frame.id, [{ selector, styles, geometry }], phase, batch)
          const info = result?.[0]?.info
          return info ? { frame, selector, info } : null
        }),
      )
      if (ticket !== null && ticket === request.current) setLayers(replies.filter((result) => result !== null))
    },
    [],
  )

  useEffect(() => {
    let timer: number | undefined
    const read = () => void send(picks, 'read').catch(console.error)
    read()
    const refresh = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(read, INSPECT_DELAY_MS)
    }
    const listeners = picks.map(({ frame }) => onFrameChange(frame.id, refresh))
    return () => {
      request.current += 1
      window.clearTimeout(timer)
      listeners.forEach((off) => off())
    }
  }, [picks, send])

  if (!layers) return <Waiting hasText={false} />
  const primary = layers.at(-1)
  if (!primary) return <StaticField>{t('inspector.noEditableLayers')}</StaticField>
  const frames = layers.map((layer) => picks.find(({ frame }) => frame.id === layer.frame.id)?.frame ?? layer.frame)

  function write(targets: Parameters<typeof send>[0]) {
    if (preview.current) void send(targets, 'preview').catch(console.error)
    else void recordCanvasStyleBatch((batch) => send(targets, 'apply', batch)).catch(console.error)
  }
  function editBoxes(change: BoxChange) {
    const store = useStore.getState()
    const changes = layers!.flatMap(({ frame, info }) => {
      const current = store.canvas?.frames.find(({ id }) => id === frame.id)
      return current && !current.locked ? [{ frame: current, patch: change(info) }] : []
    })
    if (!preview.current) {
      patchFrames(changes)
      return
    }
    for (const change of changes) {
      const prev = preview.current.get(change.frame.id)
      if (prev) Object.assign(prev.patch, change.patch)
      else preview.current.set(change.frame.id, change)
      store.patchFrameLocal(change.frame.id, change.patch)
    }
  }
  function end(cancel: boolean) {
    const changes = [...(preview.current?.values() ?? [])]
    preview.current = null
    const store = useStore.getState()
    const live = changes.filter(({ frame }) => store.canvas?.frames.some((item) => item.id === frame.id))
    if (cancel) {
      for (const { frame, patch } of live) {
        const before = Object.fromEntries(Object.keys(patch).map((key) => [key, frame[key as keyof FramePatch]]))
        store.patchFrameLocal(frame.id, before)
      }
      void send(layers!, 'cancel').catch(console.error)
    } else {
      patchFrames(live)
      void recordCanvasStyleBatch((batch) => send(layers!, 'commit', batch)).catch(console.error)
    }
  }

  return (
    <PropertyScrubContext.Provider
      value={{
        onStart: () => {
          preview.current = new Map()
          void send(layers, 'begin').catch(console.error)
        },
        onEnd: end,
      }}
    >
      {layers.length < picks.length && (
        <p className="px-3 py-1.5 text-caption text-ink-faint">
          {t('inspector.editableLayerCount', { editable: layers.length, total: picks.length })}
        </p>
      )}
      <DesignTab
        frame={primary.frame}
        selector={primary.selector}
        info={primary.info}
        selection={layers.map(({ info }) => info)}
        canvasBoxes={frames}
        editCanvasBox={editBoxes}
        apply={(styles) =>
          write(
            layers.map((layer) => ({
              ...layer,
              styles: typeof styles === 'function' ? styles(layer.info) : styles,
            })),
          )
        }
        editGeometry={(geometry) => {
          if (geometry.kind === 'position') editBoxes(() => ({ [geometry.axis]: Math.round(geometry.value) }))
          else if (geometry.kind === 'rotate') editBoxes(() => ({ rotation: normalizeRotation(geometry.value) ?? 0 }))
          else write(layers.map((layer) => ({ ...layer, geometry })))
        }}
      />
      <SelectionColors picks={picks.map(({ frame, selector }) => ({ frameId: frame.id, selector }))} />
    </PropertyScrubContext.Provider>
  )
}

function sizing(info: ElementInfo) {
  const ratio = aspectRatio(info.aspectRatio, info.naturalAspectRatio)
  const flexAxis = flexSizeAxis(info)
  const positioned = info.position === 'absolute' || info.position === 'fixed'
  const sides = (axis: 'width' | 'height') =>
    axis === 'width' ? (['left', 'right'] as const) : (['top', 'bottom'] as const)
  function modeFor(axis: 'width' | 'height') {
    const [start, end] = sides(axis)
    if (
      positioned &&
      info[`${axis}Value`] === 'auto' &&
      [start, end].every((side) => info.properties[side] && info.properties[side] !== 'auto')
    )
      return 'fill'
    return flexAxis === axis && (info.flexGrow ?? 0) > 0 ? 'fill' : sizeMode(info[`${axis}Value`])
  }
  function fixedSize(axis: 'width' | 'height', value: number): StylePatch {
    return {
      [axis]: `${Math.round(Math.max(0, value) * 100) / 100}px`,
      ...(axis === flexAxis ? { 'flex-grow': '0', 'flex-shrink': '0', 'flex-basis': 'auto' } : {}),
    }
  }
  function automaticSize(axis: 'width' | 'height'): StylePatch {
    return {
      [axis]: 'auto',
      ...(axis === flexAxis ? { 'flex-grow': '0', 'flex-shrink': '0', 'flex-basis': 'auto' } : {}),
    }
  }
  function setLength(axis: 'width' | 'height', value: string | null): StylePatch {
    const other = axis === 'width' ? 'height' : 'width'
    const paired = ratio === null ? {} : automaticSize(other)
    return { ...paired, ...automaticSize(axis), [axis]: value }
  }
  function setSize(axis: 'width' | 'height', mode: SizeMode, value = info[axis] ?? 0): StylePatch {
    const other = axis === 'width' ? 'height' : 'width'
    const paired = ratio === null ? {} : automaticSize(other)
    const flex: StylePatch = axis === flexAxis ? { 'flex-grow': '0', 'flex-shrink': '0', 'flex-basis': 'auto' } : {}
    if (mode === 'fixed') {
      return {
        ...fixedSize(axis, value),
        ...(ratio === null ? {} : fixedSize(other, axis === 'width' ? value / ratio : value * ratio)),
      }
    } else if (mode === 'fill' && axis === flexAxis) {
      return {
        ...paired,
        [axis]: 'auto',
        'flex-grow': '1',
        'flex-shrink': '1',
        'flex-basis': '0px',
        ...((axis === 'width' ? info.minWidth : info.properties['min-height']) === 'auto' && {
          [`min-${axis}`]: '0px',
        }),
      }
    } else if (mode === 'fill' && positioned) {
      // Stretch between the existing anchors; percentages would include the leading offset twice.
      const [start, end] = sides(axis)
      const pinnedStart = info.properties[start] && info.properties[start] !== 'auto'
      const pinnedEnd = info.properties[end] && info.properties[end] !== 'auto'
      const offset = info.positionedOffset?.[axis === 'width' ? 'x' : 'y'] ?? 0
      return {
        ...paired,
        [axis]: 'auto',
        ...(!pinnedStart && { [start]: `${pinnedEnd ? 0 : offset}px` }),
        ...(!pinnedEnd && { [end]: '0px' }),
      }
    } else if (mode === 'fill') {
      // A 100% content box would overflow by its own padding and borders.
      const extra = info.boxSizing === 'border-box' ? 0 : info.boxExtras[axis]
      return { ...paired, [axis]: extra ? `calc(100% - ${extra}px)` : '100%' }
    } else return { ...paired, ...flex, [axis]: mode === 'hug' ? 'fit-content' : 'auto' }
  }
  function setLinked(linked: boolean): StylePatch {
    if (linked) {
      return {
        'aspect-ratio': `${info.width} / ${info.height}`,
        ...(modeFor('width') === 'fill'
          ? automaticSize('height')
          : modeFor('height') === 'fill'
            ? automaticSize('width')
            : {}),
      }
    }
    // Preserve dimensions that CSS derived from the ratio, including authored
    // auto/fit-content, while keeping existing fixed and Fill sizes responsive.
    return {
      'aspect-ratio': 'auto',
      ...(['auto', 'hug'].includes(modeFor('width')) && info.width !== null ? fixedSize('width', info.width) : {}),
      ...(['auto', 'hug'].includes(modeFor('height')) && info.height !== null ? fixedSize('height', info.height) : {}),
    }
  }
  return { modeFor, setSize, setLength, setLinked }
}

function SizeConstraints({
  selection,
  apply,
  showMinWidth,
  details,
  layoutDetails = false,
}: {
  selection: ElementInfo[]
  apply: (styles: LayerStyles) => void
  showMinWidth: boolean
  details?: ReactNode
  layoutDetails?: boolean
}) {
  const t = useT()
  const constraints = t('inspector.sizingConstraints')
  const label = layoutDetails ? t('inspector.layoutDetails') : constraints
  const fields = [
    ['min-width', 'inspector.minimumWidth', 'auto'],
    ['max-width', 'inspector.maximumWidth', 'none'],
    ['min-height', 'inspector.minimumHeight', 'auto'],
    ['max-height', 'inspector.maximumHeight', 'none'],
  ] as const
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="bare"
          size="icon-sm"
          className="size-5 rounded-tag text-ink-faint"
          aria-label={label}
          title={label}
        >
          <SlidersIcon size="rail" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        side="left"
        align="start"
        className="p-2.5"
        aria-label={label}
        onEscapeKeyDown={(event) => event.stopPropagation()}
      >
        <h4 className="mb-1 text-label font-medium">{constraints}</h4>
        {fields
          .filter(([property]) => property !== 'min-width' || showMinWidth)
          .map(([property, label, initial]) => {
            const value = commonValue(
              selection,
              (el) => el.inline[property] || (property === 'min-width' ? el.minWidth : el.properties[property]) || '',
            )
            return (
              <PropertyRow key={property} label={t(label)}>
                <LengthField
                  label={t(label)}
                  value={value === initial || (!value && value !== null) ? '' : value}
                  placeholder={value === null ? t('inspector.mixed') : initial}
                  onCommit={(draft) => {
                    const value = cssInput(property, draft)
                    if (value === undefined) return false
                    apply({ [property]: value })
                    return true
                  }}
                />
              </PropertyRow>
            )
          })}
        {layoutDetails && <h4 className="mt-3 text-label font-medium">{label}</h4>}
        {details}
      </PopoverContent>
    </Popover>
  )
}

function DesignTab({
  frame,
  selector,
  info,
  apply,
  editGeometry,
  editCanvasBox,
  canvasBoxes,
  selection: picked,
  ordinaryLayer = false,
  dockedPersonal = false,
  onInspect,
}: {
  frame: Frame
  selector: string
  info: ElementInfo
  selection?: ElementInfo[]
  apply: (styles: LayerStyles) => void
  editGeometry: (edit: GeometryEdit) => void
  editCanvasBox?: (patch: BoxChange) => void
  canvasBoxes?: Frame[]
  ordinaryLayer?: boolean
  dockedPersonal?: boolean
  onInspect?: (next: ElementInfo) => void
}) {
  const selection = picked ?? [info]
  const library = useCanvasFonts((state) => state.fonts)
  const customFamilies = libraryFamilies(library)
  const { tokens, bound, chip, menu } = useTokenFields(frame, selection, apply)

  /* a library family offers only the weights it was uploaded with; picking
     one it lacks would just show the browser's faux bold */
  const weights = familyWeights(library, fontName(info.fontFamily)) ?? WEIGHTS
  /* runs that disagree show "Mixed", as Figma does for a text layer */
  const textMixed = (key: 'fontSize' | 'fontWeight' | 'fontFamily' | 'color') =>
    selection.some((el) => el.textMixed?.[key] || el[key] !== info[key])
  const t = useT()
  const multiple = !!picked
  const shader = useMemo(
    () => !multiple && findShader(new DOMParser().parseFromString(frame.html, 'text/html'), selector),
    [frame.html, multiple, selector],
  )
  const common = <V,>(read: (el: ElementInfo) => V) => commonValue(selection, read)
  const canvasValue = (key: keyof FramePatch) => commonValue(canvasBoxes ?? [frame], (box) => box[key] ?? 0)
  const placeholder = multiple ? t('inspector.mixed') : undefined
  const sizeModes = SIZE_MODES.map(({ value, label }) => ({ value, label: t(label) }))
  const linked = common((el) => aspectRatio(el.aspectRatio, el.naturalAspectRatio) !== null)
  const canLink = selection.every((el) => (el.width ?? 0) > 0 && (el.height ?? 0) > 0)
  const clipped = common((el) => el.clipsContent)
  const vectorShapes = selection.every((el) => el.vectorShape)
  const paintMatches = selection.every((el) => paintProperties(el).fill === paintProperties(info).fill)
  const mixedSolidFill =
    !paintMatches &&
    selection.every(
      (el) =>
        !el.vector &&
        !el.image &&
        !el.hasChildren &&
        el.backgroundImage === 'none' &&
        (el.textOnly || !el.hasText) &&
        rgbToHex(el.textOnly ? el.color : el.backgroundColor, true) !== null,
    )
  const layout = selection.every((el) => !el.vectorShape)
  const allText = selection.every((el) => el.hasText)
  const plainText = selection.every((el) => el.textOnly)
  const boxes = selection.every((el) => !el.vector && !el.textOnly)
  const textLiteral = (el: ElementInfo) => (colorAlpha(el.color) < 1 ? el.color : rgbToHex(el.color))
  const radiusLiteral = (el: ElementInfo) => el.properties['border-top-left-radius'] ?? null
  const sizeLiteral = (el: ElementInfo) => (el.fontSize === null ? null : `${el.fontSize}px`)
  const minWidth = common((el) => el.inline['min-width'] ?? (['0px', 'auto'].includes(el.minWidth) ? '' : el.minWidth))
  const isFlex = selection.every((el) => el.display === 'flex' || el.display === 'inline-flex')
  const flexParent = selection.every((el) => (el.layoutParent ?? el.parent)?.display.includes('flex'))
  const absolute = common((el) => el.position === 'absolute')
  const canClip = selection.every((el) => !el.vector && el.display !== 'inline')
  const textAlign =
    common((el) =>
      el.textAlign === 'start'
        ? el.direction === 'rtl'
          ? 'right'
          : 'left'
        : el.textAlign === 'end'
          ? el.direction === 'rtl'
            ? 'left'
            : 'right'
          : el.textAlign,
    ) ?? ''
  const compactLayout = plainText && flexParent
  const dockedText = dockedPersonal && ordinaryLayer && plainText && !multiple && !editCanvasBox
  const textLayoutDetails = dockedText && !compactLayout
  const compactBox =
    isPersonalLocal() &&
    !multiple &&
    !editCanvasBox &&
    boxes &&
    !info.hasText &&
    !info.hasChildren &&
    info.image?.kind !== 'img' &&
    !shader
  const compactFlex = dockedPersonal && isFlex && !multiple && !editCanvasBox && !compactBox
  const inlineColor = (compactBox && ordinaryLayer) || dockedText
  const alignRows = compactBox && inlineColor && dockedPersonal
  const alignment = !editCanvasBox && selection.every((el) => el.geometry.canAlign) && (
    <div className={compactBox ? 'mt-2' : 'mt-1.5'}>
      <div className="flex gap-1" role="group" aria-label={t('inspector.layerAlignment')}>
        {LAYER_ALIGNS.map(({ axis, edge, label, Icon }) => (
          <Button
            key={`${axis}-${edge}`}
            variant="bare"
            size="icon-sm"
            className="h-[26px] min-w-0 flex-1 rounded-row bg-sub text-ink-soft hover:bg-paper-deep"
            aria-label={t(label)}
            title={t('inspector.withinParent', { label: t(label) })}
            disabled={!!editCanvasBox || !selection.every((el) => el.geometry.canAlign)}
            onClick={() => editGeometry({ kind: 'align', axis, edge })}
          >
            <Icon size="rail" />
          </Button>
        ))}
      </div>
    </div>
  )
  const clipControl = canClip &&
    !editCanvasBox &&
    (selection.some((el) => el.hasChildren || el.clipsContent) || !plainText) && (
      <label className="mt-2 flex h-5 cursor-pointer items-center justify-between text-caption text-ink-soft">
        {t('inspector.clipContent')}
        {clipped === null && <span className="ml-auto mr-1 text-ink-faint">{t('inspector.mixed')}</span>}
        <Switch
          size="sm"
          aria-description={clipped === null ? t('inspector.mixed') : undefined}
          aria-label={t('inspector.clipContent')}
          checked={clipped === true}
          onCheckedChange={(on) => apply({ overflow: on ? 'hidden' : 'visible' })}
        />
      </label>
    )
  const positionField = !editCanvasBox && (
    <PropertyRow label={t('inspector.rowType')}>
      <SelectField
        label={t('inspector.positionType')}
        value={common((el) => el.position)}
        placeholder={placeholder}
        options={POSITIONS.map((p) => ({ value: p, label: p }))}
        onChange={(v) => apply({ position: v })}
      />
    </PropertyRow>
  )
  const layoutDetails = (
    <>
      {compactLayout && alignment}
      {!textLayoutDetails && positionField}
      {!multiple && !editCanvasBox && (
        <PropertyRow label={t('inspector.rowOrder')}>
          <StaticField>
            {info.index}
            <FieldUnit>
              {t('inspector.orderOf', { count: info.count })}
              {parentLayout(info) && ` · ${parentLayout(info)}`}
            </FieldUnit>
          </StaticField>
        </PropertyRow>
      )}
      {!editCanvasBox && (
        <PropertyRow label={t('inspector.rowDisplay')}>
          <SelectField
            label={t('inspector.display')}
            value={common(displayValue)}
            placeholder={placeholder}
            options={DISPLAYS}
            onChange={(v) => apply({ display: v })}
          />
        </PropertyRow>
      )}
      {compactBox && clipControl}
    </>
  )
  return (
    <>
      {layout && (
        <>
          <PropertySection
            title={t('inspector.sectionLayout')}
            alignRows={alignRows}
            action={
              <div className="flex items-center gap-1">
                {!editCanvasBox && (
                  <SizeConstraints
                    selection={selection}
                    apply={apply}
                    showMinWidth={minWidth === ''}
                    details={
                      compactLayout || compactBox || textLayoutDetails || compactFlex ? layoutDetails : undefined
                    }
                    layoutDetails={compactBox || textLayoutDetails || compactFlex}
                  />
                )}
                <Tooltip
                  label={
                    linked === true
                      ? t('inspector.unlinkSize')
                      : canLink
                        ? t('inspector.linkSize')
                        : t('inspector.linkSizeDisabled')
                  }
                >
                  <span>
                    <Button
                      variant="bare"
                      size="icon-sm"
                      className={cn(
                        'size-5 rounded-tag',
                        linked === true ? 'bg-ink text-paper hover:bg-ink/85 hover:text-paper' : 'text-ink-faint',
                      )}
                      aria-label={t('inspector.linkSize')}
                      aria-pressed={linked ?? 'mixed'}
                      disabled={linked !== true && !canLink}
                      onClick={() => apply((el) => sizing(el).setLinked(linked !== true))}
                    >
                      {linked === true ? <LinkIcon size="rail" /> : <UnlinkIcon size="rail" />}
                    </Button>
                  </span>
                </Tooltip>
              </div>
            }
          >
            <div className="grid grid-cols-3 gap-2" title={t('inspector.positionTitle')}>
              <NumberField
                label={t('inspector.xPosition')}
                min={-Infinity}
                prefix="X"
                value={editCanvasBox ? canvasValue('x') : common((el) => el.geometry.x)}
                placeholder={placeholder}
                unit=""
                disabled={!selection.every((el) => el.geometry.enabled)}
                onCommit={(value) => editGeometry({ kind: 'position', axis: 'x', value })}
              />
              <NumberField
                label={t('inspector.yPosition')}
                min={-Infinity}
                prefix="Y"
                value={editCanvasBox ? canvasValue('y') : common((el) => el.geometry.y)}
                placeholder={placeholder}
                unit=""
                disabled={!selection.every((el) => el.geometry.enabled)}
                onCommit={(value) => editGeometry({ kind: 'position', axis: 'y', value })}
              />
              <NumberField
                label={t('inspector.rotation')}
                min={-Infinity}
                prefix={<RotationIcon size="rail" />}
                value={editCanvasBox ? canvasValue('rotation') : common((el) => el.geometry.rotation)}
                placeholder={placeholder}
                unit="°"
                disabled={!selection.every((el) => el.geometry.enabled)}
                onCommit={(value) => editGeometry({ kind: 'rotate', value })}
              />
            </div>
            <div className={cn('grid grid-cols-3 gap-2', alignRows ? 'mt-2' : 'mt-1.5')}>
              {(['width', 'height'] as const).map((axis) => (
                <div key={axis} className={cn('flex min-w-0 self-start flex-col', compactBox ? 'gap-2' : 'gap-1')}>
                  <NumberField
                    label={axis === 'width' ? t('inspector.width') : t('inspector.height')}
                    prefix={axis === 'width' ? 'W' : 'H'}
                    value={editCanvasBox ? canvasValue(axis) : common((el) => el[axis])}
                    placeholder={placeholder}
                    unit=""
                    min={editCanvasBox ? 1 : 0}
                    onCommit={(v) => {
                      if (!editCanvasBox) {
                        apply((el) => sizing(el).setSize(axis, 'fixed', v))
                        return
                      }
                      const other = axis === 'width' ? 'height' : 'width'
                      editCanvasBox((el) => {
                        const ratio = aspectRatio(el.aspectRatio, el.naturalAspectRatio)
                        return {
                          [axis]: v,
                          ...(ratio !== null && {
                            [other]: Math.max(1, Math.round(axis === 'width' ? v / ratio : v * ratio)),
                          }),
                        }
                      })
                    }}
                    onTextCommit={
                      editCanvasBox
                        ? undefined
                        : (draft) => {
                            const value = cssInput(axis, draft)
                            if (value === undefined) return false
                            apply((el) => sizing(el).setLength(axis, value))
                            return true
                          }
                    }
                  />
                  {!editCanvasBox && (
                    <SelectField
                      label={axis === 'width' ? t('inspector.widthSizing') : t('inspector.heightSizing')}
                      value={common((el) => sizing(el).modeFor(axis))}
                      placeholder={placeholder}
                      options={sizeModes}
                      onChange={(v) => apply((el) => sizing(el).setSize(axis, v))}
                    />
                  )}
                </div>
              ))}
              <div className="grid grid-cols-2 gap-1.5">
                {(['x', 'y'] as const).map((axis) => {
                  const Icon = axis === 'x' ? FlipHorizontal2Icon : FlipVertical2Icon
                  const label = axis === 'x' ? t('inspector.flipHorizontally') : t('inspector.flipVertically')
                  const pressed = common((el) => (axis === 'x' ? el.geometry.scaleX : el.geometry.scaleY) < 0)
                  return (
                    <Button
                      key={axis}
                      variant="bare"
                      size="icon-sm"
                      aria-label={label}
                      title={label}
                      aria-pressed={pressed ?? 'mixed'}
                      disabled={!selection.every((el) => el.geometry.enabled)}
                      className={cn(
                        'h-[26px] w-full rounded-row bg-sub text-ink-soft hover:bg-paper-deep',
                        pressed && 'bg-paper-deep text-ink',
                      )}
                      onClick={() => editGeometry({ kind: 'flip', axis })}
                    >
                      <Icon size="rail" />
                    </Button>
                  )
                })}
              </div>
            </div>
            {!compactLayout && alignment}
            {textLayoutDetails && positionField}
            {!compactLayout && !compactBox && !textLayoutDetails && !compactFlex && layoutDetails}
            {!editCanvasBox && (minWidth !== '' || selection.some((el) => el.inline['min-width'])) && (
              <PropertyRow label={t('inspector.rowMinWidth')}>
                <LengthField
                  label={t('inspector.minimumWidth')}
                  value={minWidth}
                  placeholder={minWidth === null ? t('inspector.mixed') : 'auto'}
                  onCommit={(v) => {
                    const value = cssInput('min-width', v)
                    if (value === undefined) return false
                    apply({ 'min-width': value })
                    return true
                  }}
                />
              </PropertyRow>
            )}
            {!isFlex && (
              <>
                {selection.every((el) => el.display.includes('grid')) && (
                  <PropertyRow label={t('inspector.rowGap')}>
                    <NumberField
                      label={t('inspector.rowGapLabel')}
                      prefix={<RowGapIcon size="rail" />}
                      value={common((el) => el.rowGap ?? 0)}
                      placeholder={placeholder}
                      unit="px"
                      onCommit={(v) => apply({ 'row-gap': `${Math.max(0, v)}px` })}
                    />
                    <NumberField
                      label={t('inspector.columnGap')}
                      prefix={<ColumnGapIcon size="rail" />}
                      value={common((el) => el.columnGap ?? 0)}
                      placeholder={placeholder}
                      unit="px"
                      onCommit={(v) => apply({ 'column-gap': `${Math.max(0, v)}px` })}
                    />
                  </PropertyRow>
                )}
                {selection.every(
                  (el) => el.hasChildren || el.image?.kind === 'img' || el.padding.some((value) => !!value),
                ) && <PaddingControls selection={selection} apply={apply} />}
              </>
            )}
            {!editCanvasBox && flexParent && (
              <label className="mt-2 flex h-5 items-center justify-between text-caption text-ink-soft">
                {t('inspector.absolutePosition')}
                <Switch
                  size="sm"
                  aria-label={t('inspector.absolutePosition')}
                  aria-description={absolute === null ? t('inspector.mixed') : undefined}
                  checked={absolute === true}
                  onCheckedChange={(on) => apply({ position: on ? 'absolute' : 'relative' })}
                />
              </label>
            )}
            {!isFlex && !selection.some((el) => el.vector) && (
              <Button
                variant="bare"
                size="sm"
                className="mt-1.5 h-6 w-full rounded-row bg-sub text-caption"
                onClick={() => void addAutoLayout()}
              >
                {t(
                  selection.length === 1 && info.hasChildren && !info.textOnly
                    ? 'inspector.enableFlex'
                    : 'inspector.wrapInFlex',
                )}
              </Button>
            )}
            {!compactBox && !compactFlex && clipControl}
          </PropertySection>
          {isFlex && (
            <FlexLayoutControls selection={selection} apply={apply} compact={compactFlex}>
              {compactFlex && clipControl}
            </FlexLayoutControls>
          )}
        </>
      )}
      {boxes && (
        <RadiusControls
          selection={selection}
          apply={apply}
          alignRows={alignRows}
          token={chip('border-radius', radiusLiteral)}
          trailing={menu('border-radius', ['radius'], radiusLiteral)}
        />
      )}
      {!vectorShapes && <BlendControls selection={selection} apply={apply} alignRows={alignRows} />}
      {!multiple && !!info.vector?.shapes.length && (
        <PropertySection title={t('inspector.vectorShapes')}>
          <SelectField
            label={t('inspector.vectorShapeSelect')}
            value={null}
            placeholder={t('inspector.vectorShapeSelect')}
            options={info.vector.shapes.map((shape, index) => ({
              value: shape.selector,
              label: shape.name || t('inspector.vectorShapeN', { n: index + 1 }),
            }))}
            onChange={(selector) => useStore.getState().pickElement({ frameId: frame.id, selector }, true)}
          />
        </PropertySection>
      )}
      {shader && <ShaderProperties key={`${frame.id}:${selector}`} frame={frame} selector={selector} effect={shader} />}
      {(paintMatches || mixedSolidFill) && (
        <FillSection
          frame={frame}
          selector={selector}
          info={info}
          onInspect={onInspect}
          selection={picked}
          apply={apply}
          applyEach={apply}
          showAddLabel={compactBox}
          inlineColor={inlineColor}
          alignRows={alignRows}
          bodyClassName={textLayoutDetails ? 'pt-3.5' : undefined}
        />
      )}
      {boxes && <OutlineControls selection={selection} apply={apply} />}
      {paintMatches && !plainText && <StrokeSection frame={frame} selection={selection} apply={apply} />}
      {allText && (
        <PropertySection
          title={t('inspector.sectionText')}
          action={<TextFormatting selection={selection} apply={apply} />}
          headerClassName={textLayoutDetails ? 'mb-1' : undefined}
          bodyClassName={
            plainText && isPersonalLocal()
              ? cn('md:grid', textLayoutDetails ? 'md:gap-y-px' : 'md:gap-y-0.5 md:pt-[9px]')
              : undefined
          }
        >
          <PropertyRow label={t('inspector.rowFont')} fullWidth={dockedText}>
            <span className="group flex min-w-0 flex-1 items-center gap-1.5">
              <SelectField
                label={t('inspector.fontFamily')}
                value={
                  bound('font-family') ? info.inline['font-family']! : textMixed('fontFamily') ? null : info.fontFamily
                }
                placeholder={t('inspector.mixed')}
                prefix={dockedText ? <TextIcon size="rail" /> : undefined}
                trailing={dockedText ? menu('font-family', ['fontFamily'], (el) => el.fontFamily) : undefined}
                options={[
                  ...sortTokens(tokens.filter((token) => token.type === 'fontFamily')).map((token) => ({
                    value: `var(${token.name})`,
                    label: tokenLabel(token.name),
                    group: t('inspector.fontGroupTokens'),
                  })),
                  ...fontOptions(
                    info,
                    customFamilies,
                    {
                      custom: t('inspector.fontGroupCustom'),
                      frame: t('inspector.fontGroupFrame'),
                      web: t('inspector.fontGroupWeb'),
                      device: t('inspector.fontGroupDevice'),
                    },
                    t,
                  ),
                ]}
                onChange={(v) => apply({ 'font-family': v })}
              />
              {!dockedText && menu('font-family', ['fontFamily'], (el) => el.fontFamily, 'beside')}
            </span>
          </PropertyRow>
          <PropertyRow label={t('inspector.rowWeight')} fullWidth={dockedText}>
            <span className="group flex min-w-0 flex-1 items-center gap-1.5">
              <SelectField
                label={t('inspector.fontWeight')}
                value={
                  bound('font-weight') ? info.inline['font-weight']! : textMixed('fontWeight') ? null : info.fontWeight
                }
                placeholder={t('inspector.mixed')}
                prefix={dockedText ? <BoldIcon size="rail" /> : undefined}
                trailing={dockedText ? menu('font-weight', ['fontWeight'], (el) => el.fontWeight) : undefined}
                options={[
                  ...sortTokens(tokens.filter((token) => token.type === 'fontWeight')).map((token) => ({
                    value: `var(${token.name})`,
                    label: tokenLabel(token.name),
                    group: t('inspector.fontGroupTokens'),
                  })),
                  ...[...new Set([...weights, info.fontWeight])]
                    .sort((a, b) => Number(a) - Number(b))
                    .map((w) => ({ value: w, label: dockedText ? faceLabel({ weight: w, style: 'normal' }) : w })),
                ]}
                onChange={(v) => apply({ 'font-weight': v })}
              />
              {!dockedText && menu('font-weight', ['fontWeight'], (el) => el.fontWeight, 'beside')}
            </span>
          </PropertyRow>
          {!plainText && (
            <PropertyRow label={t('inspector.rowColor')}>
              <ColorField
                value={textMixed('color') ? null : rgbToHex(info.color)}
                commitPickerOnChange={multiple}
                mixed={multiple && textMixed('color')}
                placeholder={t('inspector.mixed')}
                token={chip('color', textLiteral)}
                trailing={menu('color', ['color'], textLiteral)}
                onCommit={(v) => apply({ color: v })}
              />
            </PropertyRow>
          )}
          <TextSpacing selection={selection} apply={apply}>
            <NumberField
              label={t('inspector.fontSize')}
              prefix={<TextSizeIcon size="rail" />}
              value={textMixed('fontSize') ? null : info.fontSize}
              placeholder={t('inspector.mixed')}
              selectOnFocus={dockedText}
              unit=""
              token={chip('font-size', sizeLiteral)}
              trailing={menu('font-size', ['fontSize'], sizeLiteral)}
              onCommit={(v) => apply({ 'font-size': `${v}px` })}
              onTextCommit={(draft) => {
                const value = cssInput('font-size', draft)
                if (value === undefined) return false
                apply({ 'font-size': value })
                return true
              }}
            />
          </TextSpacing>
          <div
            className={cn(
              'mt-1.5 grid gap-2',
              plainText && selection.every((el) => el.display !== 'inline') && 'grid-cols-[4fr_3fr]',
            )}
          >
            <Segmented
              aria-label={t('inspector.textAlignment')}
              className="w-full gap-1 rounded-none bg-transparent p-0"
              value={textAlign}
              onValueChange={(v) => apply({ 'text-align': v })}
            >
              {ALIGNS.map(({ value, label, Icon }) => (
                <SegmentedItem
                  key={value}
                  value={value}
                  aria-label={t(label)}
                  title={t(label)}
                  className="grid h-[26px] min-h-0 flex-1 place-items-center rounded-row bg-sub p-0 hover:bg-paper-deep sm:flex-1"
                >
                  <Icon size="rail" />
                </SegmentedItem>
              ))}
            </Segmented>
            {plainText && selection.every((el) => el.display !== 'inline') && (
              <VerticalTextAlign selection={selection} apply={apply} />
            )}
          </div>
        </PropertySection>
      )}
      {plainText && (
        <>
          <UnderlineControls selection={selection} apply={apply} />
          <StrokeSection frame={frame} selection={selection} apply={apply} />
        </>
      )}
      {!vectorShapes && (
        <>
          {(boxes || plainText) && <ShadowControls selection={selection} apply={apply} text={plainText} />}
          {boxes && <ShadowControls selection={selection} apply={apply} inset />}
          <FilterControls selection={selection} apply={apply} />
        </>
      )}
    </>
  )
}

/* ---- HTML tab ---- */

function HtmlTab({ frame, selector }: { frame: Frame; selector: string }) {
  const source = useMemo(() => elementHtml(frame.html, selector) ?? '', [frame.html, selector])
  const [draft, setDraft] = useState(source)
  const [typing, setTyping] = useState(false)
  /* the save waiting for the typing to pause; flushed when the editor goes
     away so a quick switch to another row neither loses nor delays the edit */
  const pendingSave = useRef<{ timer: number; run: () => void } | null>(null)
  useEffect(
    () => () => {
      if (!pendingSave.current) return
      window.clearTimeout(pendingSave.current.timer)
      pendingSave.current.run()
    },
    [],
  )
  /* remote html changes replace the draft unless the person is typing */
  const [seen, setSeen] = useState(source)
  if (seen !== source) {
    setSeen(source)
    if (!typing) setDraft(source)
  }

  function onChange(value: string) {
    setDraft(value)
    if (pendingSave.current) window.clearTimeout(pendingSave.current.timer)
    const run = () => {
      pendingSave.current = null
      const live = useStore.getState().canvas?.frames.find((f) => f.id === frame.id) ?? frame
      replaceLayerHtml(live, selector, value)
    }
    pendingSave.current = { timer: window.setTimeout(run, HTML_SAVE_DELAY_MS), run }
  }

  return (
    <Textarea
      variant="code"
      className="min-h-[320px] flex-1"
      value={draft}
      spellCheck={false}
      onFocus={() => setTyping(true)}
      onBlur={() => setTyping(false)}
      onChange={(e) => onChange(e.target.value)}
    />
  )
}
