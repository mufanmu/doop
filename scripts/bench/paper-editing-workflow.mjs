import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import puppeteer from 'puppeteer-core'

const [address, output] = process.argv.slice(2)
assert(address && output, 'Usage: node scripts/bench/paper-editing-workflow.mjs <personal origin> <evidence directory>')
const origin = new URL(address)
assert(origin.protocol === 'http:' && origin.hostname === '127.0.0.1', 'Run on a disposable loopback personal server')
assert(origin.href === `${origin.origin}/`, 'Pass the origin without a path')
await mkdir(output, { recursive: true })

async function api(path, data, method = data === undefined ? 'GET' : 'POST') {
  const response = await fetch(new URL(path, origin), {
    method,
    headers: { Origin: origin.origin, 'Content-Type': 'application/json' },
    body: data === undefined ? undefined : JSON.stringify(data),
    redirect: 'error',
  })
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status} ${await response.text()}`)
  return response.json()
}

assert((await api('/api/locale-config')).personalLocal, 'Start the isolated personal build')
const { id: canvasId } = await api('/api/canvases', { name: 'Paper 编辑复验 · 交接清单' })
const board = await api(`/api/canvases/${canvasId}/frames`, {
  name: '渐变复验',
  x: 100,
  y: 80,
  width: 640,
  height: 300,
  html: `<!doctype html>
<html lang="zh-CN"><head><style>
:root { --accent: #6558d9; }
html, body { margin: 0; width: 100%; height: 100%; }
#card { box-sizing: border-box; position: absolute; width: calc(100% - 48px); max-width: 500px;
  left: 24px; top: 44px; min-height: 176px; border-radius: 20px; color: #18263a; padding: 24px;
  display: flex; flex-direction: column; gap: 12px; font-family: "PingFang SC", system-ui, sans-serif; }
