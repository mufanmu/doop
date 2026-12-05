import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from 'react'

import { cn } from '@/lib/utils'
import { useT } from '@/lib/i18n'
import { useValueScrub } from '@/hooks/use-value-scrub'
import { slidePosition, useValueSlide } from '@/hooks/use-value-slide'
import { ChevronDownIcon, UnlinkIcon } from './icons'

/* The dense property controls of an inspector rail: a 26px row with a label
   column and one or more 26px fields, each carrying a faint unit at its
   right edge. Every field keeps a draft while it is being typed into and
   commits on blur or Enter; a new value from outside replaces the draft,
   unless keys have been typed into it since: the panel re-reads the layer
   once an edit is saved, a few hundred ms later, just when the next field
   is being typed into, and replacing the draft then lost the keys already
   typed. */

const fieldCls =
  'group relative flex h-[26px] min-h-[26px] min-w-0 flex-1 shrink-0 items-center gap-1 rounded-[7px] bg-sub px-2 font-mono text-[11px] text-ink focus-within:bg-surface focus-within:shadow-elevation-1-focus'
const unitCls = 'ml-auto flex-none font-sans text-[10.5px] text-ink-ghost'
const scrubUnitCls =
  'self-stretch content-center -mr-2 pr-2 pl-1 cursor-ew-resize touch-none select-none hover:text-ink'
/* a field's icon is its scrub handle, widened to the field's edge so it is easy to catch */
const scrubIconCls = 'self-stretch -ml-2 w-[22px] pl-2 cursor-ew-resize touch-none select-none hover:text-ink'

/** A field's whole text, selected (a triple-click, a tab into it) to be
 *  typed over, stays selected when a new value replaces it: setting an
 *  input's value drops the selection, and the keys typed next would land
 *  after the new value instead of replacing it. The returned `onSelect`
 *  tracks the selection; `onChange` forgets it, so a typed key is never
 *  selected and typed over by the next. */
function useWholeSelection(input: RefObject<HTMLInputElement | null>, text: string) {
  const whole = useRef(false)
  useLayoutEffect(() => {
    const el = input.current
    if (el && whole.current && el.ownerDocument.activeElement === el) el.select()
  }, [input, text])
  return {
    onSelect: (event: { currentTarget: HTMLInputElement }) => {
      const el = event.currentTarget
      whole.current = el.value !== '' && el.selectionStart === 0 && el.selectionEnd === el.value.length
    },
    onChange: () => {
      whole.current = false
    },
  }
}

/** The panel owns CSS snapshots and persistence; fields only own the gesture. */
export const PropertyScrubContext = createContext<{
  onStart: () => void
  onEnd: (cancel: boolean) => void
} | null>(null)

/** A read-only field in the same shell, for values the rail reports but does not edit. */
export function StaticField({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div data-property-field className={cn(fieldCls, 'text-ink-soft', className)}>
      {children}
    </div>
  )
}

export function FieldUnit({ children }: { children: ReactNode }) {
  return <span className={unitCls}>{children}</span>
}

export function PropertySection({
  title,
  action,
  alignRows = false,
  headerClassName,
  bodyClassName,
  children,
}: {
  title: string
  action?: ReactNode
  alignRows?: boolean
  headerClassName?: string
  bodyClassName?: string
  children?: ReactNode
}) {
  return (
    <section
      data-property-section
      data-aligned-rows={alignRows || undefined}
      className="border-b border-line-soft px-3 pt-[7px] pb-2.5 last:border-b-0"
    >
      <div
        className={cn(
          'flex items-center justify-between',
          alignRows ? 'mb-1 min-h-8' : 'mb-[5px] min-h-5',
          headerClassName,
        )}
      >
        <h3 className={cn('text-[12px] font-normal text-ink-soft', alignRows && 'leading-4')}>{title}</h3>
        {action}
      </div>
      {bodyClassName ? <div className={bodyClassName}>{children}</div> : children}
    </section>
  )
}

