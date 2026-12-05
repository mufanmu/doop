import { useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { parseColor, toHexDigits } from '@orshot/colorshot'
import type { ElementInfo, StylePatch } from '../lib/frameBridge'
import { colorAlpha, colorWithAlpha, commonValue, rgbToHex } from '../lib/cssValues'
import { authoredList, CORNERS, cssInput, cssList, moveListItem, splitCssWords } from '../lib/objectProperties'
import { useT, type PlainMessageKey } from '../lib/i18n'
import { Button } from './ui/button'
import { Input } from './ui/input'
import {
  ArrowDownIcon,
  ArrowUpIcon,
  DropletIcon,
  EyeClosedIcon,
  EyeIcon,
  MinusIcon,
  PlusIcon,
  RadiusIcon,
  SquareDashedIcon,
} from './ui/icons'
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover'
import {
  ColorField,
  LengthField,
  NumberField,
  PropertyRow,
  PropertySection,
  PropertyScrubContext,
  SelectField,
  TextField,
  type FieldToken,
} from './ui/property-field'

export type LayerStyles = StylePatch | ((info: ElementInfo) => StylePatch)
type Controls = { selection: ElementInfo[]; apply: (styles: LayerStyles) => void }

export function PropertyAction({
  label,
  Icon,
  onClick,
  disabled,
  pressed,
}: {
  label: string
  Icon: typeof PlusIcon
  onClick?: () => void
  disabled?: boolean
  pressed?: boolean | 'mixed'
}) {
  return (
    <Button
      type="button"
      variant="bare"
      size="icon-sm"
      className="size-5 flex-none rounded-tag text-ink-faint hover:bg-paper-deep hover:text-ink aria-pressed:bg-paper-deep"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon size="rail" />
    </Button>
  )
}

export function StackButtons({
  label,
  index,
  count,
  move,
  remove,
}: {
  label: string
  index: number
  count: number
  move: (step: -1 | 1) => void
  remove: () => void
}) {
  const t = useT()
  return (
    <span className="flex flex-none items-center">
      {count > 1 && (
        <>
          <PropertyAction
            label={t('inspector.layerUp', { label })}
            Icon={ArrowUpIcon}
            disabled={index === 0}
            onClick={() => move(-1)}
          />
          <PropertyAction
            label={t('inspector.layerDown', { label })}
            Icon={ArrowDownIcon}
            disabled={index === count - 1}
            onClick={() => move(1)}
          />
        </>
      )}
      <PropertyAction label={t('inspector.removeLayer', { label })} Icon={MinusIcon} onClick={remove} />
    </span>
  )
}

const BLENDS = [
  ['normal', 'inspector.blendNormal'],
  ['multiply', 'inspector.blendMultiply'],
  ['screen', 'inspector.blendScreen'],
  ['overlay', 'inspector.blendOverlay'],
  ['darken', 'inspector.blendDarken'],
  ['lighten', 'inspector.blendLighten'],
  ['color-dodge', 'inspector.blendColorDodge'],
  ['color-burn', 'inspector.blendColorBurn'],
  ['hard-light', 'inspector.blendHardLight'],
  ['soft-light', 'inspector.blendSoftLight'],
  ['difference', 'inspector.blendDifference'],
  ['exclusion', 'inspector.blendExclusion'],
  ['hue', 'inspector.blendHue'],
  ['saturation', 'inspector.blendSaturation'],
  ['color', 'inspector.blendColor'],
  ['luminosity', 'inspector.blendLuminosity'],
  ['plus-lighter', 'inspector.blendPlus'],
] as const satisfies ReadonlyArray<readonly [string, PlainMessageKey]>

export function BlendControls({ selection, apply, alignRows }: Controls & { alignRows?: boolean }) {
  const t = useT()
  const visible = commonValue(selection, (el) => el.visibility !== 'hidden')
  const mode = commonValue(selection, (el) => el.properties['mix-blend-mode'] || 'normal')
  const options: { value: string; label: string }[] = BLENDS.map(([value, label]) => ({ value, label: t(label) }))
  if (mode && !options.some(({ value }) => value === mode)) options.push({ value: mode, label: mode })
  return (
    <PropertySection
      title={t('inspector.sectionBlend')}
      alignRows={alignRows}
      action={
        <PropertyAction
          label={visible === false ? t('inspector.showElement') : t('inspector.hideElement')}
          Icon={visible === false ? EyeClosedIcon : EyeIcon}
          pressed={visible === null ? 'mixed' : !visible}
          onClick={() => apply({ visibility: visible === false ? 'visible' : 'hidden' })}
        />
      }
    >
      <div className="grid grid-cols-2 gap-1.5">
        <NumberField
          label={t('inspector.elementOpacity')}
          prefix={<DropletIcon size="rail" />}
          value={commonValue(selection, (el) => (el.opacity === null ? null : Math.round(el.opacity * 1000) / 10))}
          placeholder={t('inspector.mixed')}
          unit="%"
          max={100}
          slider={[0, 100]}
          onCommit={(value) => apply({ opacity: String(value / 100) })}
          onTextCommit={(draft) => {
            const value = cssInput('opacity', draft, '%')
            if (value === undefined) return false
            apply({ opacity: value })
            return true
          }}
        />
        <SelectField
          label={t('inspector.blendMode')}
          value={mode}
          placeholder={t('inspector.mixed')}
          options={options}
          onChange={(value) => apply({ 'mix-blend-mode': value })}
        />
      </div>
    </PropertySection>
  )
}

export function RadiusControls({
  selection,
  apply,
  alignRows,
  token,
  trailing,
}: Controls & { alignRows?: boolean; token?: FieldToken; trailing?: ReactNode }) {
  const t = useT()
  const [individual, setIndividual] = useState<boolean | null>(null)
  const corner = (el: ElementInfo, property: string) => el.properties[property] || '0px'
  const values = CORNERS.map(([property]) => commonValue(selection, (el) => corner(el, property)))
  const uniform = values[0] && values.every((v) => v === values[0]) ? values[0] : null
  const expanded =
    individual ?? selection.some((el) => CORNERS.some(([p]) => corner(el, p) !== corner(el, CORNERS[0][0])))
  function commit(property: string, draft: string) {
    const value = cssInput(property, draft)
    if (value === undefined) return false
    apply({ [property]: value })
    return true
  }
  return (
    <PropertySection
      title={t('inspector.sectionRadius')}
      alignRows={alignRows}
      action={
        <PropertyAction
          label={t('inspector.individualRadius')}
          Icon={SquareDashedIcon}
          pressed={expanded}
          onClick={() => setIndividual(!expanded)}
        />
      }
    >
      {expanded ? (
        <div className="grid grid-cols-2 gap-1.5">
          {CORNERS.map(([property, label], i) => (
            <LengthField
              key={property}
              label={t(label)}
              value={values[i] ?? null}
              placeholder={t('inspector.mixed')}
              onCommit={(draft) => commit(property, draft)}
            />
          ))}
        </div>
      ) : uniform && !/^[-\d.]+px$/.test(uniform) && !token ? (
        <LengthField
          label={t('inspector.cornerRadius')}
          value={uniform}
          onCommit={(draft) => commit('border-radius', draft)}
        />
      ) : (
        <div className={uniform && !token ? 'grid grid-cols-[minmax(0,1fr)_80px] items-center gap-2' : 'flex'}>
          {uniform && !token && (
            <RadiusSlider value={parseFloat(uniform)} onChange={(value) => apply({ 'border-radius': `${value}px` })} />
          )}
          <NumberField
            label={t('inspector.cornerRadius')}
            value={uniform && /^[-\d.]+px$/.test(uniform) ? parseFloat(uniform) : null}
            placeholder={t('inspector.mixed')}
            prefix={<RadiusIcon size="rail" />}
            unit="px"
            token={token}
            trailing={trailing}
            onCommit={(value) => apply({ 'border-radius': `${value}px` })}
            onTextCommit={(draft) => commit('border-radius', draft)}
          />
        </div>
      )}
    </PropertySection>
  )
}

function RadiusSlider({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  const t = useT()
  const scrub = useContext(PropertyScrubContext)
  const pending = useRef<typeof scrub>(null)
  useEffect(() => () => pending.current?.onEnd(true), [])
  function finish(cancel: boolean) {
    pending.current?.onEnd(cancel)
    pending.current = null
  }
  return (
    <Input
      type="range"
      variant="bare"
      inputSize="auto"
      aria-label={t('inspector.adjustRadius')}
      min={0}
      max={100}
      value={Math.round(value)}
      className="h-4 w-full min-w-0 cursor-ew-resize accent-ink focus-visible:rounded-full focus-visible:outline-2 focus-visible:outline-brand"
      onPointerDown={(event) => {
        if (event.button !== 0) return
        pending.current = scrub
        scrub?.onStart()
      }}
      onPointerUp={() => finish(false)}
      onPointerCancel={() => finish(true)}
      onBlur={() => finish(false)}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !pending.current) return
        event.stopPropagation()
        finish(true)
      }}
      onChange={(event) => onChange(event.currentTarget.valueAsNumber)}
    />
  )
}

