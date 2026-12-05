import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { canEditOpenCanvas, useStore, type PanelTab } from '../lib/store'
import { useOpenThreadCount } from '../lib/comments'
import { codexChatKey, useCodexChat } from '../lib/codexChat'
import { authClient } from '../lib/auth'
import { useT } from '../lib/i18n'
import { isPersonalLocal } from '../lib/personalLocal'
import { ActivityPanel } from './ActivityPanel'
import { Button } from './ui/button'
import { BookOpenIcon, CommentIcon, PulseIcon, SparkIcon } from './ui/icons'
import { Toolbar, ToolbarControl, ToolbarDot } from './ui/toolbar'

type Size = { width: number; height: number }
type Axis = keyof Size | 'both'

const SIZE_KEY = 'doop:canvas-activity-size'
const DEFAULT_SIZE = { width: 352, height: 448 }
export const PERSONAL_ACTIVITY_WIDTH = 380
const PERSONAL_DEFAULT_SIZE = { width: PERSONAL_ACTIVITY_WIDTH, height: 320 }
const MIN_SIZE = { width: 272, height: 284 }
const MAX_WIDTH = 640
const KEY_STEP = 16

function readSize(personal: boolean): Size {
  try {
    const saved: Partial<Size> | null = JSON.parse(localStorage.getItem(SIZE_KEY) ?? 'null')
    if (saved && Number.isFinite(saved.width) && Number.isFinite(saved.height)) {
      return { width: saved.width!, height: saved.height! }
    }
  } catch {
    /* The panel can still be resized without saved preferences. */
  }
  return personal ? PERSONAL_DEFAULT_SIZE : DEFAULT_SIZE
}

function fit(size: Size, min: Size, max: Size): Size {
  return {
    width: Math.round(Math.max(min.width, Math.min(size.width, max.width))),
    height: Math.round(Math.max(min.height, Math.min(size.height, max.height))),
  }
}

/** Anchors the launcher and panel to the same corner of the usable canvas. */
export function ActivityDock({
  canvasId,
  open,
  onOpenChange,
  left,
  right,
}: {
  canvasId: string
  open: boolean
  onOpenChange: (open: boolean) => void
  left: number
  right: number
}) {
  const t = useT()
  const personal = isPersonalLocal()
  const bounds = useRef<HTMLDivElement>(null)
  const [available, setAvailable] = useState<Size | null>(null)
  const [saved, setSaved] = useState(() => readSize(personal))
  const drag = useRef<{ pointer: number; x: number; y: number; initial: Size; latest: Size } | null>(null)
  const max = { width: Math.min(MAX_WIDTH, available?.width ?? saved.width), height: available?.height ?? saved.height }
  const min = { width: Math.min(MIN_SIZE.width, max.width), height: Math.min(MIN_SIZE.height, max.height) }
  const size = fit(saved, min, max)

  useLayoutEffect(() => {
    const el = bounds.current
    if (!el) return
    const measure = () => {
      /* Hiding the chrome (⌘.) must keep the current panel and its draft mounted. */
      if (el.clientWidth && el.clientHeight) setAvailable({ width: el.clientWidth, height: el.clientHeight })
    }
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    measure()
    return () => observer.disconnect()
  }, [])

  function remember(next: Size) {
    try {
      localStorage.setItem(SIZE_KEY, JSON.stringify(next))
    } catch {
      /* The live size still holds. */
    }
  }

  function handles(axis: Axis) {
    const width = axis !== 'height'
    const height = axis !== 'width'
    const resize = (start: Size, dx: number, dy: number) => {
      const next = fit({ width: start.width + dx, height: start.height + dy }, min, max)
      const preference = { width: width ? next.width : saved.width, height: height ? next.height : saved.height }
      setSaved(preference)
      return preference
    }
    const finish = (e: PointerEvent<HTMLElement>) => {
      if (drag.current?.pointer !== e.pointerId) return
      remember(drag.current.latest)
      drag.current = null
    }
    return {
      'data-activity-resize': axis,
      onPointerDown: (e: PointerEvent<HTMLElement>) => {
        if (e.button !== 0 || drag.current) return
        e.preventDefault()
        e.stopPropagation()
        drag.current = { pointer: e.pointerId, x: e.clientX, y: e.clientY, initial: size, latest: saved }
        e.currentTarget.setPointerCapture(e.pointerId)
      },
      onPointerMove: (e: PointerEvent<HTMLElement>) => {
        const active = drag.current
        if (active?.pointer !== e.pointerId) return
        e.stopPropagation()
        active.latest = resize(active.initial, width ? e.clientX - active.x : 0, height ? active.y - e.clientY : 0)
      },
      onPointerUp: (e: PointerEvent<HTMLElement>) => {
        const active = drag.current
        if (active?.pointer !== e.pointerId) return
        active.latest = resize(active.initial, width ? e.clientX - active.x : 0, height ? active.y - e.clientY : 0)
        finish(e)
      },
      onPointerCancel: finish,
      onLostPointerCapture: finish,
      onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
        let dx = 0
        let dy = 0
        if (width && e.key === 'ArrowLeft') dx = -KEY_STEP
        else if (width && e.key === 'ArrowRight') dx = KEY_STEP
        else if (height && e.key === 'ArrowDown') dy = -KEY_STEP
        else if (height && e.key === 'ArrowUp') dy = KEY_STEP
        else if (e.key === 'Home' || e.key === 'End') {
          const limit = e.key === 'Home' ? min : max
          if (width) dx = limit.width - size.width
          if (height) dy = limit.height - size.height
        } else return
        e.preventDefault()
        e.stopPropagation()
        remember(resize(size, dx, dy))
      },
    }
  }

  return (
    <div
      ref={bounds}
      data-activity-dock
      className="pointer-events-none absolute top-3.5 bottom-[calc(60px+env(safe-area-inset-bottom))]"
      style={{ left, right }}
    >
      {open ? (
        <ActivityPanel
          canvasId={canvasId}
          style={size}
          onClose={() => onOpenChange(false)}
          resizeHandles={
            <>
              <div
                role="separator"
                tabIndex={0}
                aria-label={t('panels.activityResizeWidth')}
                aria-orientation="vertical"
                aria-valuemin={min.width}
                aria-valuemax={max.width}
                aria-valuenow={size.width}
                className="absolute inset-y-5 right-0 z-10 w-2 touch-none cursor-col-resize hover:bg-line-soft focus-visible:bg-brand/30 focus-visible:outline-none"
                {...handles('width')}
              />
              <div
                role="separator"
                tabIndex={0}
                aria-label={t('panels.activityResizeHeight')}
                aria-orientation="horizontal"
                aria-valuemin={min.height}
                aria-valuemax={max.height}
                aria-valuenow={size.height}
                className="absolute inset-x-5 top-0 z-10 h-2 touch-none cursor-row-resize hover:bg-line-soft focus-visible:bg-brand/30 focus-visible:outline-none"
                {...handles('height')}
              >
                <span className="absolute top-0.5 left-1/2 h-0.5 w-6 -translate-x-1/2 rounded-tag bg-line" />
              </div>
              <Button
                variant="bare"
                size="icon-sm"
                aria-label={t('panels.activityResizeBoth')}
                title={t('panels.activityResizeBoth')}
                className="absolute top-0 right-0 z-10 size-4 touch-none cursor-nesw-resize rounded-none p-0 text-ink-faint"
                {...handles('both')}
              >
                <span aria-hidden className="size-2 -translate-x-px translate-y-px border-t border-r border-current" />
              </Button>
            </>
          }
        />
      ) : (
        <ActivityLauncher canvasId={canvasId} onOpen={() => onOpenChange(true)} />
      )}
    </div>
  )
}

