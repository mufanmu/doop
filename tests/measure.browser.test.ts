import { beforeEach, describe, expect, it } from 'vitest'
import type { Page } from 'puppeteer-core'
import { findBrowserPath } from '../server/screenshot'
import { pagePerTest } from './browser'
import { canvasFrame, openCanvasPage, prepareCanvasPage, showCanvasPage } from './canvasPageFixture'

const BOXES = `<!doctype html><html><head><style>
  body { margin: 0 }
  div { position: absolute; background: #ddd }
  #a { left: 30px; top: 40px; width: 100px; height: 50px }
  #b { left: 190px; top: 40px; width: 60px; height: 50px }
  #flow { display: flex; align-items: center; gap: 20px; padding: 0 10px;
    left: 50px; top: 110px; width: 140px; height: 60px }
  #flow > div { position: static; width: 30px; height: 24px; background: #777 }
</style></head><body><div id="a"></div><div id="b"></div>
  <div id="flow"><div id="first"></div><div id="second"></div></div>
</body></html>`

/* ⌥ held with something selected shows the distances to what the pointer is over */
describe.skipIf(!findBrowserPath())('⌥ distances', () => {
  const pages = pagePerTest()
  let page: Page
  const LEFT = { ...canvasFrame({ id: 'left', name: 'Left', x: 0, y: 0, width: 300, height: 200 }), html: BOXES }
  const RIGHT = canvasFrame({ id: 'right', name: 'Right', x: 420, y: 50, width: 200, height: 100 })

  beforeEach(async () => {
    page = await pages.open()
    page.setDefaultTimeout(10_000)
    await page.setViewport({ width: 1600, height: 1000 })
  })

  async function openCanvas(personalLocal = false) {
    if (personalLocal) {
      await prepareCanvasPage(page, [LEFT, RIGHT])
      await showCanvasPage(page, [LEFT, RIGHT], '?fixturePersonalLocal')
    } else await openCanvasPage(page, [LEFT, RIGHT])
    // The default activity panel overlaps the point used to pick the left layer.
    const close = '[data-activity-dock] button[aria-label="Close panel"]'
    if (await page.$(close)) {
      await page.click(close)
      await page.waitForSelector(close, { hidden: true })
    }
  }

  /** a design point of a frame, on screen */
  async function pointIn(frame: 0 | 1, x: number, y: number) {
    return page.evaluate(
      (frame, x, y) => {
        const surface = document.querySelectorAll('[data-frame-surface]')[frame]!
        const r = surface.getBoundingClientRect()
        const scale = r.width / (surface as HTMLElement).offsetWidth
        return { x: r.left + x * scale, y: r.top + y * scale }
      },
      frame,
      x,
      y,
    )
  }
  async function moveTo(frame: 0 | 1, x: number, y: number) {
    const at = await pointIn(frame, x, y)
    await page.mouse.move(at.x, at.y, { steps: 3 })
  }
  async function distances() {
    return page.$$eval('[data-measure-distance]', (labels) =>
      labels.map((el) => `${el.getAttribute('data-measure-distance')}:${el.textContent}`),
    )
  }

  it('measures the gap from the selected frame to the one under the pointer', async () => {
    await openCanvas()
    await page.click('[data-frame-title]')
    await moveTo(1, 100, 50)
    expect(await distances()).toEqual([])
    await page.keyboard.down('Alt')
    await expect.poll(distances).toEqual(['x:120'])
    /* nothing to measure to over the selection itself */
    await moveTo(0, 280, 180)
    await expect.poll(distances).toEqual([])
    await moveTo(1, 100, 50)
    await expect.poll(distances).toEqual(['x:120'])
    await page.keyboard.up('Alt')
    await expect.poll(distances).toEqual([])
  })

  it('measures a picked element to its sibling, and to the frame from the element itself', async () => {
    await openCanvas()
    const a = await pointIn(0, 80, 65)
    expect(
      await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('[data-frame-surface]'), a),
    ).toBe(true)
    await page.mouse.click(a.x, a.y)
    await page.waitForSelector('[data-element-outline]')
    await page.keyboard.down('Alt')
    await moveTo(0, 220, 65)
    await expect.poll(distances).toEqual(['x:60'])
    await moveTo(0, 80, 65)
    await expect.poll(distances).toEqual(['x:30', 'x:170', 'y:40', 'y:110'])
    /* both picked: one box, measured to the frame even from the other's place */
    const b = await pointIn(0, 220, 65)
    await page.keyboard.up('Alt')
    await page.keyboard.down('Shift')
    await page.mouse.click(b.x, b.y)
    await page.keyboard.up('Shift')
    await page.waitForSelector('[data-picked-element]')
    await page.keyboard.down('Alt')
    await moveTo(0, 221, 66)
    await expect.poll(distances).toEqual(['x:30', 'x:50', 'y:40', 'y:110'])
    /* over another frame the frames are measured */
    await moveTo(1, 100, 50)
    await expect.poll(distances).toEqual(['x:120'])
    await moveTo(0, 80, 65)
    /* a drag owns ⌥ */
    await page.mouse.down()
    await expect.poll(distances).toEqual([])
    await page.mouse.up()
    await page.keyboard.up('Alt')
  })

  it('outlines the common Flex parent and lets Option highlight it as a measurement target', async () => {
    await openCanvas(true)
    const outline = '[data-flow-parent-outline]'
    const target = '[data-measured-flow-parent]'
    const first = await pointIn(0, 75, 140)
    const second = await pointIn(0, 125, 140)
    const absolute = await pointIn(0, 80, 65)
    await page.mouse.click(first.x, first.y)
    await page.waitForSelector(outline, { visible: true })
    const badge = '[data-element-size]'
    const sizeLabel = () => page.$eval(badge, (el) => el.textContent)
    await expect.poll(sizeLabel).toBe('30 × 24')

    await page.keyboard.down('Alt')
    await moveTo(0, 125, 140)
    await expect.poll(distances).toEqual(['x:20'])
    const labelGap = await page.evaluate(() => {
      const distance = document.querySelector('[data-measure-line="x"]')!.getBoundingClientRect()
      return (
        document.querySelector('[data-measure-distance="x"]')!.getBoundingClientRect().top -
        distance.top -
        distance.height / 2
      )
    })
    expect(labelGap).toBeCloseTo(6, 1)
    await page.waitForSelector(outline, { visible: true })
    expect(await page.$(target)).toBeNull()
    await moveTo(0, 75, 140)
    await page.waitForSelector(target)
    await page.waitForSelector(outline, { hidden: true })
    await page.keyboard.up('Alt')
    await page.waitForSelector(target, { hidden: true })

    await page.keyboard.down('Shift')
    await page.mouse.click(second.x, second.y)
    await page.waitForSelector('[data-picked-element]')
    await page.waitForSelector(outline)
    await expect.poll(sizeLabel).toBe('80 × 24')
    await page.mouse.click(absolute.x, absolute.y)
    await page.keyboard.up('Shift')
    await page.waitForSelector(outline, { hidden: true })
    await expect
      .poll(() => page.$$eval(badge, (labels) => labels.map((label) => label.textContent).sort()))
      .toEqual(['100 × 50', '80 × 24'])
  })

  it('resizes both selected siblings by their common grip and undoes the gesture as one edit', async () => {
    await openCanvas(true)
    const html = () => page.evaluate(() => window.canvasPageHarness.frameHtml('left'))
    const original = await html()
    const first = await pointIn(0, 80, 65)
    const second = await pointIn(0, 220, 65)
    await page.mouse.click(first.x, first.y)
    await page.waitForSelector('[data-element-outline]')
    await page.keyboard.down('Shift')
    await page.mouse.click(second.x, second.y)
    await page.keyboard.up('Shift')

    const grip = '[data-selection-group][data-selection-count="2"] [data-resize-handle="se"]'
    await page.waitForSelector(grip, { visible: true })
    const from = await page.$eval(grip, (el) => {
      const r = el.getBoundingClientRect()
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
    })
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(from.x + 24, from.y + 16, { steps: 5 })
    await page.mouse.up()
    await expect.poll(html).not.toBe(original)
    const resized = await page.evaluate(() => {
      const saved = new DOMParser().parseFromString(window.canvasPageHarness.frameHtml('left'), 'text/html')
      return ['a', 'b'].map((id) => {
        const node = saved.getElementById(id)
        return node && { width: parseFloat(node.style.width), height: parseFloat(node.style.height) }
      })
    })
    expect(resized[0]?.width).toBeGreaterThan(100)
    expect(resized[1]?.width).toBeGreaterThan(60)
    expect(resized[0]?.height).toBeGreaterThan(50)
    expect(resized[0]?.height).toBe(resized[1]?.height)

    await page.keyboard.down('Meta')
    await page.keyboard.press('z')
    await page.keyboard.up('Meta')
    await expect.poll(html).toBe(original)
  })

  it('snaps a mixed selection from the Flex grip and commits the displayed result once', async () => {
    await openCanvas(true)
    const html = () => page.evaluate(() => window.canvasPageHarness.frameHtml('left'))
    const original = await html()
    const absolute = await pointIn(0, 80, 65)
    const flex = await pointIn(0, 75, 140)
    await page.mouse.click(absolute.x, absolute.y)
    await page.waitForSelector('[data-element-outline]')
    await page.keyboard.down('Shift')
    await page.mouse.click(flex.x, flex.y)
    await page.keyboard.up('Shift')

    const flexGrip = '[data-selection-group][data-selection-count="1"] [data-resize-handle="se"]'
    const from = await pointIn(0, 90, 152)
    const to = await pointIn(0, 128, 168)
    await page.waitForSelector(flexGrip)
    expect(
      await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.getAttribute('data-resize-handle'), from),
    ).toBe('se')
    const badges = () =>
      page.$$eval('[data-selection-group] [data-element-size]', (nodes) => nodes.map((node) => node.textContent))
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    try {
      await page.mouse.move(to.x, to.y, { steps: 10 })
      await expect.poll(badges).toContain('70 × 42')
      await page.waitForSelector('[data-snap-guide]')
    } finally {
      await page.mouse.up()
    }
    await page.waitForSelector('[data-snap-guide]', { hidden: true })
    await expect.poll(html).not.toBe(original)
    expect(await badges()).toContain('70 × 42')
    await page.keyboard.down('Meta')
    await page.keyboard.press('z')
    await page.keyboard.up('Meta')
    await expect.poll(html).toBe(original)
  })

  it('reanchors a picked sibling resize on Option press and release without moving the pointer', async () => {
    await openCanvas(true)
    const html = () => page.evaluate(() => window.canvasPageHarness.frameHtml('left'))
    const original = await html()
    const first = await pointIn(0, 80, 65)
    const second = await pointIn(0, 220, 65)
    await page.mouse.click(first.x, first.y)
    await page.waitForSelector('[data-element-outline]')
    await page.keyboard.down('Shift')
    await page.mouse.click(second.x, second.y)
    await page.keyboard.up('Shift')

    const group = '[data-selection-group][data-selection-count="2"]'
    await page.waitForSelector(`${group} [data-resize-handle="se"]`)
    const from = await pointIn(0, 250, 90)
    const to = await pointIn(0, 270, 120)
    const base = await page.$eval(group, (el) => {
      const { x, y } = el.getBoundingClientRect()
      return { x, y }
    })
    const bounds = () =>
      page.$eval(group, (el) => {
        const { x, y } = el.getBoundingClientRect()
        return { x, y }
      })
    const badge = () => page.$eval(`${group} [data-element-size]`, (el) => el.textContent)
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    try {
      await page.mouse.move(to.x, to.y, { steps: 10 })
      await expect.poll(badge).toBe('240 × 80')
      await page.keyboard.down('Alt')
      try {
        await expect.poll(badge).toBe('260 × 110')
        expect((await bounds()).x).toBeLessThan(base.x)
        expect((await bounds()).y).toBeLessThan(base.y)
      } finally {
        await page.keyboard.up('Alt')
      }
      await expect.poll(badge).toBe('240 × 80')
      expect(await bounds()).toEqual(base)
      await page.keyboard.down('Alt')
      try {
        await expect.poll(badge).toBe('260 × 110')
        await page.keyboard.press('Escape')
        await expect.poll(badge).toBe('220 × 50')
      } finally {
        await page.keyboard.up('Alt')
      }
    } finally {
      await page.mouse.up()
    }
    expect(await html()).toBe(original)
  })
})
