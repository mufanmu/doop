import { useState, type ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { useT } from '../lib/i18n'

/**
 * A frame's rendered preview (`/i/<id>.jpg?preview`) filling whatever box it
 * is given, with the two states a box must be able to show instead: nothing
 * to preview (`empty`), and a render that failed to load. A failed render
 * must look different from an empty canvas — silence here once made preview
 * outages undiagnosable. A different frame or revision retries the image.
 */
export function FramePreview({
  frameId,
  revision,
  empty,
  className,
}: {
  frameId?: string | null
  revision?: number
  /** what an empty box says; `null` for a plain blank (a tiny thumb) */
  empty?: ReactNode
  /** the fallback text's size and colour; the image itself always fills the box */
  className?: string
}) {
  const t = useT()
  const [failedSource, setFailedSource] = useState<string | null>(null)
  const fallback = (text: ReactNode) =>
    text === null ? null : (
      <span className={cn('grid h-full w-full place-items-center text-label text-ink-faint', className)}>{text}</span>
    )
  if (!frameId) return fallback(empty === undefined ? t('home.emptyCanvasPreview') : empty)
  const source = `/i/${frameId}.jpg?preview${revision === undefined ? '' : `&v=${revision}`}`
  if (failedSource === source) return fallback(t('home.previewUnavailable'))
  return (
    <img
      src={source}
      alt=""
      loading="lazy"
      className="h-full w-full object-cover object-top"
      onError={() => setFailedSource(source)}
    />
  )
}

/** The well per size: xs sits in a table row or menu item, sm leads a list
 *  row, md is a strip tile that takes its column's width. */
const THUMB_SIZE = {
  xs: 'h-[22px] w-[34px]',
  sm: 'h-10 w-16',
  md: 'h-24 w-full',
} as const

type FrameThumbSize = keyof typeof THUMB_SIZE

/**
 * A `FramePreview` in a boxed well: the one thumbnail a list row, menu item
 * or frame strip shows, so every list draws the same corner, ring and fill.
 */
export function FrameThumb({
  frameId,
  revision,
  size = 'sm',
  empty,
  className,
}: {
  frameId?: string | null
  revision?: number
  size?: FrameThumbSize
  /** what an empty well says; defaults per size, `null` for a plain blank */
  empty?: ReactNode
  /** placement only (margins, flex); the box comes from `size` */
  className?: string
}) {
  const t = useT()
  const emptyLabel =
    empty === undefined
      ? size === 'xs'
        ? null
        : t(size === 'sm' ? 'home.emptyPreview' : 'home.emptyCanvasPreview')
      : empty
  return (
    <span
      className={cn(
        'grid flex-none place-items-center overflow-hidden rounded-row bg-paper-deep shadow-ring',
        THUMB_SIZE[size],
        className,
      )}
      aria-hidden
    >
      <FramePreview frameId={frameId} revision={revision} empty={emptyLabel} className="text-micro" />
    </span>
  )
}
