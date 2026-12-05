import { snapshotFrame } from '../frameBridge'

/** Read visible shader pixels from the same snapshot used by artboard export. */
export async function shaderPalette(frameId: string, selector: string): Promise<string[]> {
  const snapshot = await snapshotFrame(frameId)
  if (!snapshot?.html) return []
  const fragment = document.createElement('template')
  fragment.innerHTML = snapshot.html
  const data = fragment.content.querySelector(selector)?.getAttribute('src')
  if (!data?.startsWith('data:image/png;base64,')) return []

  const image = new Image()
  image.src = data
  await image.decode()
  const sample = document.createElement('canvas')
  sample.width = 32
  sample.height = 24
  const context = sample.getContext('2d')
  if (!context) return []
  context.drawImage(image, 0, 0, sample.width, sample.height)
  const { data: pixels } = context.getImageData(0, 0, sample.width, sample.height)

  const buckets = new Map<number, { count: number; red: number; green: number; blue: number }>()
  for (let offset = 0; offset < pixels.length; offset += 4) {
    if (pixels[offset + 3]! < 128) continue
    const red = pixels[offset]!
    const green = pixels[offset + 1]!
    const blue = pixels[offset + 2]!
    const key = (red >> 5) * 64 + (green >> 5) * 8 + (blue >> 5)
    const bucket = buckets.get(key) ?? { count: 0, red: 0, green: 0, blue: 0 }
    bucket.count++
    bucket.red += red
    bucket.green += green
    bucket.blue += blue
    buckets.set(key, bucket)
  }
  return [...buckets.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, 5)
    .map(({ count, red, green, blue }) => {
      const channels = [red, green, blue].map((sum) =>
        Math.round(sum / count)
          .toString(16)
          .padStart(2, '0'),
      )
      return `#${channels.join('')}`
    })
}
