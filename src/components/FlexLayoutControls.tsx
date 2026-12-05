import { useId, useState, type ReactNode } from 'react'
import type { ElementInfo, StylePatch } from '../lib/frameBridge'
import { commonValue } from '../lib/cssValues'
import { flexAlignmentAt, flexAlignmentValues, flexAxes, reorientFlexAlignment } from '../lib/flexLayout'
import { cssInput } from '../lib/objectProperties'
import { isPersonalLocal } from '../lib/personalLocal'
import { cn } from '../lib/utils'
import { useT, type PlainMessageKey } from '../lib/i18n'
import { Button } from './ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from './ui/dropdown-menu'
import { Input } from './ui/input'
import { Pressable } from './ui/pressable'
import {
  ArrowDownIcon,
  ArrowRightIcon,
  ColumnGapIcon,
  FlipHorizontal2Icon,
  HorizontalPaddingIcon,
  RowGapIcon,
  SlidersIcon,
  SquareDashedIcon,
  VerticalPaddingIcon,
  WrapTextIcon,
} from './ui/icons'
import { LengthField, NumberField, PropertyRow, PropertySection, SelectField } from './ui/property-field'
import { Segmented, SegmentedItem } from './ui/segmented'

const control = 'h-[26px] min-h-0 rounded-row bg-sub p-0 text-ink-soft'
const caption = 'mb-1 text-caption text-ink-faint'
const compactColumns = 'grid grid-cols-[minmax(0,112px)_minmax(0,1fr)] gap-2'
// The 24px action uses 4px of the panel's right padding, leaving equal input columns.
const compactActions = 'grid grid-cols-[minmax(0,1fr)_20px] gap-x-1'
const spacing = [
  ['fixed', 'inspector.spacingFixed'],
  ['space-between', 'inspector.spacingBetween'],
  ['space-around', 'inspector.spacingAround'],
  ['space-evenly', 'inspector.spacingEvenly'],
] as const satisfies readonly (readonly [string, PlainMessageKey])[]
const crossAlignments: { value: string; label: PlainMessageKey }[] = [
  { value: 'flex-start', label: 'inspector.crossStart' },
  { value: 'center', label: 'inspector.crossCenter' },
  { value: 'flex-end', label: 'inspector.crossEnd' },
  { value: 'stretch', label: 'inspector.crossStretch' },
  { value: 'baseline', label: 'inspector.crossBaseline' },
]
const PADDING_SIDES = [
  ['top', 'inspector.paddingTop'],
  ['right', 'inspector.paddingRight'],
  ['bottom', 'inspector.paddingBottom'],
  ['left', 'inspector.paddingLeft'],
] as const satisfies readonly (readonly [string, PlainMessageKey])[]
const VERTICAL: PlainMessageKey[] = ['inspector.vTop', 'inspector.vMiddle', 'inspector.vBottom']
const HORIZONTAL: PlainMessageKey[] = ['inspector.hLeft', 'inspector.hCenter', 'inspector.hRight']