h1 { font-size: 28px; margin: 0; }
p { margin: 0; }
</style></head>
<body style="background-image:radial-gradient(circle at 30% 40%, #e1e5fc, #f6f8fb)">
<main id="card" style="background-image:linear-gradient(90deg, var(--accent) 0%, #abc3ed 50%, #dee5fc 100%), linear-gradient(white, white)">
<h1>交接清单</h1><p>字号核对 · 待交接</p><p>图标归档 · 已完成</p>
</main></body></html>`,
})

const viewport = { width: 1440, height: 900, deviceScaleFactor: 1 }
const executablePath =
  process.env.CHROME_PATH ||
  (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/bin/chromium')
const browser = await puppeteer.launch({ executablePath, headless: true, defaultViewport: viewport })
const canvasUrl = new URL(`/c/${canvasId}`, origin).href
const errors = []
const externalRequests = []
try {
  const context = await browser.createBrowserContext()
  const page = await context.newPage()
  page.setDefaultTimeout(8_000)
  page.on('pageerror', (error) => errors.push(error.message))
  await page.setRequestInterception(true)
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (url.protocol.startsWith('http') && url.origin !== origin.origin) {
      externalRequests.push(url.hostname)
      void request.abort()
    } else void request.continue()
  })
  await page.goto(canvasUrl)
  await page.waitForSelector('.stage [data-frame-title]')
  const dockClose = await page.$('button[aria-label="关闭面板"], button[aria-label="Close panel"]')
  if (dockClose) await dockClose.click()
  const state = async () => (await api(`/api/canvases/${canvasId}`)).frames.find((frame) => frame.id === board.id).html
  const waitFor = async (check, message) => {
    const end = Date.now() + 7_000
    while (Date.now() < end) {
      if (await check()) return
      await new Promise((resolve) => setTimeout(resolve, 35))
    }
    assert.fail(message)
  }
  const screenCenter = (selector) =>
    page.$eval(selector, (element) => {
      const rect = element.getBoundingClientRect()
      return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, width: rect.width }
    })
  const modifier = process.platform === 'darwin' ? 'Meta' : 'Control'
  async function shortcut(key, shift = false) {
    await page.keyboard.down(modifier)
    if (shift) await page.keyboard.down('Shift')
    await page.keyboard.press(key)
    if (shift) await page.keyboard.up('Shift')
    await page.keyboard.up(modifier)
  }
  async function mouseDrag(selector, dx, dy, onPreview) {
    const { x, y } = await screenCenter(selector)
    const hittable = await page.$eval(
      selector,
      (element, left, top) => element.contains(document.elementFromPoint(left, top)),
      x,
      y,
    )
    assert.ok(hittable, `${selector} is covered by the editor chrome`)
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + dx, y + dy, { steps: 5 })
    if (onPreview) await onPreview()
    await page.mouse.up()
  }
  async function chooseGradient(index = 0) {
    const buttons = 'button[aria-label="在画布上编辑渐变"], button[aria-label="Edit gradient on canvas"]'
    try {
      await page.waitForFunction((sel, n) => document.querySelectorAll(sel).length > n, {}, buttons, index)
    } catch (error) {
      await page.screenshot({ path: join(output, 'gradient-unavailable.png') })
      throw error
    }
    const handle = (await page.$$(buttons))[index]
    await handle.click()
    await page.waitForSelector('[data-canvas-gradient]')
  }

  // Click the board title for its fill, then deep-select the card for the layer fill.
  await page.click('[data-frame-title]')
  await chooseGradient()
  const center = '[data-gradient-handle="center"]'
  const radialBefore = await state()
  await mouseDrag(center, 50, 35, async () => assert.equal(await state(), radialBefore))
  await waitFor(async () => (await state()) !== radialBefore, 'radial center drag did not save')
  const radialAfter = await state()
  assert.match(radialAfter, /radial-gradient\(circle at (?!30% 40%)/)
  await page.screenshot({ path: join(output, 'radial-center.png') })
  await page.keyboard.press('Escape')
  await page.waitForSelector('[data-canvas-gradient]', { hidden: true })

  const frame = await page.waitForSelector('iframe[title="渐变复验"]')
  const outer = await frame.boundingBox()
  const zoom = await page.$eval('.stage', (stage) => parseFloat(stage.style.getPropertyValue('--zoom')))
  await page.keyboard.down(modifier)
  await page.mouse.click(outer.x + 330 * zoom, outer.y + 58 * zoom)
  await page.keyboard.up(modifier)
  await chooseGradient()
  const stop = '[data-gradient-handle="stop:1"]'
  const angle = '[data-gradient-handle="end"]'
  const cardRuntime = await frame.contentFrame()
  const readGradient = () => cardRuntime.$eval('#card', (element) => getComputedStyle(element).backgroundImage)

  await mouseDrag(stop, 50, 0, async () => {
    await waitFor(async () => !(await readGradient()).includes('50%'), 'stop drag showed no preview')
    assert.equal(await state(), radialAfter)
  })
  await waitFor(async () => (await state()) !== radialAfter, 'stop drag did not save')
  const stopAfter = await state()
  assert.match(stopAfter, /var\(--accent\)/)
  assert.match(stopAfter, /linear-gradient\(white, white\)/)
  const begin = await screenCenter(angle)
  await page.mouse.move(begin.x, begin.y)
  await page.mouse.down()
  await page.mouse.move(begin.x - 40, begin.y + 55, { steps: 5 })
  await waitFor(async () => !(await readGradient()).includes('90deg'), 'angle drag showed no preview')
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await waitFor(async () => (await readGradient()).includes('90deg'), 'Escape did not restore the angle')
  assert.equal(await state(), stopAfter)

  await shortcut('Minus')
  await waitFor(
    () => page.$eval('.stage', (stage, before) => parseFloat(stage.style.getPropertyValue('--zoom')) < before, zoom),
    'canvas did not zoom',
  )
  assert.ok(Math.abs((await screenCenter(angle)).width - begin.width) < 1)
  await mouseDrag(angle, -35, 60)
  await waitFor(async () => !/linear-gradient\(90deg/.test(await state()), 'angle drag at zoom did not save')
  const angleAfter = await state()
  assert.doesNotMatch(angleAfter, /linear-gradient\(90deg/)
  await page.screenshot({ path: join(output, 'linear-handles.png') })
  await shortcut('z')
  await waitFor(async () => (await state()) === stopAfter, 'one undo did not undo the whole angle drag')
  await shortcut('z', true)
  await waitFor(async () => (await state()) === angleAfter, 'redo did not restore the angle')
  await page.reload()
  await page.waitForSelector('iframe[title="渐变复验"]')
  assert.equal(await state(), angleAfter)
  assert.deepEqual(errors, [])
  const report = {
    canvasUrl,
    worker: 'Isolated headless Chromium editor',
    browser: await browser.version(),
    viewport,
    checks: [
      'radial center',
      'linear stop preview and save',
      'Escape cancels angle drag',
      'fixed-size grips under zoom',
      'angle undo and redo',
      'saved HTML after reload',
    ],
    externalRequests,
  }
  await writeFile(join(output, 'results.json'), JSON.stringify(report, null, 2) + '\n')
  console.log(JSON.stringify(report))
} finally {
  await browser.close()
}
