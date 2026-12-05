import { useEffect, useState } from 'react'

/* Mirrors --breakpoint-md in styles.css: below this the canvas swaps its
   rails for sheets and the dashboard hides its sidebar. Change both together. */
export const MOBILE_QUERY = '(max-width: 900px)'
export const PERSONAL_MOBILE_QUERY = '(width < 640px)'

/** The dashboard rail and canvas workspace use the breakpoint for their edition. */
export function useIsMobile(media = MOBILE_QUERY): boolean {
  const [mobile, setMobile] = useState(() => window.matchMedia(media).matches)

  useEffect(() => {
    const query = window.matchMedia(media)
    const sync = () => setMobile(query.matches)
    sync()
    query.addEventListener('change', sync)
    return () => query.removeEventListener('change', sync)
  }, [media])

  return mobile
}