export function PropertyRow({
  label,
  children,
  fullWidth = false,
}: {
  label: string
  children: ReactNode
  fullWidth?: boolean
}) {
  return (
    <div data-property-row className="mt-1.5 grid min-h-[26px] grid-cols-[58px_1fr] items-center gap-1.5">
      <span className={fullWidth ? 'sr-only' : 'truncate text-[11.5px] text-ink-faint'} title={label}>
        {label}
      </span>
      <div className={cn('flex min-w-0 gap-1.5', fullWidth && 'col-span-full')}>{children}</div>
    </div>
  )
}

/** A design token the field's property is bound to (`var(--name)` inline):
 *  the field shows the name in place of the value, and a click detaches it. */
export interface FieldToken {
  name: string
  /** the resolved colour, for a swatch */
  swatch?: string
  onDetach: () => void
}

/** The bound token's name, read-only, and the broken-chain control that
 *  detaches the field from it. */
function TokenChip({ token }: { token: FieldToken }) {
  const t = useT()
  return (
    <>
      <span
        className="min-w-0 flex-1 truncate rounded-[4px] bg-paper-deep px-1 font-mono text-[10.5px] text-ink"
        title={t('inspector.tokenBound', { name: token.name })}
      >
        {token.name}
      </span>
      <button
        type="button"
        aria-label={t('inspector.tokenDetach', { name: token.name })}
        title={t('inspector.tokenDetach', { name: token.name })}
        className="ml-auto grid size-5 flex-none place-items-center rounded-[5px] text-ink-faint hover:bg-paper-deep hover:text-ink"
        onClick={token.onDetach}
      >
        <UnlinkIcon size={11} />
      </button>
    </>
  )
}

