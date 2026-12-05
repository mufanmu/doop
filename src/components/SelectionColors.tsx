import { useEffect, useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import type { SelectionColor, SelectionColorEdit } from '../frame-runtime/selectionColors'
import { onFrameChange, requestFrame } from '../lib/frameBridge'
import { recordCanvasStyleBatch } from '../lib/history'
import { useT } from '../lib/i18n'
import { useStore } from '../lib/store'
import { ColorField, PropertySection, TextField } from './ui/property-field'

export type SelectionColorTarget = { frameId: string; selector: string }

export function SelectionColors({ picks }: { picks: SelectionColorTarget[] }) {
  const t = useT()
  const scope = JSON.stringify(picks)
  const frames = useMemo(() => {
    const targets = new Map<string, string[]>()
    for (const { frameId, selector } of JSON.parse(scope) as SelectionColorTarget[])
      targets.set(frameId, [...(targets.get(frameId) ?? []), selector])
    return [...targets]
  }, [scope])
  const documents = useStore(
    useShallow((s) => frames.map(([id]) => s.canvas?.frames.find((frame) => frame.id === id && !frame.locked)?.html)),
  )
  const [read, setRead] = useState<{ scope: string; colors: SelectionColor[] } | null>(null)
  const multiple = picks.length > 1

  useEffect(() => {
    let timer: number | undefined
    let request = 0
    const active = frames.filter((_, index) => documents[index] !== undefined)
    const refresh = () => {
      const ticket = ++request
      window.clearTimeout(timer)
      timer = window.setTimeout(async () => {
        const replies = await Promise.all(
          active.map(([id, selectors]) => requestFrame(id, 'doop:selection-colors', { selectors, multiple })),
        )
        if (request !== ticket) return
        const colors = new Map<string, SelectionColor>()
        for (const reply of replies)
          for (const color of reply?.colors ?? []) {
            const previous = colors.get(color.key)
            colors.set(color.key, previous ? { ...color, count: color.count + previous.count } : color)
          }
        setRead({ scope, colors: [...colors.values()].sort((a, b) => b.count - a.count || a.hex.localeCompare(b.hex)) })
      }, 90)
    }
    refresh()
    const listeners = frames.map(([id]) => onFrameChange(id, refresh))
    return () => {
      request++
      window.clearTimeout(timer)
      listeners.forEach((off) => off())
    }
  }, [documents, frames, multiple, scope])

  function replace(edit: SelectionColorEdit) {
    void recordCanvasStyleBatch(async (batch) => {
      const live = useStore.getState().canvas?.frames
      await Promise.all(
        frames.map(async ([id, selectors]) => {
          if (!live?.some((frame) => frame.id === id && !frame.locked)) return
          await requestFrame(id, 'doop:selection-colors', { selectors, multiple, edit, batch })
          // The private save and the result are delivered on different channels.
          await requestFrame(id, 'doop:settle', {})
        }),
      )
    }).catch(console.error)
  }

  if (read?.scope !== scope || !read.colors.length) return null
  return (
    <PropertySection title={t('inspector.selectionColors')}>
      <div className="grid gap-2">
        {read.colors.map(({ key, hex, opacity, count }) => (
          <div key={key} className="grid grid-cols-[minmax(0,1fr)_4rem_1.25rem] items-center gap-2">
            <ColorField
              label={t('inspector.selectionColorLabel', { color: hex.toUpperCase() })}
              value={hex}
              commitPickerOnChange
              onCommit={(value) => value && replace({ key, hex: value })}
            />
            <TextField
              label={t('inspector.selectionColorOpacity', { color: hex.toUpperCase() })}
              value={`${Math.round(opacity * 10000) / 100}%`}
              onCommit={(value) => {
                if (!/^\d+(?:\.\d+)?%?$/.test(value.trim())) return false
                const next = parseFloat(value) / 100
                if (next !== opacity) replace({ key, opacity: next })
                return true
              }}
            />
            <span className="text-right text-caption tabular-nums text-ink-faint">{count}</span>
          </div>
        ))}
      </div>
    </PropertySection>
  )
}