export const LINE_STYLES = ['solid', 'dashed', 'dotted', 'double', 'groove', 'ridge', 'inset', 'outset']

export function OutlineControls({ selection, apply }: Controls) {
  const t = useT()
  const active = selection.some((el) => el.properties['outline-style'] !== 'none')
  const read = (property: string) =>
    commonValue(selection, (el) => el.inline[property] || el.properties[property] || '')
  const color = read('outline-color')
  const style = read('outline-style')
  return (
    <PropertySection
      title={t('inspector.sectionOutline')}
      action={
        <PropertyAction
          label={t(active ? 'inspector.removeOutline' : 'inspector.addOutline')}
          Icon={active ? MinusIcon : PlusIcon}
          onClick={() => apply(active ? { 'outline-style': 'none' } : { outline: '1px solid #000000' })}
        />
      }
    >
      {active && (
        <>
          <PropertyRow label={t('inspector.rowColor')}>
            <ColorField
              label={t('inspector.outlineColor')}
              value={rgbToHex(color ?? '')}
              mixed={color === null}
              commitPickerOnChange
              onCommit={(value) => apply({ 'outline-color': value })}
            />
            <SelectField
              label={t('inspector.outlineStyle')}
              value={style}
              placeholder={t('inspector.mixed')}
              options={[...new Set([...LINE_STYLES, style || 'none'])].map((value) => ({ value, label: value }))}
              onChange={(value) => apply({ 'outline-style': value })}
            />
          </PropertyRow>
          {(
            [
              ['outline-width', 'inspector.outlineWidth', 0],
              ['outline-offset', 'inspector.outlineOffset', -Infinity],
            ] as const
          ).map(([property, key, min]) => (
            <PropertyRow key={property} label={t(key)}>
              <LengthField
                label={t(key)}
                value={read(property)}
                placeholder={t('inspector.mixed')}
                min={min}
                onCommit={(draft) => {
                  const value = cssInput(property, draft)
                  if (value === undefined) return false
                  apply({ [property]: value })
                  return true
                }}
              />
            </PropertyRow>
          ))}
        </>
      )}
    </PropertySection>
  )
}