export function NumberField({
  label,
  value,
  unit: u,
  prefix,
  trailing,
  token,
  disabled,
  placeholder,
  className,
  onCommit,
  onTextCommit,
  min = 0,
  max = Infinity,
  step = 1,
  scrub: scrubbable = true,
  selectOnFocus = false,
  slider,
}: {
  label?: string
  value: number | null
  unit: string
  prefix?: ReactNode
  /** a control after the unit: the token menu */
  trailing?: ReactNode
  token?: FieldToken
  disabled?: boolean
  placeholder?: string
  className?: string
  onCommit: (v: number) => void
  /** Accept an explicit unit or clear the authored property. Returns false for an invalid draft. */
  onTextCommit?: (v: string) => boolean
  min?: number
  max?: number
  step?: number
  scrub?: boolean
  selectOnFocus?: boolean
  /** the field doubles as a slider over this range: press and drag across it
   *  to set the value by the pointer's place; a click still edits the text */
  slider?: readonly [number, number]
}) {
  const t = useT()
  const input = useRef<HTMLInputElement>(null)
  const shown = value === null ? '' : String(value)
  const [draft, setDraft] = useState(shown)
  /* keys typed since the field last committed or took up a value */
  const [typed, setTyped] = useState(false)
  const escape = useRef(false)
  const selection = useWholeSelection(input, draft)
  const [seen, setSeen] = useState({ value: shown, scrubbing: false })
  const scrubLifecycle = useContext(PropertyScrubContext)
  const scrub = useValueScrub({
    ...scrubLifecycle,
    value: draft,
    enabled: scrubbable && !disabled && draft.trim() !== '' && Number.isFinite(Number(draft)),
    min,
    max,
    onChange: (v) => {
      setTyped(false)
      setDraft(v)
      onCommit(Number(v))
    },
  })
  const slide = useValueSlide({
    ...scrubLifecycle,
    value: Number(draft),
    range: slider,
    enabled: !disabled && !token && draft.trim() !== '',
    onChange: (v) => {
      const next = Math.min(max, Math.max(min, v))
      setTyped(false)
      setDraft(String(next))
      onCommit(next)
    },
    onClick: () => {
      input.current?.focus()
      input.current?.select()
    },
  })
  const dragging = scrub.scrubbing || slide.sliding
  // A reply received during the drag still needs to replace the draft on
  // release, even when CSS constrained or rounded it back to the old value.
  if (seen.value !== shown || seen.scrubbing !== dragging) {
    setSeen({ value: shown, scrubbing: dragging })
    if (!dragging && !typed) setDraft(shown)
  }
  function commit() {
    setTyped(false)
    if (escape.current) {
      escape.current = false
      setDraft(shown)
      return
    }
    if (dragging) return
    const n = Number(draft)
    if (typed && onTextCommit && (!draft.trim() || !Number.isFinite(n))) {
      if (!onTextCommit(draft)) setDraft(shown)
    } else if (typed && draft.trim() !== '' && Number.isFinite(n) && n !== value) {
      const next = Math.min(max, Math.max(min, n))
      setDraft(String(next))
      onCommit(next)
    } else setDraft(shown)
  }
  const fill = slider ? slidePosition(Number(draft), slider) : 0
  /* the drag-to-adjust handle: the icon when the field has one, else the unit */
  const handle = scrub.canScrub
    ? {
        'data-scrub': true,
        title: t('inspector.scrubHint'),
        onPointerDown: scrub.onPointerDown,
        onClick: (e: MouseEvent) => e.preventDefault(),
      }
    : {}
  const iconHandle = !!prefix && !token
  return (
    <label
      data-property-field
      className={cn(
        fieldCls,
        /* the whole field slides until it is being typed into */
        slide.canSlide &&
          'overflow-hidden cursor-ew-resize focus-within:cursor-auto [&:hover:not(:focus-within)>[data-slide]]:opacity-100',
        disabled && 'opacity-50',
        className,
      )}
      onPointerDown={slide.onPointerDown}
    >
      {/* the value's place on the track: shown on hover, held through a drag,
          gone while the text is being typed into */}
      {slide.canSlide && (
        <span
          aria-hidden
          data-slide
          className={cn(
            'pointer-events-none absolute inset-0 transition-opacity duration-100',
            slide.sliding ? 'opacity-100' : 'opacity-0',
          )}
        >
          <span className="absolute inset-y-0 left-0 bg-ink/10" style={{ width: `${fill * 100}%` }} />
          <span
            className="absolute top-1/2 h-3.5 w-[3px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-[0_0_0_0.5px_rgba(0,0,0,.12),0_1px_2px_rgba(0,0,0,.25)]"
            style={{ left: `clamp(5px, ${fill * 100}%, calc(100% - 5px))` }}
          />
        </span>
      )}
      <span className="relative flex min-w-0 flex-1 items-baseline gap-1">
        {prefix && (
          <span
            className={cn(
              'grid w-3.5 flex-none place-items-center font-sans text-ink-faint',
              typeof prefix !== 'string' && 'self-center',
              iconHandle && scrub.canScrub && scrubIconCls,
            )}
            aria-hidden
            {...(iconHandle ? handle : {})}
          >
            {prefix}
          </span>
        )}
        {token ? (
          <TokenChip token={token} />
        ) : (
          <input
            ref={input}
            aria-label={label}
            disabled={disabled}
            placeholder={placeholder}
            className={cn(
              'w-full min-w-0 bg-transparent font-mono text-[length:inherit] text-ink outline-none placeholder:text-ink-faint',
              trailing && 'group-hover:pr-5',
              slide.canSlide && 'cursor-[inherit]',
            )}
            value={draft}
            inputMode={onTextCommit ? 'text' : 'decimal'}
            onFocus={selectOnFocus ? (e) => e.currentTarget.select() : undefined}
            onSelect={selection.onSelect}
            onChange={(e) => {
              selection.onChange()
              setTyped(true)
              setDraft(e.target.value)
            }}
            onBlur={commit}
            onKeyDown={(e) => {
              if (typed && e.key === 'Escape') {
                escape.current = true
                e.stopPropagation()
                e.currentTarget.blur()
              }
              if (!draft && onTextCommit && (e.key === 'Backspace' || e.key === 'Delete')) setTyped(true)
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
              if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                e.preventDefault()
                const n = Number(draft) || 0
                const offset = (e.key === 'ArrowUp' ? step : -step) * (e.shiftKey ? 10 : 1)
                const next = Math.min(max, Math.max(min, step === 1 ? n + offset : Number((n + offset).toFixed(10))))
                setTyped(false)
                setDraft(String(next))
                onCommit(next)
              }
            }}
          />
        )}
      </span>
      {!token && (u || !iconHandle) && (
        <span
          data-unit
          className={cn(unitCls, 'relative', !iconHandle && scrub.canScrub && scrubUnitCls)}
          {...(iconHandle ? {} : handle)}
        >
          {u}
        </span>
      )}
      {/* over the value's tail, left of the unit, so a scrub on the unit still finds it */}
      {trailing && (
        <span className={cn('absolute inset-y-0 flex items-center', u || !iconHandle ? 'right-7' : 'right-1')}>
          {trailing}
        </span>
      )}
    </label>
  )
}

