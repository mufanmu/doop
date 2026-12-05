import { useEffect, useRef, useState } from 'react'

const COPIED_MS = 1500

/** Show feedback only after the browser has written the clipboard. */
export function useClipboardCopy(): [copied: boolean, copy: (text: string) => void] {
  const [copied, setCopied] = useState(false)
  const live = useRef({ mounted: false, timer: 0 })
  useEffect(() => {
    const state = live.current
    state.mounted = true
    return () => {
      state.mounted = false
      window.clearTimeout(state.timer)
    }
  }, [])
  const copy = (text: string) => {
    navigator.clipboard?.writeText(text).then(() => {
      const state = live.current
      if (!state.mounted) return
      setCopied(true)
      window.clearTimeout(state.timer)
      state.timer = window.setTimeout(() => setCopied(false), COPIED_MS)
    }, console.error)
  }
  return [copied, copy]
}
