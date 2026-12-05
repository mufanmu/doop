import { CAPTURE_PREFIX, pasteWebCapture } from '../lib/webCapture'
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { canEditOpenCanvas, pickedSelectors, roleOf, useStore } from '../lib/store'
import { followPageInUrl } from '../lib/pageUrl'
import { takeSideButtons } from '../lib/sideButtons'
import { MOD_KEY, PRESENT_SHORTCUT_HINT, isControlTarget, isMenuTarget, isTypingTarget, pressedKey } from '../lib/keys'
import { editSelectedLeaf, enterSelection, exitSelection, selectSibling } from '../lib/selectionKeys'
import { dispatchActionKey, isCanvasChord, setActionHost, type ActionHost } from '../lib/actions/registry'
import { presentStartFrame } from '../lib/present'
import { canHideUi, hideUiHinted } from '../lib/hideUi'
import { connect, disconnect, sendWs } from '../lib/ws'
import { api, createCanvasBeside } from '../lib/api'
import { navigate } from '../App'
import { DoopMark } from '../components/Logo'
import {
  BarDivider,
  BarPill,
  TopBar,
  TopBarTitle,
  barIconBtn,
  barPillBtn,
  barPillIconBtn,
  barPrimaryBtn,
  barPrimaryCompactBtn,
} from '../components/TopBar'
import { LivePresence } from '../components/LivePresence'
import { claimNewCanvas, ensureTab, openExternal } from '../lib/desktop'
import { Stage } from '../components/Stage'
import { ShaderLibrary } from '../components/ShaderLibrary'
import {
  COMPONENT_DRAG_TYPE,
  LIBRARY_COMPONENT_DRAG_TYPE,
  dropComponent,
  dropLibraryComponent,
  parseLibraryDrag,
} from '../lib/components'
import { Inspector } from '../components/Inspector'
import { FramePresetsPanel } from '../components/FramePresetsPanel'
import { PagePanel } from '../components/PagePanel'
import { ElementPanel } from '../components/ElementPanel'
import { ConnectModal } from '../components/ConnectModal'
import { LimitWall } from '../components/TeamAllowance'
import { WorkingNow } from '../components/WorkingNow'
import { SideRail } from '../components/SideRail'
import { ActivityDock, PERSONAL_ACTIVITY_WIDTH } from '../components/ActivityDock'
import { LayersPanel, LayersRailToggle } from '../components/LayersPanel'
import { MobileGuestSheet } from '../components/MobileGuestSheet'
import { useCanvasAppBanner } from '../lib/nativeApp'
import { noteActiveDay } from '../lib/githubStar'
import { Onboarding } from '../components/Onboarding'
import { ErrorBoundary } from '../components/ui/error-boundary'
import { AccessBanner } from '../components/AccessBanner'
import { ShareModal } from '../components/ShareModal'
import { ExportModal } from '../components/ExportModal'
import { CardFailureNotices } from '../components/CardFailureNotices'
import { pageFrames } from '../../shared/pages'
import type { Frame } from '../../shared/types'
import { PresentMode } from '../components/PresentMode'
import { CommandPalette } from '../components/CommandPalette'
import { MainMenu } from '../components/MainMenu'
import { ShortcutsSheet } from '../components/ShortcutsSheet'
import { FindBar } from '../components/FindBar'
import { LinkDialog } from '../components/LinkDialog'
import { FrameHistoryModal } from '../components/FrameHistoryModal'
import { getIdentity, setName } from '../lib/identity'
import {
  copyFrames,
  dropFiles,
  hasFrameClip,
  hasIncoming,
  pasteFrameCentered,
  pasteFilesCentered,
  splitIncoming,
  svgMarkupOf,
} from '../lib/frameClipboard'
import { clearHistory } from '../lib/history'
import { deleteSelection, nudgeSelection, standaloneSelector } from '../lib/layerEdits'
import { libraryResumeWaits } from '../lib/libraryResume'
import { copyPicked, hasElementClip, pasteLayer } from '../lib/elementClipboard'
import { isCanvasClipboard, writeCanvasClipboard } from '../lib/canvasClipboard'
import { authClient } from '../lib/auth'
import { avatarUrl } from '../../shared/avatar'
import { openSupportChat, posthog } from '../lib/posthog'
import { PERSONAL_MOBILE_QUERY, useIsMobile } from '../hooks/use-mobile'
import { cn } from '@/lib/utils'
import { Button } from '../components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '../components/ui/sheet'
import { AuthCard, AuthCardText, AuthScreen } from '../components/ui/screen'
import {
  BrainIcon,
  CheckIcon,
  CopyIcon,
  ExportIcon,
  FrameIcon,
  GearIcon,
  ImportIcon,
  LayersIcon,
  LinkIcon,
  MoreHorizontalIcon,
  PanelCollapseIcon,
  PlayIcon,
  PlusIcon,
  PrototypeModeIcon,
  ShareIcon,
  ShareUpIcon,
  SlidersIcon,
  XIcon,
} from '../components/ui/icons'
import { Badge, badgeVariants } from '../components/ui/badge'
import { Pressable } from '../components/ui/pressable'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../components/ui/dropdown-menu'
import { Input } from '../components/ui/input'
import { Field } from '../components/ui/field'
import { Toast, ToastAction, ToastSpinner } from '../components/ui/toast'
import { ToolbarButton } from '../components/ui/toolbar'
import { Tooltip } from '../components/ui/tooltip'
import { Modal, ModalActions, ModalLede, ModalTitle } from '../components/ui/modal'
import { createCenteredFrame } from '../lib/framePlacement'
import { RULER_PX } from '../components/Rulers'
import { NO_CANVAS, onViewCommand, syncViewMenu } from '../lib/viewMenu'
import { LAYERS_MIN, fitLayersWidth } from '../lib/panelWidths'
import { loadCanvasFonts } from '../lib/customFonts'
import { t as translate, useT } from '../lib/i18n'
import { isPersonalLocal } from '../lib/personalLocal'
import { NO_INSETS, type StageInsets } from '../lib/viewFit'
import { usePanelLayout } from '../lib/panelLayout'
import { ImportModal } from '../components/import/ImportModal'

/* The Inspector and its icon island share the right edge. The Layers rail
   defines where the canvas starts on the left, including where the activity
   window can float without covering the rails or the tools along the bottom. */
const EDGE = 14
const ARROW_NUDGE: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
}
const LAYERS_W = 264
const RAIL_W = 40
const INSPECTOR_W = 244
/* the bar's height on desktop */
const BAR_H = 50
/* the docked bar is a flat strip, so it can sit a little tighter */
const DOCKED_BAR_H = 44
/* how far what floats over the canvas keeps from a docked column */
const FLOAT_GAP = 10
/* the narrowest stage docked panels squeeze it to, while their minimums allow */
const DOCKED_STAGE_MIN = 320
const PANEL_WIDTH_KEY = 'doop:canvas-panel-widths'
const PERSONAL_PANEL_WIDTH_KEY = 'doop:personal-layers-width'
const PERSONAL_LAYERS_W = 240
const PERSONAL_LAYERS_LIMITS = { min: 180, max: 600 }
const PERSONAL_STAGE_MIN = 64
const PERSONAL_TOOLS_W = 42
const PERSONAL_PROPERTIES_W = 281
const PERSONAL_COMPACT_PROPERTIES_W = 108

function readLayersWidth(personal: boolean): number {
  try {
    if (personal) {
      const saved = Number(localStorage.getItem(PERSONAL_PANEL_WIDTH_KEY))
      return saved > 0 && Number.isFinite(saved) ? saved : PERSONAL_LAYERS_W
    }
    const saved: unknown = JSON.parse(localStorage.getItem(PANEL_WIDTH_KEY) ?? 'null')
    if (
      saved &&
      typeof saved === 'object' &&
      'layers' in saved &&
      typeof saved.layers === 'number' &&
      Number.isFinite(saved.layers)
    ) {
      return saved.layers
    }
  } catch {
    /* Unavailable or invalid storage must not prevent opening a canvas. */
  }
  return LAYERS_W
}

function chromeLayout(
  layersOpen: boolean,
  propertiesShown: boolean,
  layersWidth: number,
  docked: boolean,
  personalDesktop: boolean,
  dockPersonalProperties = true,
) {
  if (personalDesktop) {
    const toolRail = layersOpen ? layersWidth : RAIL_W
    return {
      toolRail,
      properties: 0,
      island: 0,
      left: toolRail + PERSONAL_TOOLS_W,
      right: dockPersonalProperties ? PERSONAL_PROPERTIES_W : 0,
    }
  }
  if (docked) {
    const toolRail = layersOpen ? layersWidth : RAIL_W
    const island = propertiesShown ? INSPECTOR_W : 0
    return { toolRail, properties: 0, island, left: toolRail + RAIL_W, right: island + RAIL_W }
  }
  const toolRail = layersOpen ? EDGE + layersWidth + 12 : EDGE + RAIL_W + 10
  const island = propertiesShown ? EDGE + INSPECTOR_W + 10 : EDGE
  return { toolRail, properties: EDGE, island, left: toolRail + RAIL_W + 16, right: island + RAIL_W + 10 }
}