const numericFieldValue = /^(-?(?:\d+\.?\d*|\.\d+))([a-z%]+)?$/

export function TextField({
  label,
  prefix,
  value,
  mixed = false,
  unit: u,
  placeholder,
  className,
  onCommit,
  scrub: scrubbable = false,
  min,
  step,
  selectOnFocus = false,
  disabled,
}: {
  label?: string
  prefix?: ReactNode
  value: string
  mixed?: boolean
  unit?: string
  placeholder?: string
  /** `font-sans` on a field holding prose rather than a value */
  className?: string
  onCommit: (v: string) => unknown
  scrub?: boolean
  min?: number
  step?: number
  selectOnFocus?: boolean
  disabled?: boolean
}) {
  const t = useT()
  const input = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState(value)
  const [typed, setTyped] = useState(false)
  const escape = useRef(false)
  const selection = useWholeSelection(input, draft)
  const [seen, setSeen] = useState({ value, scrubbing: false })
  const scrubLifecycle = useContext(PropertyScrubContext)
  const scrub = useValueScrub({
    ...scrubLifecycle,
    value: draft,
    enabled: scrubbable && !disabled,
    min,
    onChange: (v) => {
      setTyped(false)
      setDraft(v)
      onCommit(v)
    },
  })
  if (seen.value !== value || seen.scrubbing !== scrub.scrubbing) {
    setSeen({ value, scrubbing: scrub.scrubbing })
    if (!scrub.scrubbing && !typed) setDraft(value)
  }
  function commit() {
    setTyped(false)
    if (escape.current) {
      escape.current = false
      setDraft(value)
      return
    }
    if (scrub.scrubbing) return
    if (typed && (mixed || draft !== value)) {
      if (onCommit(draft) === false) setDraft(value)
    } else setDraft(value)
  }
  return (
    <label data-property-field className={cn(fieldCls, className)}>
      {prefix && (
        <span aria-hidden className="grid w-3.5 flex-none place-items-center text-ink-faint" title={label}>
          {prefix}
        </span>
      )}
      <input
        ref={input}
        aria-label={label}
        className="w-full min-w-0 bg-transparent font-[inherit] text-[length:inherit] text-ink outline-none placeholder:text-ink-faint disabled:opacity-50"
        value={draft}
        disabled={disabled}
        placeholder={placeholder}
        onFocus={selectOnFocus ? (e) => e.currentTarget.select() : undefined}
        onSelect={selection.onSelect}
        onChange={(e) => {
          selection.onChange()
          setTyped(true)
          setDraft(e.target.value)
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (typed && e.key === 'Escape') {
            escape.current = true
            e.stopPropagation()
            e.currentTarget.blur()
          }
          if (mixed && !draft && (e.key === 'Backspace' || e.key === 'Delete')) setTyped(true)
          if (e.key === 'Enter') e.currentTarget.blur()
          if (step !== undefined && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
            const match = numericFieldValue.exec(draft.trim())
            if (!match) return
            e.preventDefault()
            e.stopPropagation()
            const delta = (e.key === 'ArrowUp' ? step : -step) * (e.shiftKey ? 10 : 1)
            const value = Math.max(min ?? -Infinity, Number(match[1]) + delta)
            const next = `${Number(value.toFixed(10))}${match[2] ?? ''}`
            if (next !== draft && onCommit(next) !== false) {
              setTyped(false)
              setDraft(next)
            }
          }
        }}
      />
      {u && (
        <span
          data-unit
          data-scrub={scrub.canScrub || undefined}
          className={cn(unitCls, scrub.canScrub && scrubUnitCls)}
          title={scrub.canScrub ? t('inspector.scrubHint') : undefined}
          onPointerDown={scrub.onPointerDown}
          onClick={(e) => scrub.canScrub && e.preventDefault()}
        >
          {u}
        </span>
      )}
    </label>
  )
}