function shadowParts(value: string) {
  const words = splitCssWords(value)
  const color = words.find((word) => CSS.supports('color', word)) ?? 'currentcolor'
  const lengths = words.filter((word) => word !== color && word !== 'inset')
  if (lengths.length < 2 || lengths.length > 4) return null
  return { color, lengths, inset: words.includes('inset') }
}

export function ShadowControls({
  selection,
  apply,
  inset = false,
  text = false,
}: Controls & { inset?: boolean; text?: boolean }) {
  const t = useT()
  const property = text ? 'text-shadow' : 'box-shadow'
  const layers = (el: ElementInfo) => authoredList(el.inline[property], el.properties[property])
  const indexes = (el: ElementInfo) =>
    cssList(el.properties[property]).flatMap((value, i) =>
      splitCssWords(value).includes('inset') === inset ? [i] : [],
    )
  const count = commonValue(selection, (el) => indexes(el).length)
  function applyList(transform: (values: string[], indexes: number[], el: ElementInfo) => string[]) {
    apply((el) => ({ [property]: transform(layers(el), indexes(el), el).join(', ') || 'none' }))
  }
  function edit(n: number, change: (parts: NonNullable<ReturnType<typeof shadowParts>>) => void) {
    applyList((values, at, el) => {
      const index = at[n]
      if (index === undefined) return values
      const parts = shadowParts(values[index]!) ?? shadowParts(cssList(el.properties[property])[index] ?? '')
      if (!parts) return values
      change(parts)
      const next = [...(inset ? ['inset'] : []), ...parts.lengths, parts.color].join(' ')
      if (CSS.supports(property, next)) values[index] = next
      return values
    })
  }
  return (
    <PropertySection
      title={t(inset ? 'inspector.sectionInnerShadow' : 'inspector.sectionShadow')}
      action={
        <PropertyAction
          label={t(inset ? 'inspector.addInnerShadow' : 'inspector.addShadow')}
          Icon={PlusIcon}
          onClick={() => applyList((values) => [`${inset ? 'inset ' : ''}0px 4px 12px rgb(0 0 0 / 0.25)`, ...values])}
        />
      }
    >
      {count === null && (
        <TextField
          label={t('inspector.shadowCss')}
          value=""
          mixed
          placeholder={t('inspector.mixed')}
          onCommit={(draft) => {
            const value = draft.trim()
            if (value && !CSS.supports(property, value)) return false
            const supplied = cssList(value)
            if (supplied.some((entry) => splitCssWords(entry).includes('inset') !== inset)) return false
            applyList((values, at) => [...supplied, ...values.filter((_, i) => !at.includes(i))])
            return true
          }}
        />
      )}
      {Array.from({ length: count ?? 0 }, (_, n) => {
        const read = (el: ElementInfo, computed = false) => {
          const index = indexes(el)[n]!
          const fallback = cssList(el.properties[property])[index] ?? ''
          return shadowParts(computed ? fallback : (layers(el)[index] ?? '')) ?? shadowParts(fallback)
        }
        const color = commonValue(selection, (el) => read(el, true)?.color ?? '')
        const shadowColor = color ? parseColor(color)?.color : null
        const alpha = commonValue(
          selection,
          (el) => Math.round(colorAlpha(read(el, true)?.color ?? 'transparent') * 1000) / 10,
        )
        const label = t('inspector.shadowN', { n: n + 1 })
        return (
          <div key={n} className="mt-1.5 space-y-1.5 rounded-row border border-line-soft p-1.5">
            <div className="flex items-center justify-between text-caption text-ink-soft">
              {label}
              <StackButtons
                label={label}
                index={n}
                count={count!}
                move={(step) =>
                  applyList((values, at) => {
                    const a = at[n]!
                    const b = at[n + step]!
                    ;[values[a], values[b]] = [values[b]!, values[a]!]
                    return values
                  })
                }
                remove={() => applyList((values, at) => values.filter((_, i) => i !== at[n]))}
              />
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {(['inspector.shadowX', 'inspector.shadowY', 'inspector.shadowBlur', 'inspector.shadowSpread'] as const)
                .slice(0, text ? 3 : 4)
                .map((key, i) => (
                  <LengthField
                    key={key}
                    label={t(key)}
                    value={commonValue(selection, (el) => read(el)?.lengths[i] ?? '0px')}
                    placeholder={t('inspector.mixed')}
                    min={i === 2 ? 0 : -Infinity}
                    onCommit={(input) => {
                      const value = cssInput('left', input)
                      if (value === undefined) return false
                      const length = value ?? '0px'
                      if (!CSS.supports(property, i === 2 ? `0 0 ${length} black` : `0 ${length} black`)) return false
                      edit(n, (parts) => {
                        while (parts.lengths.length <= i) parts.lengths.push('0px')
                        parts.lengths[i] = length
                      })
                      return true
                    }}
                  />
                ))}
            </div>
            <div className="grid grid-cols-[minmax(0,1fr)_62px] gap-1.5">
              <ColorField
                label={t('inspector.shadowColor')}
                value={shadowColor ? `#${toHexDigits(shadowColor).toLowerCase()}` : null}
                mixed={color === null}
                commitPickerOnChange
                onCommit={(value) =>
                  edit(n, (parts) => {
                    parts.color = value ? colorWithAlpha(value, colorAlpha(parts.color)) : 'currentcolor'
                  })
                }
              />
              <NumberField
                label={t('inspector.shadowOpacity')}
                value={alpha}
                unit="%"
                max={100}
                placeholder={t('inspector.mixed')}
                onCommit={(value) =>
                  edit(n, (parts) => {
                    parts.color = colorWithAlpha(parts.color, value / 100)
                  })
                }
              />
            </div>
          </div>
        )
      })}
    </PropertySection>
  )
}