function ActivityLauncher({ canvasId, onOpen }: { canvasId: string; onOpen: () => void }) {
  const t = useT()
  const setTab = useStore((s) => s.setPanelTab)
  const { data: session } = authClient.useSession()
  const codexKey = codexChatKey(session?.user.id, canvasId)
  const codexWorking = useCodexChat((s) => s.running?.key === codexKey)
  const personal = isPersonalLocal()
  const externalWorking = useStore((s) => s.mcpWorking.length)
  const otherWorking =
    useStore((s) => s.tasks.filter((t) => t.agentName && !t.endedAt && !t.failedAt).length) + Number(codexWorking)
  const working = personal ? externalWorking : otherWorking
  const proposalPending = useStore((s) => s.proposals.some((p) => p.status === 'pending'))
  const openThreads = useOpenThreadCount()
  const canEdit = useStore(canEditOpenCanvas)
  const openTab = (tab: PanelTab) => {
    setTab(tab)
    onOpen()
  }

  return (
    <Toolbar
      aria-label={t('panels.activityPanelAria')}
      data-personal-activity-launcher={personal ? '' : undefined}
      className="pointer-events-auto absolute bottom-0 left-0 z-[37]"
    >
      {canEdit && (
        <ToolbarControl
          side="top"
          label={
            working ? t('canvas.agentsWorking', { working }) : t(personal ? 'personal.agent' : 'panels.activityAgents')
          }
          onClick={() => openTab('tasks')}
        >
          <SparkIcon />
          {personal && <span>{t('personal.agent')}</span>}
          {working > 0 && <ToolbarDot className="bg-success" />}
        </ToolbarControl>
      )}
      <ToolbarControl
        side="top"
        label={
          openThreads
            ? t('canvas.commentsOpen', { open: openThreads })
            : t(personal ? 'personal.commentHistory' : 'panels.activityComments')
        }
        onClick={() => openTab('comments')}
      >
        <CommentIcon />
        {personal && <span>{t('personal.commentHistory')}</span>}
        {openThreads > 0 && <ToolbarDot className="bg-brand" />}
      </ToolbarControl>
      {canEdit && (
        <>
          <ToolbarControl side="top" label={t('panels.activityActivity')} onClick={() => openTab('activity')}>
            <PulseIcon />
            {personal && <span>{t('panels.activityActivity')}</span>}
          </ToolbarControl>
          <ToolbarControl
            side="top"
            label={proposalPending ? t('canvas.memorySuggestion') : t('panels.activityMemory')}
            onClick={() => openTab('memory')}
          >
            <BookOpenIcon />
            {personal && <span>{t('panels.activityMemory')}</span>}
            {proposalPending && <ToolbarDot className="bg-brand" />}
          </ToolbarControl>
        </>
      )}
    </Toolbar>
  )
}