/** A CSS length keeps its unit while dragging; keywords remain editable text. */
export function LengthField({
  label,
  prefix,
  value,
  onCommit,
  placeholder,
  min = 0,
}: {
  label?: string
  prefix?: ReactNode
  value: string | null
  onCommit: (v: string) => void | boolean
  placeholder?: string
  min?: number
}) {
  const length = numericFieldValue.exec(value ?? '')
  const unit = length?.[2] ?? 'px'
  return (
    <TextField
      label={label}
      prefix={prefix}
      value={length?.[1] ?? value ?? ''}
      mixed={value === null}
      unit={unit}
      placeholder={placeholder}
      scrub
      min={min}
      onCommit={(v) => onCommit(/^-?(?:\d+\.?\d*|\.\d+)$/.test(v.trim()) ? `${v.trim()}${unit}` : v)}
    />
  )
}

export function SelectField<T extends string>({
  value,
  options,
  label,
  placeholder,
  className,
  disabled,
  prefix,
  trailing,
  onChange,
}: {
  disabled?: boolean
  /** null shows `placeholder` (a mixed value) until an option is picked */
  value: T | null
  /* consecutive options sharing a `group` render under one <optgroup> */
  options: { value: T; label: string; group?: string }[]
  label?: string
  placeholder?: string
  className?: string
  prefix?: ReactNode
  trailing?: ReactNode
  onChange: (v: T) => void
}) {
  const runs: { group?: string; options: typeof options }[] = []
  for (const o of options) {
    const last = runs.at(-1)
    if (last && last.group === o.group) last.options.push(o)
    else runs.push({ group: o.group, options: [o] })
  }
  const items = (list: typeof options) =>
    list.map((o) => (
      <option key={o.value} value={o.value}>
        {o.label}
      </option>
    ))
  return (
    <span data-property-field className={cn(fieldCls, 'relative font-sans text-[11.5px]', className)}>
      {prefix && (
        <span className="grid w-3.5 flex-none place-items-center text-ink-faint" aria-hidden>
          {prefix}
        </span>
      )}
      <select
        aria-label={label}
        className={cn(
          'w-full min-w-0 appearance-none bg-transparent pr-3 text-ink outline-none disabled:opacity-50',
          trailing && 'pr-8',
        )}
        value={value ?? ''}
        disabled={disabled}
        /* a native select only ever reports one of the options it was given */
        onChange={(e) => e.target.value !== '' && onChange(e.target.value as T)}
      >
        {value === null && (
          <option value="" disabled>
            {placeholder}
          </option>
        )}
        {runs.map((run, i) =>
          run.group ? (
            <optgroup key={`${run.group}-${i}`} label={run.group}>
              {items(run.options)}
            </optgroup>
          ) : (
            items(run.options)
          ),
        )}
      </select>
      <ChevronDownIcon width={10} height={10} className="pointer-events-none absolute right-[7px] text-ink-faint" />
      {trailing && <span className="absolute inset-y-0 right-5 flex items-center">{trailing}</span>}
    </span>
  )
}

/** Swatch + hex. Typing a hex or picking from the swatch commits; clearing
 *  the text removes the colour. */
