import { SHADOW_MARGIN, type ArtboardShadow } from '../../shared/artboardShadows'

/** The iframe draws the inner pixels. Draw only spill outside that viewport
 * here so viewport units, media queries and hit testing keep the same box. */
export function ArtboardShadows({ shadows, stack }: { shadows: ArtboardShadow[]; stack?: number }) {
  if (!shadows.length) return null
  return (
    <div
      data-artboard-shadows
      aria-hidden="true"
      className="pointer-events-none absolute overflow-hidden"
      style={{
        inset: -SHADOW_MARGIN,
        maskImage: 'linear-gradient(#000 0 0), linear-gradient(#000 0 0)',
        maskSize: `100% 100%, calc(100% - ${2 * SHADOW_MARGIN}px) calc(100% - ${2 * SHADOW_MARGIN}px)`,
        maskRepeat: 'no-repeat',
        maskPosition: 'center',
        maskComposite: 'exclude',
        zIndex: stack,
      }}
    >
      {shadows.map(({ box, clip, opacity, radius, shadow, scaleX, scaleY, rotation }, index) => (
        <div
          key={index}
          className="absolute overflow-hidden"
          style={{ left: clip.x + SHADOW_MARGIN, top: clip.y + SHADOW_MARGIN, width: clip.width, height: clip.height }}
        >
          <div
            className="absolute"
            style={{
              left: box.x - clip.x,
              top: box.y - clip.y,
              width: box.width,
              height: box.height,
              boxShadow: shadow,
              borderRadius: radius,
              opacity,
              transform: `rotate(${rotation}deg) scale(${scaleX}, ${scaleY})`,
            }}
          />
        </div>
      ))}
    </div>
  )
}