const STARTER_HTML = `<!doctype html>
<html>
<head>
<style>
  * { margin: 0; box-sizing: border-box; }
  body {
    font-family: system-ui, sans-serif;
    height: 100vh;
    display: grid;
    place-items: center;
    background: #fafafa;
    color: #999;
  }
</style>
</head>
<body>
  <p>Design me — edit the HTML, or ask an agent.</p>
</body>
</html>`

export function CanvasPage({
  canvasId,
  guest = false,
  onSignUp,
  onSignIn,
}: {
  canvasId: string
  /** a signed-out visitor on a link-shared canvas: view only, no account
   *  chrome, and a banner asking them to sign up (AccessBanner) */
  guest?: boolean
  onSignUp?: () => void
  onSignIn?: () => void
}) {
  const t = useT()
  const personal = isPersonalLocal()
  const canvas = useStore((s) => s.canvas)
  const connected = useStore((s) => s.connected)
  const presences = useStore((s) => s.presences)
  const selectedId = useStore((s) => s.selectedId)
  const selectedIds = useStore((s) => s.selectedIds)
  const select = useStore((s) => s.select)
  /* a view or comment share link: the canvas opens read-only — no imports,
     no property panels, no edit shortcuts. The server refuses those writes
     regardless; this keeps the UI from offering them. */
  const role = useStore(roleOf)
  /* a guest is read-only from the first paint; anyone else until their role
     arrives with the canvas (roleOf reads a missing canvas as edit) */
  const readOnly = useStore((s) => guest || !canEditOpenCanvas(s))
  const editorReady = useStore((s) => !guest && s.canvas?.id === canvasId && canEditOpenCanvas(s))
  const isMobile = useIsMobile(personal ? PERSONAL_MOBILE_QUERY : undefined)
  const mobileGuest = guest && isMobile
  const [guestSheetExpanded, setGuestSheetExpanded] = useState(true)
  useCanvasAppBanner(personal ? undefined : canvasId)
  const prototypeMode = useStore((s) => s.prototypeMode)
  const [savedLayersWidth, setLayersWidth] = useState(() => readLayersWidth(personal))
  const [openFloatingProperties, setOpenFloatingProperties] = useState(false)
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth)
  /* a day spent editing a canvas counts toward Home's GitHub star ask (StarCard) */
  useEffect(() => {
    if (editorReady) noteActiveDay()
  }, [editorReady])
  useEffect(() => {
    const updateWidth = () => setViewportWidth(window.innerWidth)
    window.addEventListener('resize', updateWidth)
    return () => window.removeEventListener('resize', updateWidth)
  }, [])
  useEffect(() => {
    try {
      if (personal) localStorage.setItem(PERSONAL_PANEL_WIDTH_KEY, String(savedLayersWidth))
      else localStorage.setItem(PANEL_WIDTH_KEY, JSON.stringify({ layers: savedLayersWidth }))
    } catch {
      /* Resizing still works when preferences cannot be saved. */
    }
  }, [personal, savedLayersWidth])
  /* open on desktop for anyone signed in: an editor gets the Agents panel,
     a viewer or commenter its Comments tab alone (ActivityPanel). A guest has
     no panel at all — the team's conversation is not sent to them. */
  const [showActivity, setShowActivity] = useState(
    () =>
      !guest &&
      (new URLSearchParams(location.search).get('connect') === '1' ||
        (!personal && !window.matchMedia('(max-width: 900px)').matches)),
  )
  /* ?connect=1 (the "connect your agent" email) lands on the Connect AI
     modal; the flag comes off the URL once the page is up so a reload or a
     copied link does not reopen it */
  const [showConnect, setShowConnect] = useState(() => new URLSearchParams(location.search).get('connect') === '1')
  useEffect(() => {
    const url = new URL(location.href)
    if (url.searchParams.get('connect') !== '1') return
    if (personal) useStore.getState().setPanelTab('tasks')
    url.searchParams.delete('connect')
    history.replaceState(history.state, '', `${url.pathname}${url.search}${url.hash}`)
  }, [personal])
  const [showShare, setShowShare] = useState(false)
  /* the frame the player was launched on, while presenting */
  const [presenting, setPresenting] = useState<string | null>(null)
  /* ⌘. acts only over the canvas view, outside PresentMode */
  const hideUiActive = canHideUi({ view: 'canvas', presenting: !!presenting })
  const activePageId = useStore((s) => s.activePageId)
  /* Play starts on the selected frame, or on the page's flow start */
  const playFrom = useMemo(
    () => presentStartFrame(canvas, selectedId, activePageId),
    [selectedId, canvas, activePageId],
  )
  /* one label for the bar's Play button and the phone sheet's Present row */
  const presentLabel = selectedId
    ? t('canvas.presentFromFrame')
    : playFrom
      ? t('canvas.presentPrototype')
      : t('canvas.addFrameToPresent')
  const present = () => {
    if (playFrom) setPresenting(playFrom)
  }
  /* returning from a GitHub App install: the setup redirect appends a signed
     pass — pull it off the URL and open the import modal on the repo picker */
  const [ghInstallPass, setGhInstallPass] = useState<string | null>(() => {
    const pass = new URLSearchParams(location.search).get('ghInstall')
    if (pass) history.replaceState(null, '', location.pathname)
    return pass
  })
  /* a failed install round-trip also lands here, with the reason to show */
  const [ghInstallError] = useState<string | null>(() => {
    const err = new URLSearchParams(location.search).get('ghError')
    if (err) history.replaceState(null, '', location.pathname)
    return err
  })
  /* ?import=<source> (Home's Import picker, on the canvas it just made) opens
     the import modal on that source's screen (`1` for the picker itself); the
     flag comes off the URL once the page is up, the same way ?connect=1 does —
     stripping it in the initializer loses it to the remount that follows the
     canvas load */
  const [importRequested] = useState(() => new URLSearchParams(location.search).get('import'))
  useEffect(() => {
    const url = new URL(location.href)
    if (!url.searchParams.has('import')) return
    url.searchParams.delete('import')
    history.replaceState(history.state, '', `${url.pathname}${url.search}${url.hash}`)
  }, [])
  const [showImport, setShowImport] = useState(!!ghInstallPass || !!ghInstallError || !!importRequested)
  const [exporting, setExporting] = useState<{ frames: Frame[]; selected: string[] } | null>(null)
  const [showMobileActions, setShowMobileActions] = useState(false)
  const [showMobileLayers, setShowMobileLayers] = useState(false)
  const [showMobilePresets, setShowMobilePresets] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  /* the action registry's surfaces: ⌘K, the shortcuts sheet, the find bar,
     the link dialog and a frame's version history */
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [find, setFind] = useState<'find' | 'replace' | null>(null)
  const [findStep, setFindStep] = useState<{ dir: 1 | -1; at: number } | null>(null)
  const [linkOpen, setLinkOpen] = useState(false)
  const [historyFrame, setHistoryFrame] = useState<Frame | null>(null)
  const placeImageRef = useRef<HTMLInputElement>(null)
  const storeNotice = useStore((s) => s.notice)
  const updateReady = useStore((s) => s.updateReady)
  const limitWall = useStore((s) => s.limitWall)
  const canvasNotFound = useStore((s) => s.canvasNotFound)

  /* keep the desktop shell's tab label in step with the live canvas name.
     The store's canvas briefly lags a navigation (the previous page's data
     until this one's ws init lands), so only sync when it's really ours —
     otherwise closing a tab re-adds it from its own stale state. */
  useEffect(() => {
    if (canvas?.id === canvasId) ensureTab(canvas.id, canvas.name)
  }, [canvas, canvasId])

  /* back from checkout on the way to a component library: open the Components
     tab, whose panel holds the note and takes it from here */
  useEffect(() => {
    if (guest || !libraryResumeWaits(canvasId)) return
    useStore.getState().setLayersOpen(true)
    useStore.getState().setLayersTab('components')
  }, [canvasId, guest])

  /* the open page rides in the URL (?page=), so a reload or a shared link lands on it */
  useEffect(() => followPageInUrl(canvasId), [canvasId])
  /* a mouse's Back and Forward buttons do nothing on a canvas, as in Figma */
  useEffect(() => takeSideButtons(), [])

  useEffect(() => {
    connect(canvasId, guest)
    return () => {
      disconnect()
      useStore.getState().setCanvas(null)
      useStore.getState().setPresences([])
      useStore.getState().setCanvasNotFound(false)
      select(null)
      useStore.getState().setTool('select')
      clearHistory()
    }
  }, [canvasId, guest, select])

  /* the font library, again when the canvas moves between workspaces (its
     library is the workspace's) and on return to the tab, so a font
     uploaded in Settings in another tab shows up without a reload */
  const loadedCanvasId = canvas?.id === canvasId ? canvasId : null
  const fontScope = canvas?.workspaceId ?? null
  useEffect(() => {
    /* a guest's frames carry their faces already; the library is for the Design panel */
    if (!loadedCanvasId || guest) return
    loadCanvasFonts(loadedCanvasId)
    const refresh = () => {
      if (document.visibilityState === 'visible') loadCanvasFonts(loadedCanvasId)
    }
    document.addEventListener('visibilitychange', refresh)
    return () => document.removeEventListener('visibilitychange', refresh)
  }, [loadedCanvasId, fontScope, guest])

  /* broadcast which frame I'm focused on */
  useEffect(() => {
    sendWs({ type: 'editing', frameId: selectedId })
  }, [selectedId])

  /* the canvas's keyboard: every chord in the action registry (the ⌘K
     palette's commands), then the keys with rules of their own — ⌫, the
     selection walk on ↩ and Tab, the arrow nudge and Esc */
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return
      const typing = isTypingTarget(e.target)
      /* an open menu has the keyboard, as in Figma: a letter is its
         typeahead and no shortcut runs. The canvas's own chords are still
         kept from the browser, and Backspace, "back" to some engines (below) */
      if (isMenuTarget(e.target)) {
        if (e.key === 'Backspace' || isCanvasChord(e)) e.preventDefault()
        return
      }
      if (dispatchActionKey(e, typing)) return
      if (typing) return
      /* a held ⌘X cuts once: the auto-repeat would cut the frame left
         selected around a cut element next, as a held ⌫ would */
      if ((e.metaKey || e.ctrlKey) && e.repeat && pressedKey(e) === 'x') {
        e.preventDefault()
        return
      }
      /* a picked element (from the canvas or the layers tree) is what ⌫
         removes — the frame it lives in only goes when nothing inside it is
         selected. Auto-repeat is ignored: a held key must not take the
         element and then, on the next repeat, the frame under it. The key is
         always claimed, deleted something or not: an unhandled Backspace is
         "back" to some engines (WebKitGTK, the Linux desktop app), and a
         canvas must never leave the page for it. */
      const canEdit = canEditOpenCanvas(useStore.getState())
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault()
        if (canEdit && !e.repeat) deleteSelection()
      }
      /* Walk the selection: ↩ into it or edit the leaf, ⇧↩ out to the parent,
         and Tab along the siblings. Only when no
         control (a button, a menu, the Layers tree) has the keyboard — there
         ↩ presses and Tab moves focus, as they must. An unhandled key is left
         alone, so Tab still walks the chrome when nothing is selected. */
      const bare = !e.metaKey && !e.ctrlKey && !e.altKey
      if (bare && !presenting && (e.key === 'Enter' || e.key === 'Tab') && !isControlTarget(e.target)) {
        const moved =
          e.key === 'Enter'
            ? e.shiftKey
              ? exitSelection()
              : enterSelection() || (canEdit && editSelectedLeaf())
            : selectSibling(e.shiftKey ? -1 : 1)
        if (moved) {
          e.preventDefault()
          return
        }
      }
      const nudge = ARROW_NUDGE[e.key]
      if (canEdit && nudge && !e.defaultPrevented && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const step = e.shiftKey ? 10 : 1
        if (nudgeSelection(nudge[0] * step, nudge[1] * step)) e.preventDefault()
        return
      }
      if (e.key === 'Escape') {
        const walkingOut = isPersonalLocal() && bare && !e.shiftKey && !presenting && exitSelection()
        if (!walkingOut) select(null)
        else e.preventDefault()
        useStore.getState().setFollowing(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [canvasId, presenting]) // oxlint-disable-line react-hooks/exhaustive-deps

  /* Native copy/cut/paste events let us write the selection's token and read
     clipboard images without asking for clipboard-read permission. */
  useEffect(() => {
    /* the picked elements, else the selected frames, onto the clipboard;
       false when there is nothing of the canvas's to take (text selected on
       the page, a field focused, nothing selected) */
    function writeSelection(e: ClipboardEvent, onWritten?: () => void): boolean {
      if (isTypingTarget(e.target) || isMenuTarget(e.target) || window.getSelection()?.toString() || !e.clipboardData)
        return false
      const state = useStore.getState()
      const picked = state.selectedElement
      const frame = state.canvas?.frames.find((f) => f.id === picked?.frameId)
      let copy: () => boolean | void
      if (picked) {
        if (!frame) return false
        const selectors = pickedSelectors(state)
        copy = () => copyPicked(frame, selectors)
      } else {
        const frames = state.canvas?.frames.filter((f) => state.selectedIds.includes(f.id)) ?? []
        if (!frames.length) return false
        copy = () => copyFrames(frames)
      }
      return writeCanvasClipboard(copy, e.clipboardData, onWritten)
    }
    function onCopy(e: ClipboardEvent) {
      if (writeSelection(e)) e.preventDefault()
    }
    /* ⌘X: copy, then remove what ⌫ would. Locked frames and layers stay put,
       as they do on ⌫, so cutting one only copies it; a reader's cut copies. */
    function onCut(e: ClipboardEvent) {
      const remove = canEditOpenCanvas(useStore.getState()) ? () => void deleteSelection() : undefined
      if (writeSelection(e, remove)) e.preventDefault()
    }
    function onPaste(e: ClipboardEvent) {
      if (isTypingTarget(e.target) || isMenuTarget(e.target)) return
      /* every paste lands a frame or a layer */
      if (!canEditOpenCanvas(useStore.getState())) return
      const captureText = e.clipboardData?.getData('text/plain') ?? ''
      if (captureText.startsWith(CAPTURE_PREFIX)) {
        e.preventDefault()
        void pasteWebCapture(canvasId, captureText).catch((error: Error) => {
          setToast(error.message)
          window.setTimeout(() => setToast(null), 4000)
        })
        return
      }
      /* bitmaps land as pictures, SVGs as editable shapes and PDFs as pages, in one row */
      const incoming = splitIncoming([...(e.clipboardData?.files ?? [])], svgMarkupOf(e.clipboardData))
      if (hasIncoming(incoming)) {
        e.preventDefault()
        pasteFilesCentered(canvasId, incoming).catch((err: Error) => {
          setToast(translate('canvas.pasteImageFailed', { error: err.message }))
          window.setTimeout(() => setToast(null), 4000)
        })
      } else if (isCanvasClipboard(e.clipboardData) && hasElementClip()) {
        e.preventDefault()
        const state = useStore.getState()
        const picked = state.selectedElement
        const frame = state.canvas?.frames.find((f) => f.id === (picked?.frameId ?? state.selectedId))
        if (frame) pasteLayer(frame, picked?.selector ?? null)
      } else if (isCanvasClipboard(e.clipboardData) && hasFrameClip()) {
        e.preventDefault()
        pasteFrameCentered(canvasId)
      }
    }
    window.addEventListener('copy', onCopy)
    window.addEventListener('cut', onCut)
    window.addEventListener('paste', onPaste)
    return () => {
      window.removeEventListener('copy', onCopy)
      window.removeEventListener('cut', onCut)
      window.removeEventListener('paste', onPaste)
    }
  }, [canvasId])

  /* Image, SVG and PDF files dragged in from the desktop land as frames
     centered on the drop point. Every file drag is claimed, so a drop the
     canvas cannot take (a viewer, a spreadsheet) is refused instead of the browser opening the file in
     place of the canvas; a drop the composer already took is left to it.
     While a file is over the page every frame keeps its shield up, or a
     frame being edited would swallow the drop in its iframe. Enter and leave
     fire for every element crossed, so a count tells when the drag is gone. */
  useEffect(() => {
    /* files from outside, or a component card from the Components panel; both
       need the frames' shields up so the drop reaches the window */
    const carriesComponent = (e: DragEvent) =>
      [COMPONENT_DRAG_TYPE, LIBRARY_COMPONENT_DRAG_TYPE].some((type) => e.dataTransfer?.types.includes(type))
    const carriesFiles = (e: DragEvent) => (e.dataTransfer?.types.includes('Files') ?? false) || carriesComponent(e)
    let depth = 0
    const setDragging = useStore.getState().setFileDragging
    function onDragEnter(e: DragEvent) {
      if (!carriesFiles(e)) return
      depth += 1
      setDragging(true)
    }
    function onDragLeave(e: DragEvent) {
      if (!carriesFiles(e)) return
      depth = Math.max(0, depth - 1)
      if (!depth) setDragging(false)
    }
    function endDrag() {
      depth = 0
      setDragging(false)
    }
    function onDragOver(e: DragEvent) {
      if (!carriesFiles(e) || e.defaultPrevented) return
      e.preventDefault()
      if (e.dataTransfer) e.dataTransfer.dropEffect = canEditOpenCanvas(useStore.getState()) ? 'copy' : 'none'
    }
    function onDrop(e: DragEvent) {
      endDrag()
      if (!carriesFiles(e) || e.defaultPrevented) return
      e.preventDefault()
      if (!canEditOpenCanvas(useStore.getState())) return
      const componentId = e.dataTransfer?.getData(COMPONENT_DRAG_TYPE)
      if (componentId) {
        void dropComponent(componentId, { x: e.clientX, y: e.clientY })
        return
      }
      /* a library's card: this canvas takes the component up on the drop, then places it */
      const libraryData = e.dataTransfer?.getData(LIBRARY_COMPONENT_DRAG_TYPE)
      if (libraryData) {
        const drag = parseLibraryDrag(libraryData)
        if (drag) void dropLibraryComponent(drag, { x: e.clientX, y: e.clientY })
        return
      }
      const incoming = splitIncoming([...(e.dataTransfer?.files ?? [])])
      if (!hasIncoming(incoming)) return
      dropFiles(canvasId, incoming, { x: e.clientX, y: e.clientY }).catch((err: Error) => {
        setToast(translate('canvas.dropImageFailed', { error: err.message }))
        window.setTimeout(() => setToast(null), 4000)
      })
    }
    window.addEventListener('dragenter', onDragEnter)
    window.addEventListener('dragleave', onDragLeave)
    window.addEventListener('dragover', onDragOver)
    window.addEventListener('drop', onDrop)
    window.addEventListener('dragend', endDrag)
    return () => {
      window.removeEventListener('dragenter', onDragEnter)
      window.removeEventListener('dragleave', onDragLeave)
      window.removeEventListener('dragover', onDragOver)
      window.removeEventListener('drop', onDrop)
      window.removeEventListener('dragend', endDrag)
      endDrag()
    }
  }, [canvasId])

  function showToast(msg: string) {
    setToast(msg)
    window.setTimeout(() => setToast(null), 2000)
  }

  /* File → New canvas, and ⌘N in the desktop app */
  async function newCanvas() {
    try {
      const made = await createCanvasBeside(useStore.getState().canvas?.workspaceId)
      posthog.capture('canvas_created', { workspace: !!made.workspaceId })
      navigate(`/c/${made.id}`)
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err))
    }
  }

  /* ⌘. and View > Show/Hide UI: the first hide in a browser says how to undo it */
  function toggleHideUi() {
    useStore.getState().toggleUiHidden()
    if (useStore.getState().uiHidden && !hideUiHinted()) showToast(translate('canvas.uiHidden', { key: MOD_KEY }))
  }

  /* Export lists the page's frames, with the canvas selection pre-checked */
  function openExport() {
    const s = useStore.getState()
    if (!s.canvas) return
    const frames = s.activePageId ? pageFrames(s.canvas, s.activePageId) : s.canvas.frames
    setExporting({ frames, selected: s.selectedIds.filter((id) => frames.some((f) => f.id === id)) })
  }

  /* Personal mode opens the external MCP panel. The hosted composer is a
     separate destination and only it receives a focus request. */
  function openAgent(kind: 'external' | 'embedded' = 'embedded') {
    if ((kind === 'external') !== personal) return
    const state = useStore.getState()
    /* the composer is an editor's: readers (and guests) have none */
    if (guest || !state.canvas || !canEditOpenCanvas(state)) return
    setShowActivity(true)
    if (state.uiHidden) state.toggleUiHidden()
    state.setPanelTab('tasks')
    if (kind === 'embedded') state.requestComposerFocus()
  }

  /* lend the action registry what only this page holds, fresh every render */
  useEffect(() => {
    const host: ActionHost = {
      canvasId,
      guest,
      presenting: !!presenting,
      hideUiActive,
      agentsOpen: showActivity,
      openPalette: () => setPaletteOpen(true),
      openAgent,
      openShortcuts: () => setShortcutsOpen(true),
      goToFiles: () => navigate('/'),
      openDocs: () => {
        if (personal) {
          navigate(`/docs?from=/c/${canvasId}`)
          return
        }
        /* the desktop shell drops window.open, so it hands the page to the system browser */
        if (!openExternal(`${location.origin}/docs`)) window.open('/docs', '_blank', 'noopener,noreferrer')
      },
      contactSupport: () => void openSupportChat(),
      openFind: (mode) => setFind((open) => (open === 'replace' ? open : mode)),
      findStep: (dir) => {
        setFind((open) => open ?? 'find')
        setFindStep({ dir, at: Date.now() })
      },
      openExport,
      openImport: () => setShowImport(true),
      openVersionHistory: () => {
        const s = useStore.getState()
        setHistoryFrame(s.canvas?.frames.find((f) => f.id === s.selectedId) ?? null)
      },
      openLink: () => setLinkOpen(true),
      placeImage: () => placeImageRef.current?.click(),
      newCanvas: () => void newCanvas(),
      duplicateCanvas: () => {
        api
          .duplicateCanvas(canvasId)
          .then((made) => navigate(`/c/${made.id}`))
          .catch((err: Error) => showToast(err.message))
      },
      present: () => {
        const state = useStore.getState()
        const from = presentStartFrame(state.canvas, state.selectedId, state.activePageId)
        if (from) setPresenting(from)
      },
      toggleHideUi,
      toggleAgents: () => setShowActivity((open) => !open),
    }
    setActionHost(host)
  })
  useEffect(() => () => setActionHost(null), [])

  /* the desktop app's ⌘N is File → New canvas here, claimed again on every
     render. Not for a guest, who has no account to file a canvas under, and
     nothing while presenting, when the canvas keyboard runs no command */
  useEffect(() => {
    if (guest) return
    return claimNewCanvas(() => (presenting ? undefined : newCanvas()))
  })

  /* a pending Memory suggestion gets its own toast beside the side panel;
     clicking it jumps to the Memory tab, ✕ mutes it for this session */
  const pendingProposal = useStore((s) => s.proposals.find((p) => p.status === 'pending'))
  const panelTab = useStore((s) => s.panelTab)
  const [mutedProposal, setMutedProposal] = useState<string | null>(null)

  /* a decision landing in Memory is invisible work — surface it as its own
     memory toast in the same top-right stack. Only decisions captured after
     this page loaded count, so the ws-init batch stays silent. The summarizer
     re-broadcasts the decision with a generalized summary a moment later; the
     upsert re-fires this effect and the toast text swaps in place. */
  const latestDecision = useStore((s) => s.decisions[0])
  const [decisionToast, setDecisionToast] = useState<string | null>(null)
  const loadedAt = useRef(0)
  const decisionToastTimer = useRef<number | null>(null)
  useEffect(() => {
    if (!loadedAt.current) loadedAt.current = Date.now()
    if (latestDecision && latestDecision.at > loadedAt.current) {
      const line = latestDecision.summary ?? latestDecision.text
      setDecisionToast(line.length > 64 ? line.slice(0, 61) + '…' : line)
      if (decisionToastTimer.current) window.clearTimeout(decisionToastTimer.current)
      decisionToastTimer.current = window.setTimeout(() => setDecisionToast(null), 6000)
    }
  }, [latestDecision])

  async function addFrame() {
    if (readOnly) return
    const n = (canvas?.frames.length ?? 0) + 1
    const html = personal ? '<!doctype html><html><body style="margin:0;background:white"></body></html>' : STARTER_HTML
    const frame = await createCenteredFrame(canvasId, t('canvas.numberedFrame', { count: n }), html)
    select(frame.id)
  }

  const me = getIdentity()
  /* the face's photo comes from the account, not the room: our own presence
     is never in the roster */
  const { data: session } = authClient.useSession()
  const others = useMemo(
    () => Object.values(presences).filter((p) => p.clientId !== me.clientId),
    [presences, me.clientId],
  )

  const selectedFrame = canvas?.frames.find((f) => f.id === selectedId) ?? null
  /* the panel only shows when a frame-name click (or deep link) opened it —
     selecting a frame by clicking its surface must not slide it in */
  const inspectorOpen = useStore((s) => s.inspectorOpen)
  /* a right-click that selected the frame keeps the Inspector out until the
     context menu closes — it would slide in right under the open menu */
  const deferPanel = useStore((s) => !!s.ctxMenu?.deferPanel)
  const layersOpen = useStore((s) => s.layersOpen)
  /* ⌘. — the canvas view with nothing over it; the board and PresentMode keep their chrome */
  const uiHidden = useStore((s) => s.uiHidden) && hideUiActive
  /* the element panel takes the frame inspector's spot once a pick opens
     it; it follows the element selection until it is closed, and a person
     who closed it keeps it closed across picks (`propertiesClosed`) */
  const selectedElement = useStore((s) => s.selectedElement)
  const elementPanelOpen = useStore((s) => s.elementPanelOpen)
  const propertiesClosed = useStore((s) => s.propertiesClosed)
  const elementPicked = !!selectedFrame && selectedElement?.frameId === selectedFrame.id
  const canvasPicks = useMemo(() => {
    if (!canvas || selectedIds.length < 2) return undefined
    const picks = selectedIds.flatMap((id) => {
      const frame = canvas.frames.find((candidate) => candidate.id === id)
      const selector = frame && standaloneSelector(frame)
      return frame && selector ? [{ frame, selector }] : []
    })
    const primary = picks.at(-1)
    const innerPick =
      selectedElement &&
      (selectedElement.frameId !== primary?.frame.id || selectedElement.selector !== primary.selector)
    return !innerPick && picks.length === selectedIds.length ? picks : undefined
  }, [canvas, selectedElement, selectedIds])
  const shellSelector =
    personal && selectedFrame && selectedIds.length === 1 && !selectedElement ? standaloneSelector(selectedFrame) : null
  const shellPick = shellSelector && selectedFrame ? { frameId: selectedFrame.id, selector: shellSelector } : null
  const panelElement =
    canvasPicks && !propertiesClosed
      ? canvasPicks.at(-1)
      : elementPanelOpen && elementPicked
        ? selectedElement
        : !propertiesClosed
          ? shellPick
          : null
  const palettePicks =
    !panelElement && selectedIds.length > 1
      ? selectedIds.flatMap((id) => {
          const frame = canvas?.frames.find((candidate) => candidate.id === id)
          return frame ? [{ frameId: id, selector: standaloneSelector(frame) ?? 'html' }] : []
        })
      : undefined
  /* with nothing selected the slot is the page's own settings, once opened
     from the rail, until closed */
  const pagePanelOpen = useStore((s) => s.pagePanelOpen)
  const personalDesktop = personal && !isMobile
  const frameTool = useStore((s) => s.tool === 'frame')
  const presetsShown = personal && editorReady && frameTool
  const pageShown = !readOnly && !selectedFrame && (personalDesktop || pagePanelOpen) && !deferPanel
  const frameInspectorShown = inspectorOpen || (personalDesktop && !propertiesClosed)
  /* the frame Inspector, the element panel or the Page panel, whichever has the slot */
  const propertiesShown =
    (!readOnly && !!selectedFrame && !deferPanel && (!!panelElement || frameInspectorShown)) ||
    pageShown ||
    presetsShown
  /* ⇧R docks the rulers on the canvas's top and left edges; the bar and the
     floating chrome step in past them (the same test Stage draws them by) */
  const rulers = useStore((s) => s.rulers)
  const chromeHidden = useStore((s) => s.uiHidden)
  const rulersShown = rulers && !chromeHidden && !isMobile
  /* docked panels: the stage sits between the columns, under a solid bar */
  const panelLayout = usePanelLayout()
  const docked = (personal || panelLayout === 'docked') && !isMobile
  const panelSurface = docked ? 'docked' : 'floating'
  /* docked, the rulers sit on the stage's own edges inside the columns, so
     nothing steps in past them */
  const rulerInset = rulersShown && !docked ? RULER_PX : 0
  const hasSelection = useStore((s) => s.selectedIds.length > 0)

  const fixedChrome = chromeLayout(layersOpen, propertiesShown, 0, docked, personalDesktop, false)
  const stageMinimum = personalDesktop ? PERSONAL_STAGE_MIN : DOCKED_STAGE_MIN
  const layers = fitLayersWidth(
    savedLayersWidth,
    viewportWidth,
    fixedChrome.left + fixedChrome.right + rulerInset + (docked ? stageMinimum : 0),
    personalDesktop ? PERSONAL_LAYERS_LIMITS : undefined,
  )
  const toolsEnd = (layersOpen ? layers.width : RAIL_W) + PERSONAL_TOOLS_W
  const propertiesFloat = personalDesktop && viewportWidth < toolsEnd + PERSONAL_PROPERTIES_W + PERSONAL_STAGE_MIN
  const personalPropertiesVisible = !propertiesFloat || openFloatingProperties || presetsShown
  const chrome = chromeLayout(layersOpen, propertiesShown, layers.width, docked, personalDesktop, !propertiesFloat)
  const activityOnWindow =
    isMobile ||
    (personalDesktop && viewportWidth - chrome.left - chrome.right < PERSONAL_ACTIVITY_WIDTH + FLOAT_GAP * 2)

  function toggleInspector() {
    const s = useStore.getState()
    if (!selectedFrame) s.setPagePanelOpen(!s.pagePanelOpen)
    else if (propertiesShown && !isMobile) s.closeProperties()
    else if (elementPicked || canvasPicks) s.openElementPanel()
    else s.openInspector()
  }

  /* the desktop shell's View menu: its toggles act here, and it mirrors
     their state; leaving the canvas disables its canvas items */
  useEffect(
    () =>
      onViewCommand((command) => {
        const s = useStore.getState()
        if (command === 'rulers') s.toggleRulers()
        else if (command === 'ui' && hideUiActive) toggleHideUi()
        else if (command === 'layers') s.setLayersOpen(!s.layersOpen)
        else if (command === 'agents') setShowActivity((open) => !open)
      }),
    [hideUiActive],
  )
  useEffect(() => {
    syncViewMenu({
      canvas: true,
      rulers,
      ui: !uiHidden,
      uiToggle: hideUiActive,
      layers: layersOpen,
      agents: showActivity,
      selection: hasSelection,
    })
  }, [rulers, uiHidden, hideUiActive, layersOpen, showActivity, hasSelection])
  useEffect(() => () => syncViewMenu(NO_CANVAS), [])
  const chromeVars = {
    '--chrome-top': personalDesktop || isMobile ? '0px' : `${(docked ? DOCKED_BAR_H : BAR_H) + rulerInset}px`,
    '--rail-left': `${chrome.toolRail + rulerInset}px`,
    '--personal-properties-width': `${PERSONAL_PROPERTIES_W}px`,
    '--personal-compact-properties-width': `${PERSONAL_COMPACT_PROPERTIES_W}px`,
    '--personal-stage-min': `${PERSONAL_STAGE_MIN}px`,
    /* what floats over the canvas (the zoom pill, toasts) keeps clear of a
       docked column's edge */
    '--chrome-left': `${chrome.left + (docked ? FLOAT_GAP : 0)}px`,
    '--chrome-right': `${chrome.right + (docked ? FLOAT_GAP : 0)}px`,
  } as CSSProperties
  /* what the bar and the floating chrome cover of the stage, which spans the
     whole window; phones open their panels as sheets over everything */
  const stageInsets: StageInsets =
    personal && isMobile && !uiHidden
      ? { top: 54, right: 0, bottom: 105, left: 0 }
      : isMobile || uiHidden || docked
        ? NO_INSETS
        : { top: BAR_H + rulerInset, right: chrome.right, bottom: 0, left: chrome.left + rulerInset }
  /* docked, the stage is the gap between the bar and the columns; ⌘. gives
     it the whole window back */
  const stageBounds: StageInsets | undefined =
    docked && !uiHidden
      ? { top: personalDesktop ? 0 : DOCKED_BAR_H, right: chrome.right, bottom: 0, left: chrome.left }
      : undefined
  const meFace = {
    name: me.name,
    image: avatarUrl(session?.user.image),
    color: presences[me.clientId]?.color ?? 'var(--brand)',
  }

  function openConnect() {
    posthog.capture('agent_connection_opened')
    setShowConnect(true)
  }

  /* the id in the URL isn't a canvas — a typo, a stale link, or one someone
     just deleted. Say so plainly rather than opening a canvas shell that
     can't load anything and never will. */
  if (canvasNotFound) {
    return (
      <AuthScreen>
        <AuthCard title={t('canvas.notFoundTitle')} align="center">
          <AuthCardText>{t('canvas.notFoundBody', { id: canvasId })}</AuthCardText>
          <Button className="self-center" onClick={() => navigate('/')}>
            {t('canvas.backToCanvases')}
          </Button>
        </AuthCard>
      </AuthScreen>
    )
  }

  return (
    /* --app-inset is 0 normally; the impersonation shell raises it so this
       fixed layer starts below the banner instead of under it */
    <div
      className={cn('fixed inset-x-0 bottom-0 top-[var(--app-inset,0px)] bg-canvas', mobileGuest && 'flex flex-col')}
      data-personal-canvas={personal ? (personalDesktop ? 'docked' : 'compact') : undefined}
    >
      {personal ? (
        <header
          data-personal-document-bar
          data-collapsed={personalDesktop && !layersOpen ? '' : undefined}
          className={cn('absolute top-0 left-0 z-40 flex min-w-0 items-center gap-1 px-2', uiHidden && 'hidden')}
          style={personalDesktop ? { width: chrome.toolRail } : undefined}
        >
          <MainMenu
            trigger={
              <ToolbarButton aria-label={t('actions.mainMenu')} title={t('actions.mainMenu')}>
                <DoopMark size={16} />
              </ToolbarButton>
            }
          />
          <div data-personal-document-name className="min-w-0 flex-1">
            <CanvasName readOnly={readOnly} />
          </div>
          {personalDesktop && layersOpen && (
            <>
              <span role="status" title={t(connected ? 'canvas.autoSaved' : 'canvas.reconnecting')}>
                <span className="sr-only">{t(connected ? 'canvas.autoSaved' : 'canvas.reconnecting')}</span>
                {connected ? <CheckIcon className="size-3 text-success" /> : <ToastSpinner />}
              </span>
              <ToolbarButton
                aria-label={t('panels.layersCollapsePanel')}
                title={t('panels.layersCollapsePanel')}
                onClick={() => useStore.getState().setLayersOpen(false)}
              >
                <PanelCollapseIcon />
              </ToolbarButton>
            </>
          )}
          {!personalDesktop && (
            <>
              {presetsShown && (
                <ToolbarButton aria-label={t('personal.framePresets')} onClick={() => setShowMobilePresets(true)}>
                  <FrameIcon />
                </ToolbarButton>
              )}
              <ToolbarButton aria-label={t('canvas.layers')} onClick={() => setShowMobileLayers(true)}>
                <LayersIcon />
              </ToolbarButton>
              <ToolbarButton aria-label={t('canvas.canvasActions')} onClick={() => setShowMobileActions(true)}>
                <MoreHorizontalIcon />
              </ToolbarButton>
            </>
          )}
        </header>
      ) : (
        <TopBar
          variant={docked ? 'docked' : 'canvas'}
          className={cn(uiHidden && 'hidden')}
          style={rulerInset ? { top: rulerInset, left: rulerInset } : undefined}
        >
          <div className="flex min-w-0 items-center gap-2">
            <BarPill className="min-w-0 gap-1 pr-3 pl-1">
              <MainMenu
                trigger={
                  <Button
                    variant="bare"
                    size="icon-sm"
                    className={barPillIconBtn}
                    aria-label={t('actions.mainMenu')}
                    title={t('actions.mainMenu')}
                  >
                    <DoopMark size={14} />
                  </Button>
                }
              />
              <CanvasName readOnly={readOnly} />
              {readOnly && (
                <Badge tone="outline" title={t('canvas.readOnlyBadgeTitle')}>
                  {role === 'comment' ? t('canvas.canComment') : t('canvas.viewOnly')}
                </Badge>
              )}
              <CanvasIdMenu canvasId={canvasId} onCopied={showToast} />
              {connected ? (
                /* nothing to save for someone who can only look */
                !readOnly && (
                  <span className="ml-1 whitespace-nowrap text-ink-faint max-lg:hidden">{t('canvas.autoSaved')}</span>
                )
              ) : (
                <span className="ml-1 whitespace-nowrap text-accent-ink">{t('canvas.reconnecting')}</span>
              )}
            </BarPill>
          </div>
          {/* the presence pill takes the bar's true centre from 1180px; below
            that the actions need it, so the pill sits in the room between the
            title and them, its status line truncating. A phone has no room. */}
          <div
            className={cn(
              'flex min-w-0 flex-1 justify-center max-sm:hidden min-[1180px]:absolute min-[1180px]:left-1/2 min-[1180px]:flex-none min-[1180px]:-translate-x-1/2',
              docked ? 'min-[1180px]:top-1' : 'min-[1180px]:top-3.5',
            )}
          >
            {!personal && <LivePresence me={meFace} others={others} onRenameSelf={() => setRenaming(true)} />}
          </div>
          <div className="ml-auto flex flex-none items-center gap-2 max-md:hidden">
            {!guest && (
              <BarPill>
                {!readOnly && !personal && (
                  <>
                    <Button
                      variant="bare"
                      className={barPillBtn}
                      onClick={() => setShowImport(true)}
                      title={t('canvas.importTitle')}
                    >
                      <ImportIcon className="size-3.5" />
                      {t('canvas.import')}
                    </Button>
                    <BarDivider className="mx-0.5" />
                  </>
                )}
                <Button variant="bare" className={barPillBtn} onClick={openExport} title={t('canvas.exportTitle')}>
                  <ExportIcon className="size-3.5" />
                  {t('canvas.export')}
                </Button>
              </BarPill>
            )}
            <BarPill>
              {!guest && !personal && (
                <Button variant="bare" className={barPillBtn} onClick={() => setShowShare(true)}>
                  <ShareUpIcon className="size-3.5" />
                  {t('canvas.share')}
                </Button>
              )}
              <Tooltip label={playFrom ? `${presentLabel} · ${PRESENT_SHORTCUT_HINT}` : presentLabel} side="bottom">
                <span className="inline-flex">
                  <Button
                    variant="bare"
                    size="icon-sm"
                    className={barPillIconBtn}
                    aria-label={t('canvas.presentPrototypeLabel')}
                    disabled={!playFrom}
                    onClick={present}
                  >
                    <PlayIcon className="size-3.5" />
                  </Button>
                </span>
              </Tooltip>
            </BarPill>
            {/* the bar's one black action — it opens the MCP connection modal;
              an agent connected through a view or comment link could not
              change anything, so readers are not offered it */}
            {!readOnly && !personal && (
              <Button
                variant="primary"
                className={cn(docked ? barPrimaryCompactBtn : barPrimaryBtn, 'shadow-ring')}
                onClick={openConnect}
              >
                <PlusIcon className="size-3.5" strokeWidth={1.4} />
                {t('canvas.connectAi')}
              </Button>
            )}
          </div>
          <div className="ml-auto hidden shrink-0 items-center gap-1.5 max-md:flex">
            {!readOnly && !personal && (
              <Button
                variant="primary"
                className={cn(docked ? barPrimaryCompactBtn : barPrimaryBtn, 'shadow-ring')}
                onClick={openConnect}
              >
                <PlusIcon className="size-3.5" strokeWidth={1.4} />
                <span className="max-sm:hidden">{t('canvas.connectAi')}</span>
                <span className="sm:hidden">{t('canvas.connectAiShort')}</span>
              </Button>
            )}
            <Tooltip label={t('canvas.canvasActions')} side="bottom" align="end">
              <Button
                variant="ghost"
                size="icon"
                className={barIconBtn}
                aria-label={t('canvas.canvasActions')}
                onClick={() => setShowMobileActions(true)}
              >
                <MoreHorizontalIcon className="size-4" />
              </Button>
            </Tooltip>
          </div>
        </TopBar>
      )}

      {/* the canvas runs under the transparent top bar to the window's top
          edge; the floating chrome gets its own layer that starts below the
          bar, so every panel offset stays measured from there */}
      <div
        className={cn('overflow-hidden', mobileGuest ? 'relative min-h-0 flex-1' : 'absolute inset-0')}
        style={chromeVars}
      >
        {find && !presenting && !uiHidden && <FindBar mode={find} step={findStep} onClose={() => setFind(null)} />}
        <Stage
          onAddFrame={addFrame}
          insets={stageInsets}
          bounds={stageBounds}
          docked={docked}
          personalDesktop={personalDesktop}
          extraTools={personalDesktop && !readOnly ? <ShaderLibrary /> : undefined}
          hideTools={mobileGuest && !!loadedCanvasId && guestSheetExpanded}
        />
        <div
          className={cn(
            'pointer-events-none absolute inset-x-0 bottom-0 top-[50px] max-md:top-14',
            uiHidden && 'hidden',
          )}
          /* panel offsets are measured from this layer, so moving it past
             the rulers moves every panel with it */
          style={rulerInset || docked ? { top: 'var(--chrome-top)', left: rulerInset } : undefined}
        >
          {/* a panel or card that fails outside its own Panel boundary takes
              the floating chrome down, not the board under it */}
          <ErrorBoundary>
            <div className="pointer-events-none absolute top-3.5 right-[var(--chrome-right)] z-30 flex flex-col items-end gap-2 transition-[right] duration-150 [&>*]:pointer-events-auto max-md:top-[56px] max-md:right-2 max-md:left-2">
              {pendingProposal && mutedProposal !== pendingProposal.id && !(showActivity && panelTab === 'memory') && (
                <div className="flex items-center rounded-pill bg-surface shadow-ring">
                  <Button
                    variant="bare"
                    className="h-8 pr-1 pl-3 text-label font-medium text-ink hover:bg-transparent hover:text-ink"
                    onClick={() => {
                      useStore.getState().setPanelTab('memory')
                      setShowActivity(true)
                    }}
                  >
                    <DoopMark size={12} /> {t('canvas.memorySuggestionReview')}
                  </Button>
                  <Button
                    variant="bare"
                    size="icon-sm"
                    className="mr-1 size-6 rounded-row text-ink-faint"
                    title={t('canvas.hideForNow')}
                    aria-label={t('canvas.hideForNow')}
                    onClick={() => setMutedProposal(pendingProposal.id)}
                  >
                    <XIcon className="size-3" />
                  </Button>
                </div>
              )}
              {decisionToast && (
                <Button
                  variant="bare"
                  className="max-w-full items-center gap-2.5 whitespace-normal rounded-card bg-surface px-3.5 py-2.5 text-left font-normal shadow-pop transition-shadow hover:bg-surface hover:shadow-ring-hover sm:max-w-[320px] [&_svg]:text-ink-soft"
                  title={t('canvas.openMemory')}
                  onClick={() => {
                    useStore.getState().setPanelTab('memory')
                    setShowActivity(true)
                    setDecisionToast(null)
                  }}
                >
                  <BrainIcon className="size-4" />
                  <span>
                    <b className="block text-body font-medium text-ink">{t('canvas.savedToMemory')}</b>
                    <span className="mt-[1px] block text-label text-ink-soft">{decisionToast}</span>
                  </span>
                </Button>
              )}
              {!personal && !readOnly && !isMobile && (
                <ErrorBoundary>
                  <Onboarding canvasId={canvasId} />
                </ErrorBoundary>
              )}
            </div>
            {/* the presence pill in the bar already carries each agent's status
                line; this per-agent stack is only for windows too narrow for it */}
            {!personal && <WorkingNow style={{ left: chrome.left }} className="min-[1180px]:hidden" />}
            {!personal && !readOnly && isMobile && (
              <ErrorBoundary>
                <Onboarding canvasId={canvasId} />
              </ErrorBoundary>
            )}
            {!mobileGuest && <AccessBanner guest={guest} onSignUp={onSignUp} onSignIn={onSignIn} />}
            {!isMobile &&
              (layersOpen ? (
                <LayersPanel
                  onAddFrame={addFrame}
                  surface={panelSurface}
                  collapseInTitle={personalDesktop}
                  resize={{
                    label: t('canvas.resizeLayers'),
                    edge: 'right',
                    width: layers.width,
                    min: personalDesktop ? PERSONAL_LAYERS_LIMITS.min : LAYERS_MIN,
                    max: layers.max,
                    onResize: setLayersWidth,
                  }}
                />
              ) : (
                <LayersRailToggle docked={docked} />
              ))}
            {!guest && (
              <ActivityDock
                canvasId={canvasId}
                open={showActivity}
                onOpenChange={setShowActivity}
                left={activityOnWindow ? 8 : docked ? chrome.left + FLOAT_GAP : chrome.left}
                right={activityOnWindow ? 8 : chrome.right + FLOAT_GAP}
              />
            )}
            {personalDesktop && (
              <header
                data-personal-inspector-bar
                data-collapsed={personalPropertiesVisible ? undefined : ''}
                data-stack-controls={
                  !personalPropertiesVisible && viewportWidth - chrome.left < PERSONAL_COMPACT_PROPERTIES_W
                    ? ''
                    : undefined
                }
                className="pointer-events-auto absolute top-0 right-0 z-[38] flex items-center gap-1 px-3"
              >
                {propertiesFloat && (
                  <ToolbarButton
                    aria-label={t(personalPropertiesVisible ? 'personal.hideProperties' : 'personal.showProperties')}
                    title={t(personalPropertiesVisible ? 'personal.hideProperties' : 'personal.showProperties')}
                    aria-expanded={personalPropertiesVisible}
                    onClick={() => {
                      if (presetsShown) useStore.getState().setTool('select')
                      setOpenFloatingProperties(!personalPropertiesVisible)
                    }}
                  >
                    <SlidersIcon />
                  </ToolbarButton>
                )}
                {personalPropertiesVisible && (
                  <>
                    <CanvasIdMenu canvasId={canvasId} onCopied={showToast} />
                    <ToolbarButton
                      title={t('canvas.exportTitle')}
                      aria-label={t('canvas.exportTitle')}
                      onClick={openExport}
                    >
                      <ExportIcon />
                    </ToolbarButton>
                    <ToolbarButton
                      aria-label={presentLabel}
                      title={presentLabel}
                      disabled={!playFrom}
                      onClick={present}
                    >
                      <PlayIcon />
                    </ToolbarButton>
                    {!propertiesShown && selectedFrame && (
                      <ToolbarButton
                        aria-label={t('canvas.inspectFrame')}
                        title={t('canvas.inspectFrame')}
                        onClick={toggleInspector}
                      >
                        <SlidersIcon />
                      </ToolbarButton>
                    )}
                  </>
                )}
              </header>
            )}
            {personalDesktop && presetsShown && <FramePresetsPanel surface="docked" />}
            {!isMobile &&
              personalPropertiesVisible &&
              !presetsShown &&
              !readOnly &&
              selectedFrame &&
              panelElement &&
              !deferPanel && (
                <ElementPanel
                  /* never keyed: picking the next element, in this frame or
                   another, swaps the values in place instead of remounting */
                  frame={selectedFrame}
                  selector={panelElement.selector}
                  canvasPicks={canvasPicks}
                  surface={panelSurface}
                  style={{ right: chrome.properties }}
                  className={personalDesktop ? 'personal-properties' : undefined}
                />
              )}
            {!isMobile &&
              personalPropertiesVisible &&
              !presetsShown &&
              !readOnly &&
              selectedFrame &&
              frameInspectorShown &&
              !panelElement &&
              !deferPanel && (
                <Inspector
                  frame={selectedFrame}
                  palettePicks={palettePicks}
                  surface={panelSurface}
                  style={{ right: chrome.properties }}
                  className={personalDesktop ? 'personal-properties' : undefined}
                />
              )}
            {!isMobile && personalPropertiesVisible && !presetsShown && pageShown && (
              <PagePanel
                surface={panelSurface}
                style={{ right: chrome.properties }}
                persistent={personalDesktop}
                className={personalDesktop ? 'personal-properties' : undefined}
              />
            )}
            {!isMobile && !personal && (
              <SideRail
                style={{ right: chrome.island }}
                docked={docked}
                inspectorOpen={propertiesShown}
                inspectorAvailable={!readOnly}
                inspectTarget={selectedFrame ? (elementPicked || canvasPicks ? 'element' : 'frame') : 'page'}
                onToggleInspector={toggleInspector}
                guest={guest}
              />
            )}
          </ErrorBoundary>
        </div>
      </div>

      {guest && loadedCanvasId && (
        <MobileGuestSheet
          launcherVisible={mobileGuest && !uiHidden}
          expanded={guestSheetExpanded}
          onExpandedChange={setGuestSheetExpanded}
        />
      )}
      {isMobile && (
        <>
          {personal && (
            <Sheet open={showMobilePresets && presetsShown && !uiHidden} onOpenChange={setShowMobilePresets}>
              <SheetContent
                side="bottom"
                showCloseButton={false}
                className="h-[min(70svh,560px)] gap-0 overflow-hidden rounded-t-panel p-0"
              >
                <SheetTitle className="sr-only">{t('personal.framePresets')}</SheetTitle>
                <FramePresetsPanel surface="inline" onClose={() => setShowMobilePresets(false)} />
              </SheetContent>
            </Sheet>
          )}
          <Sheet open={showMobileActions} onOpenChange={setShowMobileActions}>
            <SheetContent
              side="bottom"
              className="gap-0 overflow-hidden rounded-t-panel border-line bg-surface p-0 pb-[env(safe-area-inset-bottom)] shadow-pop"
            >
              <div className="border-b border-line-soft px-5 py-4 pr-14">
                <SheetTitle className="text-heading font-semibold">{t('canvas.canvasActions')}</SheetTitle>
                <SheetDescription className="mt-1 text-copy text-ink-soft">
                  {t('canvas.canvasActionsDescription')}
                </SheetDescription>
              </div>
              {/* the same glyphs as the desktop bar and islands; pages live
                  in the Layers sheet, as on desktop */}
              <div className="grid gap-2 p-4 [&_svg]:size-3.5 [&_svg]:text-ink-soft">
                <Button
                  variant="ghost"
                  className="h-11 justify-start gap-2.5 border-line bg-surface px-4"
                  onClick={() => {
                    setShowMobileActions(false)
                    setShowMobileLayers(true)
                  }}
                >
                  <LayersIcon /> {t('canvas.layers')}
                </Button>
                {personal && !readOnly && (
                  <Button
                    variant="ghost"
                    className="h-11 justify-start gap-2.5 border-line bg-surface px-4"
                    onClick={() => {
                      setShowMobileActions(false)
                      toggleInspector()
                    }}
                  >
                    <SlidersIcon /> {t(selectedFrame ? 'canvas.inspectFrame' : 'canvas.pageSettings')}
                  </Button>
                )}
                {!readOnly && !personal && (
                  <Button
                    variant="ghost"
                    className="h-11 justify-start gap-2.5 border-line bg-surface px-4"
                    onClick={() => {
                      setShowMobileActions(false)
                      setShowImport(true)
                    }}
                  >
                    <ImportIcon /> {t('canvas.importWebsite')}
                  </Button>
                )}
                {!guest && !personal && (
                  <Button
                    variant="ghost"
                    className="h-11 justify-start gap-2.5 border-line bg-surface px-4"
                    onClick={() => {
                      setShowMobileActions(false)
                      setShowShare(true)
                    }}
                  >
                    <ShareIcon /> {t('canvas.shareCanvas')}
                  </Button>
                )}
                {/* the phone's tool strip has no room for the Edit / Prototype
                    switch, so Prototype mode toggles here */}
                <Button
                  variant="ghost"
                  className="h-11 justify-start gap-2.5 border-line bg-surface px-4 aria-pressed:bg-paper-deep"
                  aria-pressed={prototypeMode}
                  onClick={() => {
                    setShowMobileActions(false)
                    useStore.getState().setPrototypeMode(!prototypeMode)
                  }}
                >
                  <PrototypeModeIcon /> {prototypeMode ? t('canvas.leavePrototypeMode') : t('canvas.prototypeMode')}
                </Button>
                {/* the bar's Play button, from the selected frame or the start */}
                <Button
                  variant="ghost"
                  className="h-11 justify-start gap-2.5 border-line bg-surface px-4"
                  disabled={!playFrom}
                  onClick={() => {
                    setShowMobileActions(false)
                    present()
                  }}
                >
                  <PlayIcon /> {presentLabel}
                </Button>
                {!guest && (
                  <Button
                    variant="ghost"
                    className="h-11 justify-start gap-2.5 px-4 text-ink-soft"
                    onClick={() => navigate('/settings')}
                  >
                    <GearIcon /> {t('shell.settings')}
                  </Button>
                )}
              </div>
            </SheetContent>
          </Sheet>
          <Sheet open={showMobileLayers && !uiHidden} onOpenChange={setShowMobileLayers}>
            <SheetContent
              side="bottom"
              showCloseButton={false}
              /* the first focusable is the panel's close button, whose
                 tooltip would pop on the sheet's auto-focus; the finger is
                 the focus on a phone anyway */
              onOpenAutoFocus={(e) => e.preventDefault()}
              className="max-h-[calc(100svh-56px)] gap-0 overflow-hidden rounded-t-panel border-line bg-surface p-0 shadow-pop data-[side=bottom]:h-[min(78svh,680px)]"
            >
              <SheetTitle className="sr-only">{t('canvas.layers')}</SheetTitle>
              <LayersPanel onAddFrame={addFrame} surface="inline" onClose={() => setShowMobileLayers(false)} />
            </SheetContent>
          </Sheet>
          {/* ⌘. closes both sheets (and their backdrops) for the moment only:
              the open state they read from is untouched, so they are back
              as they were when ⌘. restores the chrome */}
          <Sheet
            open={
              !readOnly &&
              !presetsShown &&
              !deferPanel &&
              !uiHidden &&
              (selectedFrame ? inspectorOpen || (personal && !!panelElement) : personal && pageShown)
            }
            /* closing the sheet keeps the frame selected: tapping its name
               brings the properties back, as it first opened them */
            onOpenChange={(open) => {
              if (!open) {
                const s = useStore.getState()
                if (!selectedFrame) s.setPagePanelOpen(false)
                else if (personal && panelElement) s.closeProperties()
                else s.setInspectorOpen(false)
              }
            }}
          >
            <SheetContent
              side="bottom"
              showCloseButton={false}
              /* no focus ring on the first tab or field as the sheet rises,
                 as in the Layers sheet: the finger is the focus on a phone */
              onOpenAutoFocus={(e) => e.preventDefault()}
              className="max-h-[calc(100svh-56px)] gap-0 overflow-hidden rounded-t-panel border-line bg-surface p-0 shadow-pop data-[side=bottom]:h-[min(78svh,680px)]"
            >
              <SheetTitle className="sr-only">
                {t(selectedFrame ? 'canvas.frameInspector' : 'canvas.pageSettings')}
              </SheetTitle>
              {selectedFrame ? (
                personal && panelElement ? (
                  <ElementPanel
                    frame={selectedFrame}
                    selector={panelElement.selector}
                    canvasPicks={canvasPicks}
                    surface="inline"
                  />
                ) : (
                  <Inspector frame={selectedFrame} palettePicks={palettePicks} surface="inline" />
                )
              ) : (
                personal && <PagePanel surface="inline" />
              )}
            </SheetContent>
          </Sheet>
        </>
      )}

      {!personal && renaming && <RenameSelfModal current={me.name} onClose={() => setRenaming(false)} />}
      {/* ?connect=1 and ?import=1 can ask for these on any link; only an editor gets them */}
      {!personal && showConnect && editorReady && (
        <ConnectModal canvasId={canvasId} onClose={() => setShowConnect(false)} />
      )}
      {presenting && <PresentMode frameId={presenting} onClose={() => setPresenting(null)} />}
      {paletteOpen && (
        <CommandPalette
          onClose={() => setPaletteOpen(false)}
          onAsk={
            personal || guest || readOnly
              ? null
              : (prompt) => {
                  useStore.getState().setComposerDraft(canvasId, prompt)
                  openAgent()
                }
          }
        />
      )}
      {shortcutsOpen && <ShortcutsSheet onClose={() => setShortcutsOpen(false)} />}
      {linkOpen && <LinkDialog onClose={() => setLinkOpen(false)} />}
      {historyFrame && <FrameHistoryModal frame={historyFrame} onClose={() => setHistoryFrame(null)} />}
      <Input
        ref={placeImageRef}
        type="file"
        accept="image/*,.svg,.pdf,application/pdf"
        multiple
        hidden
        tabIndex={-1}
        aria-hidden
        onChange={(e) => {
          const files = [...(e.target.files ?? [])]
          e.target.value = ''
          const incoming = splitIncoming(files)
          if (!hasIncoming(incoming)) return
          pasteFilesCentered(canvasId, incoming).catch((err: Error) =>
            showToast(translate('canvas.pasteImageFailed', { error: err.message })),
          )
        }}
      />
      {!personal && showShare && canvas && (
        <ShareModal
          key={canvas.id}
          canvas={canvas}
          onChange={(patch) => {
            const current = useStore.getState().canvas
            if (current?.id === canvasId) useStore.getState().setCanvas({ ...current, ...patch })
          }}
          onClose={() => setShowShare(false)}
          onCopied={() => {
            setShowShare(false)
            showToast(t('canvas.linkCopied'))
          }}
        />
      )}
      {!personal && limitWall && (
        <LimitWall
          canvasId={canvasId}
          onClose={() => useStore.getState().setLimitWall(false)}
          onOpenConnect={() => {
            useStore.getState().setLimitWall(false)
            posthog.capture('agent_connection_opened')
            setShowConnect(true)
          }}
        />
      )}
      {exporting && (
        <ExportModal
          frames={exporting.frames}
          initialSelection={exporting.selected}
          onClose={() => setExporting(null)}
        />
      )}
      {!personal && showImport && editorReady && (
        <ImportModal
          canvasId={canvasId}
          installPass={ghInstallPass}
          installError={ghInstallError}
          initialSource={importRequested && importRequested !== '1' ? importRequested : null}
          onClose={() => {
            setShowImport(false)
            setGhInstallPass(null)
          }}
          onDone={(frameIds, failedCount) => {
            setShowImport(false)
            select(frameIds[0] ?? null)
            const imported = t('canvas.itemsImported', { count: frameIds.length })
            showToast(failedCount ? t('canvas.importedWithFailures', { imported, failed: failedCount }) : imported)
          }}
          onImporting={(frameCount) => {
            setShowImport(false)
            showToast(t('canvas.framesImporting', { count: frameCount }))
          }}
          onQueued={(cardCount, runner) => {
            setShowImport(false)
            setGhInstallPass(null)
            showToast(
              runner.kind === 'plan'
                ? t(runner.online ? 'canvas.cardsQueuedPlan' : 'canvas.cardsQueuedPlanOffline', { count: cardCount })
                : t('canvas.cardsQueued', { count: cardCount }),
            )
          }}
          onConnectAgent={() => {
            posthog.capture('agent_connection_opened')
            setShowConnect(true)
          }}
        />
      )}
      {updateReady ? (
        <Toast>
          {t('canvas.appUpdated')}
          <ToastAction onClick={() => location.reload()}>{t('canvas.reload')}</ToastAction>
        </Toast>
      ) : toast ? (
        <Toast>{toast}</Toast>
      ) : (
        storeNotice && (
          <Toast>
            {storeNotice.busy && <ToastSpinner />}
            {storeNotice.text}
          </Toast>
        )
      )}
      {!personal && <CardFailureNotices />}
    </div>
  )
}

