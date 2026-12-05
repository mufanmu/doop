import type { ReactNode } from 'react'
import { commonValue } from '../lib/cssValues'
import type { ElementInfo, StylePatch } from '../lib/frameBridge'
import { useT, type PlainMessageKey } from '../lib/i18n'
import { cssInput } from '../lib/objectProperties'
import { isPersonalLocal } from '../lib/personalLocal'
import type { LayerStyles } from './ObjectAppearance'
import { Button } from './ui/button'
import {
  AlignCenterHorizontalIcon,
  AlignEndHorizontalIcon,
  AlignStartHorizontalIcon,
  HorizontalPaddingIcon,
  SlidersIcon,
  VerticalPaddingIcon,
} from './ui/icons'
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover'
import { PropertyRow, PropertySection, SelectField, TextField } from './ui/property-field'
import { Segmented, SegmentedItem } from './ui/segmented'
import { Switch } from './ui/switch'

type Controls = { selection: ElementInfo[]; apply: (styles: LayerStyles) => void }

function percentSpacing(value: string) {
  if (value === 'normal' || value === '0px') return '0%'
  if (/^-?[\d.]+em$/.test(value)) return `${Math.round(parseFloat(value) * 10000) / 100}%`
  return value
}

const percentageLineHeight = /^\+?(?:\d*\.)?\d+(?:e[+-]?\d+)?%$/i
const pixelLineHeight = /^(\+?(?:\d*\.)?\d+(?:e[+-]?\d+)?)px$/i
const automaticLineHeight = 'round(up, 1.2em, 2px)'

function readableLineHeight(value: string) {
  if (value === automaticLineHeight) return ''
  const rounded = /^round\(\s*up\s*,\s*([^,]+),\s*1px\s*\)$/i.exec(value)?.[1]?.trim()
  if (rounded && percentageLineHeight.test(rounded)) return rounded
  const pixels = rounded?.match(/^0%\s*\+\s*(.+)$/)?.[1]
  if (pixels && pixelLineHeight.test(pixels)) return pixels
  return /^\d*\.?\d+$/.test(value) ? `${Math.round(Number(value) * 10000) / 100}%` : value
}

function lineHeightInput(input: string) {
  const value = cssInput('line-height', input, '')
  if (value === undefined || !isPersonalLocal()) return value
  if (value === null) return CSS.supports('line-height', automaticLineHeight) ? automaticLineHeight : value

  const pixels = pixelLineHeight.exec(value)?.[1]
  const fraction = pixels !== undefined && !Number.isInteger(Number(pixels))
  if (!fraction && !percentageLineHeight.test(value)) return value

  // The zero percentage defers rounding until layout, so CSSOM keeps the
  // entered fractional length when the inspector reads the document again.
  const rounded = `round(up, ${fraction ? `0% + ${value}` : value}, 1px)`
  return CSS.supports('line-height', rounded) ? rounded : value
}

export function TextSpacing({ selection, apply, children }: Controls & { children: ReactNode }) {
  const t = useT()
  return (
    <div className="mt-1.5 grid grid-cols-3 gap-2">
      {children}
      {(
        [
          ['line-height', 'lineHeight', 'inspector.lineHeight'],
          ['letter-spacing', 'letterSpacing', 'inspector.letterSpacing'],
        ] as const
      ).map(([property, key, label]) => {
        const value = selection.some((el) => el.textMixed?.[key])
          ? null
          : commonValue(selection, (el) => {
              const text = el.inline[property] || el.properties[property] || 'normal'
              return key === 'letterSpacing' ? percentSpacing(text) : readableLineHeight(text)
            })
        const autoHeight =
          key === 'lineHeight' && value === ''
            ? commonValue(selection, (el) => el.properties[property])?.replace(/px$/, '')
            : undefined
        return (
          <TextField
            key={property}
            label={t(label)}
            prefix={key === 'lineHeight' ? <VerticalPaddingIcon size="rail" /> : <HorizontalPaddingIcon size="rail" />}
            value={value ?? ''}
            mixed={value === null}
            placeholder={value === null ? t('inspector.mixed') : (autoHeight ?? t(label))}
            step={1}
            min={key === 'lineHeight' ? 0 : undefined}
            selectOnFocus
            onCommit={(input) => {
              let draft = input.trim()
              if (key === 'letterSpacing' && /^-?(?:\d+\.?\d*|\.\d+)%$/.test(draft)) {
                draft = `${parseFloat(draft) / 100}em`
              }
              const css = key === 'lineHeight' ? lineHeightInput(draft) : cssInput(property, draft)
              if (css === undefined) return false
              apply({ [property]: css })
              return true
            }}
          />
        )
      })}
    </div>
  )
}

const CASE = [
  ['none', 'inspector.caseOriginal'],
  ['uppercase', 'inspector.caseUpper'],
  ['lowercase', 'inspector.caseLower'],
  ['capitalize', 'inspector.caseCapitalize'],
] as const satisfies ReadonlyArray<readonly [string, PlainMessageKey]>

const WRAP = [
  ['wrap', 'inspector.wrapNormal'],
  ['nowrap', 'inspector.wrapNone'],
  ['balance', 'inspector.wrapBalance'],
  ['pretty', 'inspector.wrapPretty'],
] as const satisfies ReadonlyArray<readonly [string, PlainMessageKey]>

