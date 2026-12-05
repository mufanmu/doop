import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import type { CanvasMeta } from '../../shared/types'
import { useT } from '../lib/i18n'
import { timeAgo } from '../lib/time'
import { FrameThumb } from './FramePreview'
import { Popover, PopoverAnchor, PopoverContent } from './ui/popover'
import { Pressable } from './ui/pressable'
import { SearchField } from './ui/search-field'

const MAX_RESULTS = 8

export function LocalFileSearch({
  files,
  onOpen,
}: {
  files: readonly CanvasMeta[]
  onOpen: (file: CanvasMeta) => void
}) {
  const t = useT()
  const input = useRef<HTMLInputElement>(null)
  const anchor = useRef<HTMLDivElement>(null)
  const listId = useId()
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState(false)
  const [cursor, setCursor] = useState(0)
  const search = query.trim().toLocaleLowerCase()
  const results = files.filter((file) => file.name.toLocaleLowerCase().includes(search)).slice(0, MAX_RESULTS)
  const active = Math.min(cursor, results.length - 1)
  const optionId = (i: number) => `${listId}-${i}`

  useEffect(() => {
    function onShortcut(e: globalThis.KeyboardEvent) {
      if (e.key.toLowerCase() !== 'k' || !(e.metaKey || e.ctrlKey)) return
      e.preventDefault()
      input.current?.focus()
      input.current?.select()
      setExpanded(true)
    }
    window.addEventListener('keydown', onShortcut)
    return () => window.removeEventListener('keydown', onShortcut)
  }, [])

  function openFile(file: CanvasMeta) {
    setExpanded(false)
    setQuery('')
    onOpen(file)
  }

  function navigateResults(e: KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Escape' && expanded) {
      e.preventDefault()
      setExpanded(false)
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!expanded) setExpanded(true)
      else setCursor(Math.max(0, Math.min(results.length - 1, active + (e.key === 'ArrowDown' ? 1 : -1))))
    } else if (e.key === 'Enter' && expanded && results[active]) {
      e.preventDefault()
      openFile(results[active])
    }
  }

  return (
    <Popover open={expanded} onOpenChange={setExpanded}>
      <PopoverAnchor asChild>
        <div ref={anchor} data-local-file-search>
          <SearchField
            ref={input}
            type="search"
            placeholder={t('personal.searchFiles')}
            aria-label={t('personal.searchFiles')}
            role="combobox"
            autoComplete="off"
            aria-autocomplete="list"
            aria-expanded={expanded}
            aria-controls={expanded ? listId : undefined}
            aria-activedescendant={expanded && active >= 0 ? optionId(active) : undefined}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setCursor(0)
              setExpanded(true)
            }}
            onFocus={() => setExpanded(true)}
            onClick={() => setExpanded(true)}
            onKeyDown={navigateResults}
          />
        </div>
      </PopoverAnchor>
      <PopoverContent
        data-local-file-search-results
        align="start"
        sideOffset={10}
        className="w-[min(300px,calc(100vw-24px))] p-1"
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => e.preventDefault()}
        onInteractOutside={(e) => {
          if (anchor.current?.contains(e.target as Node)) e.preventDefault()
        }}
      >
        <div id={listId} role="listbox" aria-label={t('rail.results')}>
          {results.map((file, i) => (
            <Pressable
              id={optionId(i)}
              key={file.id}
              role="option"
              aria-selected={i === active}
              tabIndex={-1}
              onMouseEnter={() => setCursor(i)}
              onClick={() => openFile(file)}
              className="flex min-h-12 items-center gap-2 rounded-row px-2 text-left hover:bg-paper-deep aria-selected:bg-paper-deep"
            >
              <FrameThumb frameId={file.previewFrameId} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-label">{file.name}</span>
                <span className="block truncate text-caption text-ink-faint">
                  {t('rail.edited', { time: timeAgo(file.updatedAt) })}
                </span>
              </span>
            </Pressable>
          ))}
        </div>
        {results.length === 0 && (
          <p role="status" className="px-3 py-4 text-label text-ink-soft">
            {t('personal.noMatchingFiles')}
          </p>
        )}
      </PopoverContent>
    </Popover>
  )
}