/** Your display name, the identity on your cursor and in the feed. It lives on
 *  the account, so saving it updates the account and rejoins the canvas. */
function RenameSelfModal({ current, onClose }: { current: string; onClose: () => void }) {
  const t = useT()
  const [draft, setDraft] = useState(current)
  const [busy, setBusy] = useState(false)
  const clean = draft.trim()

  function save() {
    if (!clean || clean === current || busy) return onClose()
    setBusy(true)
    authClient.updateUser({ name: clean }).then(
      () => {
        setName(clean)
        location.reload()
      },
      (err: unknown) => {
        console.error(err)
        setBusy(false)
      },
    )
  }

  return (
    <Modal size="sm" onClose={onClose}>
      <>
        <ModalTitle>{t('canvas.displayNameTitle')}</ModalTitle>
        <ModalLede>{t('canvas.displayNameLede')}</ModalLede>
        <Field className="mt-5" label={t('canvas.name')} labelVariant="form" htmlFor="display-name">
          <Input
            id="display-name"
            autoFocus
            value={draft}
            maxLength={60}
            disabled={busy}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && save()}
          />
        </Field>
        <ModalActions>
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" disabled={busy || !clean || clean === current} onClick={save}>
            {busy ? t('canvas.saving') : t('canvas.saveName')}
          </Button>
        </ModalActions>
      </>
    </Modal>
  )
}

