import { create } from 'zustand'
import { useStore } from './store'

export interface CanvasGradientTarget {
  frameId: string
  selector: string
  index: number
}

/** One open set of handles. Paint itself is always kept in the frame's CSS. */
export const useCanvasGradientTarget = create<{ target: CanvasGradientTarget | null }>(() => ({ target: null }))

let stopWatching: (() => void) | undefined

export function setCanvasGradientTarget(target: CanvasGradientTarget | null) {
  stopWatching?.()
  stopWatching = undefined
  useCanvasGradientTarget.setState({ target })
  if (!target) return
  const root = target.selector === 'body' || target.selector === 'html'
  stopWatching = useStore.subscribe((state) => {
    const pick = state.selectedElement
    if (
      state.selectedId !== target.frameId ||
      state.selectedIds.length !== 1 ||
      state.selectedElements.length > 1 ||
      (root ? !!pick : pick?.selector !== target.selector) ||
      state.tool !== 'select'
    ) {
      setCanvasGradientTarget(null)
    }
  })
}