export function ColorField({
  value,
  fallbackValue,
  label,
  mixed = false,
  selectOnFocus = false,
  commitPickerOnChange = false,
  placeholder,
  className,
  trailing,
  token,
  swatch,
  parseText,
  onPickerPreview,
  onCommit,
}: {
  value: string | null
  /** The effective color when the field has no override. Clearing restores it. */
  fallbackValue?: string
  label?: string
  mixed?: boolean
  selectOnFocus?: boolean
  commitPickerOnChange?: boolean
  /** shown for a null value in place of "none" (a mixed colour) */
  placeholder?: string
  className?: string
  /** a control after the hex: the token menu */
  trailing?: ReactNode
  token?: FieldToken
  /** A caller with a custom color picker can supply its swatch trigger. */
  swatch?: ReactNode
  /** Accept the custom picker's text syntax alongside the default hex field. */
  parseText?: (value: string) => string | null
  /** live picker color in commit-on-change mode, or null when the preview ends */
  onPickerPreview?: (color: string | null) => void
  onCommit: (v: string | null) => void
}) {
  const t = useT()
  const shown = value ?? fallbackValue ?? ''
  const pickerValue = shown || '#ffffff'
  const input = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState(shown)
  const [typed, setTyped] = useState(false)
  const selection = useWholeSelection(input, draft)
  const [seen, setSeen] = useState(shown)
  if (seen !== shown) {
    setSeen(shown)
    if (!typed) setDraft(shown)
  }
  function commit() {
    setTyped(false)
    if (!typed) {
      setDraft(shown)
      return
    }
    const v = draft.trim().toLowerCase()
    if (v === '') {
      setDraft(fallbackValue ?? '')
      if (value !== null || mixed) onCommit(null)
      return
    }
    const hex = v.startsWith('#') ? v : `#${v}`
    const color = parseText?.(v) ?? (/^#[0-9a-f]{6}$/.test(hex) ? hex : null)
    if (color && color !== shown) onCommit(color)
    else setDraft(shown)
  }
  const Field = swatch ? 'div' : 'label'
  return (
    <Field data-property-field className={cn(fieldCls, 'gap-1.5', className)}>
      {swatch ?? (
        <span className="relative size-3 flex-none overflow-hidden rounded-[3px] border border-line">
          <span
            className="absolute inset-0"
            style={{ background: token ? (token.swatch ?? 'transparent') : shown || 'transparent' }}
          />
          {!token && (
            <input
              key={commitPickerOnChange ? shown : undefined}
              type="color"
              aria-label={label ? t('inspector.pickLabel', { label: label.toLowerCase() }) : t('inspector.pickColour')}
              className="absolute -inset-1 cursor-pointer opacity-0"
              defaultValue={commitPickerOnChange ? pickerValue : undefined}
              value={commitPickerOnChange ? undefined : pickerValue}
              onInput={onPickerPreview && ((e) => onPickerPreview(e.currentTarget.value))}
              onBlur={
                onPickerPreview &&
                ((e) => {
                  // The native picker can fire change after the input has blurred.
                  if (e.currentTarget.value === pickerValue) onPickerPreview(null)
                })
              }
              onChange={commitPickerOnChange ? undefined : (e) => onCommit(e.currentTarget.value)}
              ref={(el) => {
                // A native change commits one pick after its stream of input events.
                if (el && commitPickerOnChange) {
                  el.onchange = () => {
                    onCommit(el.value)
                    onPickerPreview?.(null)
                  }
                }
              }}
            />
          )}
        </span>
      )}
      {token ? (
        <TokenChip token={token} />
      ) : (
        <input
          ref={input}
          aria-label={label}
          className={cn(
            'w-full min-w-0 bg-transparent font-mono text-[length:inherit] uppercase text-ink outline-none placeholder:normal-case placeholder:text-ink-faint',
            trailing && 'group-hover:pr-5',
          )}
          value={draft}
          placeholder={placeholder ?? t('inspector.colorNone')}
          onFocus={selectOnFocus ? (e) => e.currentTarget.select() : undefined}
          onSelect={selection.onSelect}
          onChange={(e) => {
            selection.onChange()
            setTyped(true)
            setDraft(e.target.value)
          }}
          onBlur={commit}
          onKeyDown={(e) => {
            if (mixed && !draft && (e.key === 'Backspace' || e.key === 'Delete')) setTyped(true)
            if (e.key === 'Enter') e.currentTarget.blur()
          }}
        />
      )}
      {trailing && (
        <span className={cn('absolute inset-y-0 flex items-center', token ? 'right-7' : 'right-1')}>{trailing}</span>
      )}
    </Field>
  )
}