export function PaddingControls({
  selection,
  apply,
  compact = false,
}: {
  selection: ElementInfo[]
  apply: (styles: StylePatch) => void
  compact?: boolean
}) {
  const t = useT()
  const [expanded, setExpanded] = useState(false)
  const [top, right, bottom, left] = [0, 1, 2, 3].map((index) =>
    commonValue(selection, (el) => el.padding[index] ?? null),
  )
  function set(sides: string[], draft: string) {
    const value = cssInput('padding-top', draft)
    if (value === undefined) return false
    apply(Object.fromEntries(sides.map((side) => [`padding-${side}`, value])))
    return true
  }
  const toggle = (
    <Button
      variant="bare"
      size="icon-sm"
      className={cn('rounded-tag text-ink-faint', compact ? 'size-6' : 'size-5')}
      aria-label={t('inspector.individualPadding')}
      title={t('inspector.individualPaddingTitle')}
      aria-expanded={expanded}
      aria-pressed={expanded}
      onClick={() => setExpanded(!expanded)}
    >
      <SquareDashedIcon size="rail" />
    </Button>
  )
  const vertical = (
    <NumberField
      label={t('inspector.verticalPadding')}
      prefix={<VerticalPaddingIcon size="rail" />}
      value={top === bottom ? (top ?? null) : null}
      placeholder={t('inspector.mixed')}
      unit="px"
      onCommit={(value) =>
        apply({ 'padding-top': `${Math.max(0, value)}px`, 'padding-bottom': `${Math.max(0, value)}px` })
      }
      onTextCommit={(draft) => set(['top', 'bottom'], draft)}
    />
  )
  const horizontal = (
    <NumberField
      label={t('inspector.horizontalPadding')}
      prefix={<HorizontalPaddingIcon size="rail" />}
      value={left === right ? (left ?? null) : null}
      placeholder={t('inspector.mixed')}
      unit="px"
      onCommit={(value) =>
        apply({ 'padding-left': `${Math.max(0, value)}px`, 'padding-right': `${Math.max(0, value)}px` })
      }
      onTextCommit={(draft) => set(['left', 'right'], draft)}
    />
  )
  if (compact && !expanded) {
    return (
      <div className={cn(compactColumns, 'mt-2')}>
        {horizontal}
        <div className={compactActions}>
          {vertical}
          {toggle}
        </div>
      </div>
    )
  }

  return (
    <div className="mt-2">
      <div className="mb-1 flex items-center justify-between">
        <span className="text-caption text-ink-faint">{t('inspector.padding')}</span>
        {toggle}
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        {expanded ? (
          PADDING_SIDES.map(([side, label], index) => (
            <NumberField
              key={side}
              label={t(label)}
              prefix={side[0]!.toUpperCase()}
              value={commonValue(selection, (el) => el.padding[index] ?? null)}
              placeholder={t('inspector.mixed')}
              unit="px"
              onCommit={(value) => apply({ [`padding-${side}`]: `${Math.max(0, value)}px` })}
              onTextCommit={(draft) => set([side], draft)}
            />
          ))
        ) : (
          <>
            {vertical}
            {horizontal}
          </>
        )}
      </div>
    </div>
  )
}

