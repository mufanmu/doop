import { beforeEach, describe, expect, it } from 'vitest'
import type { Page } from 'puppeteer-core'
import { findBrowserPath } from '../server/screenshot'
import { fixtureUrl, pagePerTest } from './browser'
import { canvasFrame, prepareCanvasPage, showCanvasPage } from './canvasPageFixture'

/* ⇧2 fits the selection into the part of the stage the panels leave open,
   not the whole window under them */
describe.skipIf(!findBrowserPath())('zoom to selection with the panels open', () => {
  const pages = pagePerTest()
  let page: Page
  const WIDE = canvasFrame({ id: 'wide', name: 'Wide', x: 0, y: 0, width: 1440, height: 900 })
  beforeEach(async () => {
    page = await pages.open()
    page.setDefaultTimeout(10_000)
    await page.setViewport({ width: 1600, height: 1000 })
    await prepareCanvasPage(page)
    /* localStorage belongs to the file's browser context, and the docked
       tests leave their layout in it; it is cleared on the fixture's origin
       before the page that reads it loads */
    await page.goto(fixtureUrl('canvasPage.html'))
    await page.evaluate(() => localStorage.removeItem('doop:panel-layout'))
    await showCanvasPage(page, [WIDE])
  })

  /** the open stage: right of the tool rail (which follows the Layers
   *  panel), left of the islands (which follow the Inspector and Agents) */
  async function openArea() {
    return page.evaluate(() => ({
      left: document.querySelector('[aria-label="Canvas tools"]')!.getBoundingClientRect().right,
      right: document.querySelector('[aria-label="Account"]')!.getBoundingClientRect().left,
    }))
  }

  /** select the frame with the Inspector and Agents open, press ⇧2 and
   *  return where the frame landed */
  async function fitWithPanelsOpen() {
    /* a title click selects the frame and opens the Inspector */
    await page.click('[data-frame-title]')
    if (await page.$('[aria-label^="Agents"]')) await page.click('[aria-label^="Agents"]')
    await page.waitForFunction(() => document.querySelectorAll('[aria-label^="Resize"]').length >= 2)
    await page.keyboard.down('Shift')
    await page.keyboard.press('Digit2')
    await page.keyboard.up('Shift')
    await new Promise((r) => setTimeout(r, 300))
    return page.$eval('[data-frame-surface]', (el) => {
      const r = el.getBoundingClientRect()
      return { left: r.left, right: r.right }
    })
  }

  it('keeps the fitted frame clear of the side panels and centred between them', async () => {
    const frame = await fitWithPanelsOpen()
    const area = await openArea()
    expect(frame.left).toBeGreaterThan(area.left)
    expect(frame.right).toBeLessThan(area.right)
    expect(Math.abs((frame.left + frame.right) / 2 - (area.left + area.right) / 2)).toBeLessThan(40)
  })

  it('fits a linked frame beside the Inspector the link opens', async () => {
    await showCanvasPage(page, [WIDE], '?frame=wide')
    await page.waitForSelector('[aria-label="Account"]')
    /* the link opens the Inspector, whose header offers to close it */
    await page.waitForFunction(() => document.querySelectorAll('[data-slot="panel"]').length >= 2)
    await new Promise((r) => setTimeout(r, 300))
    const frame = await page.$eval('[data-frame-surface]', (el) => el.getBoundingClientRect().right)
    const area = await openArea()
    expect(frame).toBeLessThan(area.right)
  })

  it('docked: the stage fills the gap between the columns and fits there', async () => {
    await page.evaluate(() => localStorage.setItem('doop:panel-layout', 'docked'))
    await showCanvasPage(page, [WIDE])
    const frame = await fitWithPanelsOpen()
    const area = await openArea()
    const stage = await page.$eval('.stage', (el) => {
      const r = el.getBoundingClientRect()
      return { left: r.left, right: r.right, top: r.top }
    })
    /* the columns butt against the stage on both sides, under the 44px bar */
    expect(Math.abs(stage.left - area.left)).toBeLessThanOrEqual(1)
    expect(Math.abs(stage.right - area.right)).toBeLessThanOrEqual(1)
    expect(stage.top).toBe(44)
    expect(frame.left).toBeGreaterThan(stage.left)
    expect(frame.right).toBeLessThan(stage.right)
    expect(Math.abs((frame.left + frame.right) / 2 - (stage.left + stage.right) / 2)).toBeLessThan(2)
  })

  it('docked: fits a linked frame inside the stage the Inspector narrows', async () => {
    await page.evaluate(() => localStorage.setItem('doop:panel-layout', 'docked'))
    await showCanvasPage(page, [WIDE], '?frame=wide')
    await page.waitForSelector('[aria-label="Account"]')
    await page.waitForFunction(() => document.querySelectorAll('[data-slot="panel"]').length >= 2)
    await new Promise((r) => setTimeout(r, 300))
    const frame = await page.$eval('[data-frame-surface]', (el) => el.getBoundingClientRect().right)
    const stage = await page.$eval('.stage', (el) => el.getBoundingClientRect().right)
    expect(frame).toBeLessThan(stage)
  })

  it('fits the bounds of two picked layers on a rotated frame', async () => {
    await showCanvasPage(
      page,
      [
        {
          ...WIDE,
          rotation: 25,
          html: `<div id="first" style="position:absolute;top:180px;left:160px;width:45px;height:45px;background:cyan"></div>
        <div id="second" style="position:absolute;top:40px;left:280px;width:60px;height:40px;background:tan"></div>`,
        },
      ],
      '?frame=wide',
    )
    await page.click('[data-row-key="wide|#first"]')
    await page.keyboard.down('Shift')
    await page.click('[data-row-key="wide|#second"]')
    await page.keyboard.up('Shift')
    await page.waitForSelector('[data-picked-element]')
    await page.keyboard.down('Shift')
    await page.keyboard.press('Digit2')
    await page.keyboard.up('Shift')
    await page.waitForFunction(
      () => parseFloat((document.querySelector('.stage') as HTMLElement).style.getPropertyValue('--zoom')) > 1,
    )
    const outlines = await page.$$eval('[data-element-outline], [data-picked-element]', (els) =>
      els.map((el) => el.getBoundingClientRect().toJSON() as DOMRect),
    )
    expect(outlines).toHaveLength(2)
    const area = await openArea()
    const left = Math.min(...outlines.map((rect) => rect.left))
    const right = Math.max(...outlines.map((rect) => rect.right))
    expect(left).toBeGreaterThan(area.left)
    expect(right).toBeLessThan(area.right)
    expect(Math.abs((left + right) / 2 - (area.left + area.right) / 2)).toBeLessThan(40)
  })

  it('modifier-click reaches a nested layer through a locked overlay', async () => {
    await showCanvasPage(page, [
      {
        ...WIDE,
        html: `<section id="group" data-doop-drawing="group" style="margin:150px">
        <div data-doop-drawing="group" style="position:relative">
          <p id="copy" style="width:180px;margin:0;background:cyan">交接清单</p>
          <p id="locked" data-doop-locked="true" style="position:absolute;inset:0 auto 0 0;width:180px;margin:0">已锁定</p>
        </div>
      </section>`,
      },
    ])
    const iframe = (await page.waitForSelector('iframe[title="Wide"]'))!
    const doc = (await iframe.contentFrame())!
    await doc.waitForSelector('#copy')
    const inside = await doc.$eval('#copy', (el) => {
      const box = el.getBoundingClientRect()
      return { x: (box.left + box.width / 2) / innerWidth, y: (box.top + box.height / 2) / innerHeight }
    })
    const { x, y } = await iframe.evaluate((el, at) => {
      const box = el.getBoundingClientRect()
      return { x: box.left + box.width * at.x, y: box.top + box.height * at.y }
    }, inside)
    await page.mouse.click(x, y)
    await page.waitForSelector('[data-row-key="wide|#group"][aria-selected=true]')
    const mod = (await page.evaluate(() => /mac/i.test(navigator.platform))) ? 'Meta' : 'Control'
    await page.keyboard.down(mod)
    await page.mouse.click(x, y)
    await page.keyboard.up(mod)
    await page.waitForSelector('[data-row-key="wide|#copy"][aria-selected=true]')
    expect(await page.$('[data-row-key="wide|#locked"][aria-selected=true]')).toBeNull()
  })
})
