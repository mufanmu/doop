import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import puppeteer from 'puppeteer-core'

const [address, output] = process.argv.slice(2)
assert(address && output, 'Usage: node scripts/bench/paper-editing-svg.mjs <personal origin> <evidence directory>')
const origin = new URL(address)
assert(origin.hostname === '127.0.0.1' && origin.protocol === 'http:', 'Use a disposable personal server')
const sample = fileURLToPath(new URL('../../tests/fixtures/paper-editing/multi-path.svg', import.meta.url))
const checksum = async () =>
  createHash('sha256')
    .update(await readFile(sample))
    .digest('hex')
const hash = await checksum()
await mkdir(output, { recursive: true })
async function read(path, body) {
  const response = await fetch(new URL(path, origin), {
    headers: { Origin: origin.origin, 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }),
  })
  assert.ok(response.ok, `${path} returned HTTP ${response.status}`)
  return response.json()
}
assert((await read('/api/locale-config')).personalLocal)
const { id } = await read('/api/canvases', { name: 'SVG 深选复验' })
const url = new URL(`/c/${id}`, origin).href
const content = () => read(`/api/canvases/${id}`)
const chrome =
  process.env.CHROME_PATH ||
  (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/bin/chromium')
const browser = await puppeteer.launch({
  executablePath: chrome,
  headless: true,
  defaultViewport: { width: 1440, height: 900 },
})
const page = await browser.newPage()
page.setDefaultTimeout(6_000)
const modifier = process.platform === 'darwin' ? 'Meta' : 'Control'
const vectors = 'svg[data-doop-drawing="path"]'
const pick = () =>
  page.$$eval('[data-row-key][aria-selected="true"]', (rows) =>
    rows.map((row) => ({ key: row.dataset.rowKey, name: row.innerText.trim() })),
  )
try {
  await page.evaluateOnNewDocument(() => {
    if (globalThis.top === globalThis.self) globalThis.localStorage.setItem('doop-locale', 'zh-CN')
  })
  await page.goto(url)
  await page.waitForSelector('.stage')
  const dismiss = await page.$('button[aria-label="关闭面板"], button[aria-label="Close panel"]')
  if (dismiss) await dismiss.click()
  // The same file input used by File > Place image. uploadFile supplies the
  // user's file to the browser's real change handler without a native dialog.
  const input = await page.waitForSelector('input[type="file"][accept*=".svg"]')
  await input.uploadFile(sample)
  let canvas = await page.waitForSelector('iframe[title="multi-path"]')
  let drawing = await canvas.contentFrame()
  await drawing.waitForSelector(`${vectors} > path`)
  async function samples() {
    return drawing.$$eval(vectors, (layers) =>
      layers.map((layer) => {
        const { document, getComputedStyle } = globalThis
        const path = layer.querySelector('path')
        const box = layer.getBoundingClientRect()
        const parent = layer.parentElement.getBoundingClientRect()
        const style = getComputedStyle(path)
        return {
          name: layer.getAttribute('data-name'),
          id: layer.getAttribute('data-doop-id') ?? layer.id,
          x: box.x,
          y: box.y,
          groupX: box.x - parent.x,
          groupY: box.y - parent.y,
          width: box.width,
          height: box.height,
          path: path.getAttribute('d'),
          fill: path.getAttribute('fill'),
          stroke: path.getAttribute('stroke'),
          visibleFill: style.fill,
          hasGradient: /#([^)"]+)/.test(style.fill) && !!document.getElementById(style.fill.match(/#([^)"]+)/)[1]),
        }
      }),
    )
  }
  const initial = await samples()
  assert.deepEqual(
    initial.map((item) => item.name),
    ['sample-left', 'sample-right'],
  )
  assert.ok(initial.every((item) => /^[a-z0-9]{6}$/.test(item.id)))
  assert.notEqual(initial[0].id, initial[1].id)
  assert.ok(initial[1].hasGradient)
  const frame = (await content()).frames[0]
  async function point(item) {
    const outer = await canvas.boundingBox()
    const zoom = await page.$eval('.stage', (element) => parseFloat(element.style.getPropertyValue('--zoom')))
    return [outer.x + (item.x + item.width / 2) * zoom, outer.y + (item.y + item.height / 2) * zoom]
  }
  async function selectedPath(item) {
    try {
      await page.waitForFunction(
        (name) =>
          [...globalThis.document.querySelectorAll('[data-row-key][aria-selected="true"]')].some((row) =>
            row.innerText.includes(name),
          ),
        {},
        item.name,
      )
    } catch (error) {
      await page.screenshot({ path: join(output, 'svg-selection-failure.png') })
      console.log(JSON.stringify({ url, item, selected: await pick() }))
      throw error
    }
    return (await pick()).find((row) => row.name.includes(item.name))
  }
  async function deep(item) {
    await page.keyboard.down(modifier)
    await page.mouse.click(...(await point(item)))
    await page.keyboard.up(modifier)
    return selectedPath(item)
  }
  const at = await point(initial[0])
  await page.mouse.click(...at)
  await page.waitForFunction(() =>
    [...globalThis.document.querySelectorAll('[data-row-key][aria-selected="true"]')].some((row) =>
      row.innerText.includes('multi-path'),
    ),
  )
  await page.mouse.click(...at, { count: 2 })
  const doubleClick = await selectedPath(initial[0])
  if (await page.$('[data-path-editor]')) {
    await page.keyboard.press('Escape')
    await page.waitForSelector('[data-path-editor]', { hidden: true })
  }
  const left = await deep(initial[0])
  const right = await deep(initial[1])
  assert.equal(doubleClick.key, left.key)
  assert.notEqual(left.key, right.key)
  await page.screenshot({ path: join(output, 'svg-path-selected.png') })
  const waitForSource = async (check, message) => {
    const end = Date.now() + 6_000
    while (Date.now() < end) {
      if (check((await content()).frames[0].html)) return
      await new Promise((resolve) => setTimeout(resolve, 35))
    }
    assert.fail(message)
  }
  await page.keyboard.press('ArrowRight')
  await waitForSource((html) => html !== frame.html, 'nudge did not update the picked path')
  const moved = await samples()
  assert.equal(moved[0].groupX, initial[0].groupX)
  assert.ok(Math.abs(moved[1].groupX - initial[1].groupX - 1) < 0.1)
  await page.keyboard.down(modifier)
  await page.keyboard.press('z')
  await page.keyboard.up(modifier)
  await waitForSource((html) => html === frame.html, 'undo did not restore the imported SVG')
  assert.equal((await selectedPath(initial[1])).key, right.key)

  await page.reload()
  const dock = await page.$('button[aria-label="关闭面板"], button[aria-label="Close panel"]')
  if (dock) await dock.click()
  canvas = await page.waitForSelector('iframe[title="multi-path"]')
  drawing = await canvas.contentFrame()
  await drawing.waitForSelector(`${vectors} > path`)
  const reopened = await samples()
  // Layout can round fractional CSS pixels differently on a new document.
  const local = ({ x, y, width, height, ...item }) => item
  assert.deepEqual(reopened.map(local), initial.map(local))
  for (const [index, item] of reopened.entries()) {
    assert.ok(Math.abs(item.width - initial[index].width) < 0.1)
    assert.ok(Math.abs(item.height - initial[index].height) < 0.1)
  }
  assert.equal((await deep(reopened[1])).key, right.key)
  assert.equal((await content()).frames[0].html, frame.html)

  const paint = () =>
    drawing.$$eval(`${vectors} > path`, (paths) =>
      paths.map((path) => {
        const style = globalThis.getComputedStyle(path)
        return { fill: style.fill, stroke: style.stroke, width: style.strokeWidth }
      }),
    )
  const waitPaint = (property, value) =>
    drawing.waitForFunction(
      (key, expected) =>
        globalThis.getComputedStyle(globalThis.document.querySelector('svg[data-name="sample-right"] > path'))[key] ===
        expected,
      {},
      property,
      value,
    )
  async function commit(label, value) {
    const input = `input[aria-label="${label}"]`
    await page.waitForSelector(input)
    await page.click(input, { count: 3 })
    await page.keyboard.press('Backspace')
    await page.keyboard.sendCharacter(value)
    await page.keyboard.press('Enter')
  }
  async function writePaint() {
    await page.waitForFunction(() => globalThis.document.querySelector('input[aria-label="填充颜色"]')?.value === '')
    await commit('填充颜色', '#cc0033')
    await waitPaint('fill', 'rgb(204, 0, 51)')
    await commit('边框宽度', '6')
    await waitPaint('strokeWidth', '6px')
    await waitForSource((html) => html.includes('stroke-width: 6px'), 'Stroke edit did not save')
  }
  async function undo() {
    const response = page.waitForResponse(
      (result) =>
        result.request().method() === 'PATCH' &&
        new URL(result.url()).pathname === `/api/frames/${frame.id}` &&
        result.ok(),
    )
    await page.keyboard.down(modifier)
    await page.keyboard.press('z')
    await page.keyboard.up(modifier)
    await (await response).json()
  }
  const paintBefore = await paint()
  await writePaint()
  const paintEdited = await paint()
  assert.deepEqual(paintEdited[0], paintBefore[0])
  await page.screenshot({ path: join(output, 'svg-paint-edited.png') })
  await undo()
  await waitPaint('strokeWidth', '4px')
  await waitPaint('fill', 'rgb(204, 0, 51)')
  await undo()
  await waitPaint('fill', paintBefore[1].fill)
  assert.deepEqual(await paint(), paintBefore)
  await writePaint()
  await page.reload()
  const activity = await page.$('button[aria-label="关闭面板"], button[aria-label="Close panel"]')
  if (activity) await activity.click()
  canvas = await page.waitForSelector('iframe[title="multi-path"]')
  drawing = await canvas.contentFrame()
  await drawing.waitForSelector(`${vectors} > path`)
  assert.equal((await deep((await samples())[1])).key, right.key)
  const paintReopened = await paint()
  assert.deepEqual(paintReopened, paintEdited)
  await page.screenshot({ path: join(output, 'svg-paint-reopened.png') })
  assert.equal(await checksum(), hash)
  const report = {
    url,
    frame: frame.id,
    doubleClick,
    left,
    right,
    sourceSha256: hash,
    paths: initial,
    reopened: true,
    paintBefore,
    paintEdited,
    paintReopened,
  }
  await writeFile(join(output, 'svg-results.json'), JSON.stringify(report, null, 2) + '\n')
  console.log(JSON.stringify(report))
} finally {
  await browser.close()
}