const FILTERS = [
  ['blur', 'inspector.filterBlur', '4px', 'px'],
  ['brightness', 'inspector.filterBrightness', '110%', '%'],
  ['contrast', 'inspector.filterContrast', '110%', '%'],
  ['grayscale', 'inspector.filterGrayscale', '100%', '%'],
  ['invert', 'inspector.filterInvert', '100%', '%'],
  ['saturate', 'inspector.filterSaturate', '120%', '%'],
  ['sepia', 'inspector.filterSepia', '100%', '%'],
  ['hue-rotate', 'inspector.filterHue', '30deg', 'deg'],
  ['opacity', 'inspector.filterOpacity', '80%', '%'],
] as const satisfies ReadonlyArray<readonly [string, PlainMessageKey, string, string]>

function filterList(value: string | undefined) {
  return value && value !== 'none' ? splitCssWords(value) : []
}

export function FilterControls({ selection, apply }: Controls) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const read = (el: ElementInfo) => {
    const computed = filterList(el.properties.filter)
    const inline = filterList(el.inline.filter)
    return inline.length === computed.length ? inline : computed
  }
  const length = commonValue(selection, (el) => read(el).length)
  const applyList = (transform: (values: string[]) => string[]) =>
    apply((el) => ({ filter: transform(read(el)).join(' ') || 'none' }))
  function replace(i: number, value: string) {
    applyList((values) => values.map((original, n) => (n === i ? value : original)))
  }
  return (
    <PropertySection
      title={t('inspector.sectionFilters')}
      action={
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="bare"
              size="icon-sm"
              className="size-5 rounded-tag text-ink-faint"
              aria-label={t('inspector.addFilter')}
              title={t('inspector.addFilter')}
            >
              <PlusIcon size="rail" />
            </Button>
          </PopoverTrigger>
          <PopoverContent side="left" align="start" className="grid w-44 p-1.5">
            {FILTERS.map(([name, label, start]) => (
              <Button
                key={name}
                variant="bare"
                size="sm"
                className="justify-start"
                onClick={() => {
                  applyList((values) => [...values, `${name}(${start})`])
                  setOpen(false)
                }}
              >
                {t(label)}
              </Button>
            ))}
          </PopoverContent>
        </Popover>
      }
    >
      {length === null && (
        <TextField
          label={t('inspector.filterCss')}
          value=""
          mixed
          placeholder={t('inspector.mixed')}
          onCommit={(draft) => {
            const value = draft.trim()
            if (value && !CSS.supports('filter', value)) return false
            apply({ filter: value || 'none' })
            return true
          }}
        />
      )}
      {Array.from({ length: length ?? 0 }, (_, i) => {
        const name = commonValue(selection, (el) => read(el)[i]?.split('(')[0])
        const known = FILTERS.find(([key]) => key === name)
        const label = known ? t(known[1]) : t('inspector.filterN', { n: i + 1 })
        const value = commonValue(selection, (el) => {
          const filter = read(el)[i] ?? ''
          return known ? filter.slice(known[0].length + 1, -1) : filter
        })
        return (
          <div key={i} className="mt-1.5 flex gap-1">
            <TextField
              label={label}
              value={value ?? ''}
              mixed={value === null}
              placeholder={t('inspector.mixed')}
              onCommit={(input) => {
                const draft = input.trim()
                const number = /^[-+]?(?:\d+\.?\d*|\.\d+)$/.test(draft)
                const next = known ? `${known[0]}(${draft}${number ? known[3] : ''})` : draft
                if (!draft) {
                  applyList((values) => values.filter((_, n) => n !== i))
                  return true
                }
                if (!CSS.supports('filter', next) || filterList(next).length !== 1) return false
                replace(i, next)
                return true
              }}
            />
            <StackButtons
              label={label}
              index={i}
              count={length!}
              move={(step) => applyList((values) => moveListItem(values, i, step))}
              remove={() => applyList((values) => values.filter((_, n) => n !== i))}
            />
          </div>
        )
      })}
    </PropertySection>
  )
}