/* The id badge in the bar opens a menu that copies the id (what agents hand
   the MCP tools) or the canvas link. */
function CanvasIdMenu({ canvasId, onCopied }: { canvasId: string; onCopied: (msg: string) => void }) {
  const t = useT()
  async function copy(text: string, msg: string) {
    try {
      await navigator.clipboard.writeText(text)
      onCopied(msg)
    } catch {
      onCopied(t('canvas.copyFailed'))
    }
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {/* Pressable forwards the trigger's ref (Badge does not), so the menu
            anchors to the badge and focus returns to it on close */}
        <Pressable
          layout="inline"
          focus="ring"
          aria-label={t('canvas.canvasIdMenu')}
          title={t('canvas.canvasIdTitle')}
          className={cn(badgeVariants({ interactive: true }), 'max-md:hidden data-[state=open]:bg-current/10')}
        >
          {canvasId}
        </Pressable>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="bottom" align="start" width="sm">
        <DropdownMenuItem onSelect={() => void copy(canvasId, t('canvas.idCopied'))}>
          <CopyIcon size="rail" />
          {t('canvas.copyId')}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void copy(`${location.origin}/c/${canvasId}`, t('canvas.linkCopied'))}>
          <LinkIcon size="rail" />
          {t('canvas.copyLink')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/* The canvas title doubles as its rename field. */
function CanvasName({ readOnly }: { readOnly: boolean }) {
  const canvas = useStore((s) => s.canvas)
  return (
    <TopBarTitle
      pill
      readOnly={readOnly}
      loading={!canvas}
      value={canvas?.name ?? ''}
      onCommit={(name) => {
        if (!canvas) return
        api.renameCanvas(canvas.id, name).catch(console.error)
        useStore.getState().renameCanvasLocal(name)
      }}
    />
  )
}