/** A formatting toggle may need companion CSS. Keep the authored values in
 *  the same HTML so a later toggle off also works after reopening. */
function companionStyles(el: ElementInfo, on: boolean, styles: Record<string, string>) {
  const patch: StylePatch = {}
  for (const [key, value] of Object.entries(styles)) {
    const saved = `--doop-format-${key}`
    const original = el.inline[saved]
    if (on) {
      if (!original) patch[saved] = el.inline[key] || '__none__'
      patch[key] = value
    } else if (original) {
      patch[key] = original === '__none__' ? null : original
      patch[saved] = null
    }
  }
  return patch
}

const VERTICAL = [
  ['start', 'inspector.textAlignTop', AlignStartHorizontalIcon],
  ['center', 'inspector.textAlignMiddle', AlignCenterHorizontalIcon],
  ['end', 'inspector.textAlignBottom', AlignEndHorizontalIcon],
] as const

export function VerticalTextAlign({ selection, apply }: Controls) {
  const t = useT()
  const value = commonValue(selection, (el) => {
    const align = el.properties['align-content']
    return align === 'normal' || align === 'stretch' ? 'start' : (align ?? 'start')
  })
  return (
    <Segmented
      aria-label={t('inspector.textVerticalAlign')}
      className="w-full gap-1 rounded-none bg-transparent p-0"
      value={value ?? ''}
      onValueChange={(next) => apply({ 'align-content': next })}
    >
      {VERTICAL.map(([value, label, Icon]) => (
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
  )
}

export function TextFormatting({ selection, apply }: Controls) {
  const t = useT()
  const mixed = t('inspector.mixed')
  const shared = (property: string, fallback: string) =>
    commonValue(selection, (el) => el.properties[property] || fallback)
  const keep = commonValue(selection, (el) => el.properties['word-break'] === 'keep-all')
  const truncate = commonValue(selection, (el) => el.properties['text-overflow'] === 'ellipsis')
  const caseValue = shared('text-transform', 'none')
  const wrap = shared('text-wrap', 'wrap')
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="bare"
          size="icon-sm"
          className="size-5 rounded-tag text-ink-faint"
          aria-label={t('inspector.textSettings')}
          title={t('inspector.textSettings')}
        >
          <SlidersIcon size="rail" />
        </Button>
      </PopoverTrigger>
      <PopoverContent side="left" align="start" className="space-y-1 p-2.5" aria-label={t('inspector.textSettings')}>
        <h4 className="text-label font-medium">{t('inspector.textSettings')}</h4>
        <PropertyRow label={t('inspector.textCase')}>
          <SelectField
            label={t('inspector.textCase')}
            value={caseValue}
            placeholder={mixed}
            options={[
              ...CASE.map(([value, label]) => ({ value: value as string, label: t(label) })),
              ...(caseValue && !CASE.some(([value]) => value === caseValue)
                ? [{ value: caseValue, label: caseValue }]
                : []),
            ]}
            onChange={(value) => apply({ 'text-transform': value })}
          />
        </PropertyRow>
        <PropertyRow label={t('inspector.textWrap')}>
          <SelectField
            label={t('inspector.textWrap')}
            value={wrap}
            placeholder={mixed}
            disabled={truncate === true}
            options={[
              ...WRAP.map(([value, label]) => ({ value: value as string, label: t(label) })),
              ...(wrap && !WRAP.some(([value]) => value === wrap) ? [{ value: wrap, label: wrap }] : []),
            ]}
            onChange={(value) => apply({ 'text-wrap': value })}
          />
        </PropertyRow>
        <PropertyRow label={t('inspector.keepWords')}>
          <Switch
            size="sm"
            aria-label={t('inspector.keepWords')}
            aria-description={keep === null ? mixed : undefined}
            checked={keep === true}
            onCheckedChange={(on) =>
              apply((el) => ({
                'word-break': on ? 'keep-all' : 'normal',
                ...companionStyles(el, on, { 'overflow-wrap': 'normal' }),
              }))
            }
          />
        </PropertyRow>
        <PropertyRow label={t('inspector.textTruncation')}>
          <Switch
            size="sm"
            aria-label={t('inspector.textTruncation')}
            aria-description={truncate === null ? mixed : undefined}
            checked={truncate === true}
            onCheckedChange={(on) =>
              apply((el) => ({
                'text-overflow': on ? 'ellipsis' : 'clip',
                ...companionStyles(el, on, { 'overflow-x': 'hidden', 'text-wrap-mode': 'nowrap' }),
              }))
            }
          />
        </PropertyRow>
      </PopoverContent>
    </Popover>
  )
}

export function UnderlineControls({ selection, apply }: Controls) {
  const t = useT()
  const key = 'text-decoration-line'
  const lines = (el: ElementInfo) => (el.properties[key] ?? '').split(/\s+/).filter((v) => v && v !== 'none')
  const active = commonValue(selection, (el) => lines(el).includes('underline'))
  const label = t('inspector.textUnderline')
  return (
    <PropertySection
      title={label}
      action={
        <Switch
          size="sm"
          aria-label={label}
          aria-description={active === null ? t('inspector.mixed') : undefined}
          checked={active === true}
          onCheckedChange={(on) =>
            apply((el) => ({
              [key]: [...lines(el).filter((v) => v !== 'underline'), ...(on ? ['underline'] : [])].join(' ') || 'none',
            }))
          }
        />
      }
    />
  )
}