export function FlexLayoutControls({
  selection,
  apply,
  compact = false,
  children,
}: {
  selection: ElementInfo[]
  apply: (styles: StylePatch | ((el: ElementInfo) => StylePatch)) => void
  compact?: boolean
  children?: ReactNode
}) {
  const t = useT()
  const spacingName = useId()
  const common = <V,>(read: (el: ElementInfo) => V) => commonValue(selection, read)
  const column = common((el) => el.flexDirection.startsWith('column'))
  const reverse = common((el) => el.flexDirection.endsWith('-reverse'))
  const wrapping = common((el) => el.flexWrap !== 'nowrap')
  const distributed = common((el) => el.justifyContent.startsWith('space-'))
  const mode = common((el) => (el.justifyContent.startsWith('space-') ? el.justifyContent : 'fixed'))
  const readGap = (el: ElementInfo, axis: 'gap' | 'crossGap') => {
    const property = flexAxes(el)[axis]
    const value = el.inline[property] || el.properties[property]
    return !value || value === 'normal' ? '0px' : value
  }
  const gap = common((el) => readGap(el, 'gap'))
  const crossGap = common((el) => readGap(el, 'crossGap'))
  function changeGap(axis: 'gap' | 'crossGap', draft: string) {
    const value = cssInput('row-gap', draft)
    if (value === undefined) return false
    apply((el) => {
      const shared =
        isPersonalLocal() &&
        axis === 'gap' &&
        el.flexWrap === 'nowrap' &&
        readGap(el, 'gap') === readGap(el, 'crossGap')
      return { [shared ? 'gap' : flexAxes(el)[axis]]: value }
    })
    return true
  }
  const align = common((el) => flexAlignmentValues(el).align)
  const crossOptions = crossAlignments.map(({ value, label }) => ({ value, label: t(label) }))
  const keptKey = spacing.find(([value]) => value === mode)?.[1]
  const keptSpacing = keptKey ? t(keptKey).toLowerCase() : (mode?.replace('space-', 'space ') ?? '')

  const changeSpacing = (value: string) => apply({ 'justify-content': value === 'fixed' ? 'flex-start' : value })
  const wrapButton = (
    <Button
      variant="bare"
      size="icon-sm"
      className={cn('size-6 rounded-row text-ink-faint', wrapping && 'bg-paper-deep text-ink')}
      aria-label={t('inspector.wrapChildren')}
      title={common((el) => el.flexWrap) === 'wrap-reverse' ? t('inspector.wrapReverse') : t('inspector.wrapChildren')}
      aria-pressed={wrapping ?? 'mixed'}
      onClick={() => apply({ 'flex-wrap': wrapping ? 'nowrap' : 'wrap' })}
    >
      <WrapTextIcon size="rail" />
    </Button>
  )
  const rowDirection = { value: 'row', label: t('inspector.rowDirection'), Icon: ArrowRightIcon }
  const columnDirection = { value: 'column', label: t('inspector.columnDirection'), Icon: ArrowDownIcon }
  const directions = compact ? [columnDirection, rowDirection] : [rowDirection, columnDirection]
  const directionField = (
    <Segmented
      className={cn('min-w-0 flex-1 rounded-row bg-sub', compact ? 'relative -left-[0.5px] gap-0.5 p-px' : 'p-0.5')}
      aria-label={t('inspector.flexDirection')}
      value={column === null ? '' : column ? 'column' : 'row'}
      onValueChange={(value) =>
        apply((el) => {
          const direction = `${value}${el.flexDirection.endsWith('-reverse') ? '-reverse' : ''}`
          return {
            'flex-direction': direction,
            ...(isPersonalLocal() && reorientFlexAlignment(el, direction)),
          }
        })
      }
    >
      {directions.map(({ value, label, Icon }) => (
        <SegmentedItem
          key={value}
          value={value}
          aria-label={label}
          title={label}
          className="grid h-[22px] min-h-0 flex-1 place-items-center rounded-tag p-0 sm:flex-1"
        >
          <Icon size="rail" />
        </SegmentedItem>
      ))}
    </Segmented>
  )
  const reverseButton = (
    <Button
      variant="bare"
      size="icon-sm"
      className={cn(control, compact ? 'size-6' : 'w-[30px]', reverse && 'bg-paper-deep text-ink')}
      aria-label={t('inspector.reverseDirection')}
      title={t('inspector.reverseDirection')}
      aria-pressed={reverse ?? 'mixed'}
      onClick={() =>
        apply((el) => ({
          'flex-direction': `${el.flexDirection.startsWith('column') ? 'column' : 'row'}${reverse ? '' : '-reverse'}`,
        }))
      }
    >
      <FlipHorizontal2Icon size="rail" />
    </Button>
  )
  const alignmentGrid = (
    <div
      role="group"
      aria-label={t('inspector.flexAlignment')}
      className={cn('grid grid-cols-3 grid-rows-3 rounded-row bg-sub p-1', compact ? 'h-[88px] w-full' : 'size-[84px]')}
    >
      {[0, 1, 2].flatMap((y) =>
        [0, 1, 2].map((x) => {
          const active = common((el) => {
            const target = flexAlignmentAt(el, x, y)
            const { align, justify } = flexAlignmentValues(el)
            return align === target.align && (justify.startsWith('space-') || justify === target.justify)
          })
          const label = t('inspector.alignChildren', {
            vertical: t(VERTICAL[y]!),
            horizontal: t(HORIZONTAL[x]!),
          })
          return (
            <Pressable
              key={`${x}-${y}`}
              type="button"
              aria-label={label}
              aria-pressed={active ?? 'mixed'}
              title={distributed ? t('inspector.alignKeep', { label, spacing: keptSpacing }) : label}
              className="group grid place-items-center rounded-tag hover:bg-paper-deep focus-visible:outline-2 focus-visible:outline-ink"
              onClick={() =>
                apply((el): StylePatch => {
                  const target = flexAlignmentAt(el, x, y)
                  return {
                    'align-items': target.align,
                    ...(!el.justifyContent.startsWith('space-') && { 'justify-content': target.justify }),
                  }
                })
              }
            >
              <span
                className={cn(
                  'size-[3px] rounded-none bg-ink-faint group-hover:size-2',
                  active && 'size-2 rounded-tag bg-brand',
                )}
              />
            </Pressable>
          )
        }),
      )}
    </div>
  )
  const crossField = (
    <SelectField
      label={t('inspector.crossAxisAlignment')}
      value={align}
      placeholder={t('inspector.mixed')}
      options={
        !align || crossAlignments.some(({ value }) => value === align)
          ? crossOptions
          : [...crossOptions, { value: align, label: align }]
      }
      onChange={(value) => apply({ 'align-items': value })}
    />
  )
  const GapIcon = column ? RowGapIcon : ColumnGapIcon
  const gapField = (
    <LengthField
      label={t('inspector.gap')}
      prefix={compact ? <GapIcon size="rail" /> : undefined}
      value={gap}
      placeholder={t('inspector.mixed')}
      onCommit={(draft) => changeGap('gap', draft)}
    />
  )

  return (
    <PropertySection
      title={t('inspector.flexLayout')}
      action={compact ? undefined : wrapButton}
      headerClassName={compact ? 'mb-0 min-h-[19px]' : undefined}
    >
      {compact ? (
        <div className={compactColumns}>
          {alignmentGrid}
          <div className={cn(compactActions, 'grid-rows-[repeat(3,24px)] items-center gap-y-2')}>
            {directionField}
            {wrapButton}
            {gapField}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="bare"
                  size="icon-sm"
                  aria-label={t('inspector.flexSpacing')}
                  title={keptKey ? `${t('inspector.flexSpacing')} · ${t(keptKey)}` : t('inspector.flexSpacing')}
                  className={cn('size-6 rounded-row text-ink-faint', distributed && 'bg-paper-deep text-ink')}
                >
                  <SlidersIcon size="rail" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent side="left" align="start" onEscapeKeyDown={(event) => event.stopPropagation()}>
                <DropdownMenuRadioGroup value={mode ?? ''} onValueChange={changeSpacing}>
                  {spacing.map(([value, label]) => (
                    <DropdownMenuRadioItem key={value} value={value} aria-label={t(label)}>
                      {t(label)}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            {crossField}
            {reverseButton}
          </div>
        </div>
      ) : (
        <>
          <div className="flex gap-1.5">
            {directionField}
            {reverseButton}
          </div>
          <div className="mt-2 grid grid-cols-[84px_minmax(0,1fr)] gap-2">
            <div>
              <div className={caption}>{t('inspector.alignment')}</div>
              {alignmentGrid}
              <div className="mt-1.5 flex">{crossField}</div>
            </div>
            <div>
              <div className={caption}>{t('inspector.gap')}</div>
              <div role="radiogroup" aria-label={t('inspector.flexSpacing')} className="space-y-1">
                {spacing.map(([value, label]) => (
                  <div key={value} className="flex h-[26px] items-center gap-1.5">
                    <label className="flex min-w-0 cursor-pointer items-center gap-1.5 text-caption text-ink-soft">
                      <Input
                        variant="bare"
                        inputSize="auto"
                        type="radio"
                        className="size-3 shrink-0 accent-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
                        name={spacingName}
                        aria-label={t(label)}
                        checked={mode === value}
                        onChange={() => changeSpacing(value)}
                      />
                      {value !== 'fixed' && t(label)}
                    </label>
                    {value === 'fixed' && gapField}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </>
      )}
      {wrapping && (
        <PropertyRow label={t('inspector.lineGap')}>
          <LengthField
            label={t('inspector.lineGap')}
            value={crossGap}
            placeholder={t('inspector.mixed')}
            onCommit={(draft) => changeGap('crossGap', draft)}
          />
        </PropertyRow>
      )}
      <PaddingControls selection={selection} apply={apply} compact={compact} />
      {children}
    </PropertySection>
  )
}
