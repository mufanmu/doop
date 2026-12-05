import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import puppeteer from 'puppeteer-core'

const [address, output] = process.argv.slice(2)
assert(address && output, 'Usage: node scripts/bench/paper-editing-pressure.mjs <personal origin> <evidence directory>')
const origin = new URL(address)
assert(origin.hostname === '127.0.0.1' && origin.protocol === 'http:', 'Use a disposable personal server')
await mkdir(output, { recursive: true })
const viewport = { width: 1500, height: 810, deviceScaleFactor: 2 }

async function api(path, body) {
  const response = await fetch(new URL(path, origin), {
    headers: { Origin: origin.origin, 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }),
  })
  assert.ok(response.ok, `${path} HTTP ${response.status}`)
  return response.json()
}
assert.ok((await api('/api/locale-config')).personalLocal)
const chrome =
  process.env.CHROME_PATH ||
  (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/bin/chromium')
const browser = await puppeteer.launch({ executablePath: chrome, headless: true, defaultViewport: viewport })
const page = await browser.newPage()
const modifier = process.platform === 'darwin' ? 'Meta' : 'Control'
const cdp = await page.createCDPSession()
const errors = []
page.on('pageerror', (error) => errors.push(error.message))
await page.setRequestInterception(true)
page.on('request', (request) => {
  const url = new URL(request.url())
  if (url.protocol.startsWith('http') && url.origin !== origin.origin) void request.abort()
  else void request.continue()
})
page.setDefaultTimeout(4000)

await page.evaluateOnNewDocument(() => {
  globalThis.testPresses = []
  globalThis.addEventListener(
    'pointerdown',
    (event) => {
      const board = event.target.closest('[data-frame-surface]')?.querySelector('iframe')?.title
      if (board && event.isTrusted) globalThis.testPresses.push({ board, at: event.timeStamp })
    },
    true,
  )
})

async function clickTarget(point, count) {
  await page.mouse.move(...point)
  for (let clickCount = 1; clickCount <= count; clickCount++) {
    await page.mouse.down({ clickCount })
    await page.mouse.up({ clickCount })
  }
}

async function wait(check, label) {
  const deadline = Date.now() + 4000
  while (Date.now() < deadline) {
    const value = await check()
    if (value) return value
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  assert.fail(label)
}
const zoom = () => page.$eval('.stage', (stage) => Number(stage.style.getPropertyValue('--zoom')))
const selectRows = () =>
  page.$$eval('[data-row-key][aria-selected="true"]', (rows) =>
    rows.map((row) => ({ key: row.dataset.rowKey, name: row.innerText.trim() })),
  )
async function key(input, shift = false) {
  await page.keyboard.down(modifier)
  if (shift) await page.keyboard.down('Shift')
  await page.keyboard.press(input)
  if (shift) await page.keyboard.up('Shift')
  await page.keyboard.up(modifier)
}
async function start(name) {
  const project = await api('/api/canvases', { name })
  return {
    id: project.id,
    url: new URL(`/c/${project.id}`, origin).href,
    add: (values) => api(`/api/canvases/${project.id}/frames`, values),
    content: () => api(`/api/canvases/${project.id}`),
  }
}
async function open(url) {
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.stage')
  const dock = await page.$('button[aria-label="关闭面板"],button[aria-label="Close panel"]')
  if (dock) await dock.click()
  await page.evaluate(() => globalThis.document.activeElement.blur())
  await key('Digit0')
  await wait(async () => (await zoom()) === 1, 'Could not set 100%')
}
async function frameIn(frame) {
  const selector = `iframe[title="${frame.name}"]`
  const element = await page.waitForSelector(selector)
  return { element, runtime: await element.contentFrame() }
}
async function point(surface, selector) {
  const box = await surface.element.boundingBox()
  await surface.runtime.waitForSelector(selector)
  const center = await surface.runtime.$eval(selector, (target) => {
    const bounds = target.getBoundingClientRect()
    return [bounds.x + bounds.width / 2, bounds.y + bounds.height / 2]
  })
  const scale = await zoom()
  return [box.x + center[0] * scale, box.y + center[1] * scale]
}
async function clear() {
  await page.keyboard.down('Shift')
  await page.keyboard.press('Escape')
  await page.keyboard.up('Shift')
  await wait(async () => (await selectRows()).length === 0, 'Selection did not clear')
}
const selectionMarkup = (side, label, fill) => `<!doctype html>
<html lang="zh-CN"><head></head><body style="margin:0">
  <section id="${side}-group" data-name="${label}内容" data-doop-drawing="group" style="position:absolute;left:24px;top:40px;width:232px;height:136px;background:#fff">
    <p id="${side}-text" data-name="${label}文字" data-doop-text="" style="position:absolute;left:20px;top:4px;width:180px;margin:0;font:23px/1.6 Arial;color:#192b42">${label} · 交接清单</p>
    <div id="${side}-box" data-name="${label}矩形" data-doop-drawing="rectangle" style="position:absolute;left:20px;top:58px;width:120px;height:48px;background:${fill}"></div>
  </section></body></html>`

async function exerciseSelection() {
  const project = await start('相邻画板 · 快速命中复验')
  const frames = []
  for (const [i, side, label, fill] of [
    [0, 'a', '甲', '#507ac7'],
    [1, 'b', '乙', '#358976'],
  ]) {
    frames.push(
      await project.add({
        name: `相邻${label}`,
        x: 160 + i * 360,
        y: 120,
        width: 280,
        height: 220,
        html: selectionMarkup(side, label, fill),
      }),
    )
  }
  await open(project.url)
  const surfaces = await Promise.all(frames.map(frameIn))
  const decisions = []
  for (const mode of ['deep', 'double']) {
    const selectors = ['a', 'b'].map((side) => `#${side}-${mode === 'deep' ? 'box' : 'text'}`)
    const count = mode === 'deep' ? 1 : 2
    for (let round = 0; round < 8; round++) {
      const [first, last] = round % 2 ? [1, 0] : [0, 1]
      const destination = frames[last]
      const selector = selectors[last]
      const runtime = surfaces[last].runtime
      const expected = `${destination.id}|${selector}`
      const before = (await project.content()).frames.map((item) => item.html)
      await clear()
      const points = await Promise.all(surfaces.map((surface, index) => point(surface, selectors[index])))
      const readLeaf = () =>
        runtime.$eval(selector, (element) => ({
          left: element.getBoundingClientRect().x,
          text: element.textContent,
        }))
      const original = await readLeaf()
      const started = await page.evaluate(() => globalThis.testPresses.length)
      if (mode === 'deep') await page.keyboard.down(modifier)
      await clickTarget(points[first], count)
      await clickTarget(points[last], count)
      if (mode === 'deep') await page.keyboard.up(modifier)
      const presses = await page.evaluate((index) => globalThis.testPresses.slice(index), started)
      const row = { mode, round, destination: destination.name, target: expected, presses }
      decisions.push(row)
      try {
        assert.deepEqual(
          presses.map((press) => press.board),
          [...Array(count).fill(frames[first].name), ...Array(count).fill(destination.name)],
        )
        await page.waitForSelector(`[data-row-key="${expected}"][aria-selected="true"]`)
        const marker = `复验 ${last + 1} ${round}`
        if (mode === 'deep') {
          await page.keyboard.press('ArrowRight')
        } else {
          if (!(await runtime.$('[contenteditable="true"]'))) await page.keyboard.press('Enter')
          await runtime.waitForSelector(`${selector}[contenteditable="true"]`)
          await cdp.send('Input.insertText', { text: marker })
          await page.keyboard.press('Escape')
          await runtime.waitForSelector('[contenteditable="true"]', { hidden: true })
        }
        const after = await wait(async () => {
          const saved = (await project.content()).frames
          return saved[last].html !== before[last] && saved
        }, 'Action did not save in the destination')
        assert.ok(mode === 'deep' ? after[last].html.includes('left: 21px') : after[last].html.includes(marker))
        assert.equal(after[first].html, before[first])
        if (round < 2) await page.screenshot({ path: join(output, `selection-${mode}-${last + 1}.png`) })
        await key('z')
        await wait(async () => {
          const source = (await project.content()).frames.map((item) => item.html)
          const visible = await readLeaf()
          return (
            source.every((html, index) => html === before[index]) &&
            visible.left === original.left &&
            visible.text === original.text
          )
        }, 'Undo did not restore both saved sources and the rendered target')
        row.correct = true
      } catch (error) {
        row.selected = await selectRows()
        row.error = error.message
        await page.screenshot({ path: join(output, `selection-${mode}-failure-${round}.png`) })
        return { url: project.url, decisions }
      }
    }
  }
  return { url: project.url, decisions }
}

const flexMarkup = () => `<!doctype html>
<html lang="zh-CN"><head></head><body style="margin:0;background:#f2f5fb">
  <div id="top-stack" data-name="上方间距" style="position:absolute;left:76px;top:84px;box-sizing:border-box;width:348px;display:flex;flex-direction:column;gap:16px;padding:24px;border-radius:12px;background:#fff">
    <div style="width:268px;height:70px;background:#507ac7"></div><div style="width:268px;height:70px;background:#6592da"></div>
  </div>
  <div id="bottom-stack" data-name="下方间距" style="position:absolute;left:76px;top:1570px;box-sizing:border-box;width:348px;display:flex;flex-direction:column;gap:16px;padding:24px;border-radius:12px;background:#fff">
    <div style="width:268px;height:70px;background:#358976"></div><div style="width:268px;height:70px;background:#54a18f"></div>
  </div></body></html>`
async function exerciseFlex() {
  const project = await start('长画板 · Flex 低倍复验')
  const frame = await project.add({
    name: '长画板 600 × 2200',
    x: 200,
    y: 100,
    width: 600,
    height: 2200,
    html: flexMarkup(),
  })
  const current = async () => (await project.content()).frames.find((item) => item.id === frame.id).html
  await open(project.url)
  let surface = await frameIn(frame)
  async function read(selector, property) {
    return surface.runtime.$eval(
      selector,
      (target, name) => parseFloat(globalThis.getComputedStyle(target).getPropertyValue(name)),
      property,
    )
  }
  function visibleLabels() {
    return page.$$eval('[data-flex-handle]', (handles) =>
      handles
        .filter((handle) => globalThis.getComputedStyle(handle.lastElementChild).display !== 'none')
        .map((handle) => handle.dataset.flexHandle),
    )
  }
  async function expose(selector) {
    const [x, y] = await point(surface, selector)
    const centerX = 800
    const centerY = 480
    await page.mouse.move(1120, 360)
    // Chrome's wheel coordinates are device pixels at this DPR.
    await page.mouse.wheel({
      deltaX: (x - centerX) * viewport.deviceScaleFactor,
      deltaY: (y - centerY) * viewport.deviceScaleFactor,
    })
    await wait(async () => {
      const [nextX, nextY] = await point(surface, selector)
      return Math.abs(nextX - centerX) < 4 && Math.abs(nextY - centerY) < 4
    }, 'Wheel did not pan to the target')
    return [Math.round(x), Math.round(y)]
  }
  const runs = []
  try {
    for (const low of [false, true]) {
      if (low) {
        while ((await zoom()) > 0.28) {
          const began = await zoom()
          await key('Minus')
          await wait(async () => (await zoom()) < began, 'Zoom out did not move')
        }
      }
      const scale = await zoom()
      assert.ok(low ? scale >= 0.22 && scale <= 0.28 : scale === 1)
      for (const [selector, property, designDelta, valueDelta] of [
        ['#top-stack', 'row-gap', 24, 48],
        ['#bottom-stack', 'row-gap', 24, 48],
        ['#bottom-stack', 'padding-top', 32, 32],
      ]) {
        // Start the lower padding run with the group below the viewport again.
        if (property === 'padding-top') await expose('#top-stack')
        const beforeWheel = await expose(selector)
        const box = await surface.element.boundingBox()
        const [designX, designY] = await surface.runtime.$eval(selector, (target) => {
          const rect = target.getBoundingClientRect()
          return [rect.x + rect.width - 10, rect.y + 55]
        })
        await page.keyboard.down(modifier)
        await page.mouse.click(box.x + designX * scale, box.y + designY * scale)
        await page.keyboard.up(modifier)
        await page.waitForSelector(`[data-row-key="${frame.id}|${selector}"][aria-selected="true"]`)
        const handle = await page.waitForSelector(`[data-flex-handle="${property}"]`)
        const bounds = await handle.boundingBox()
        const [x, y] = [bounds.x + bounds.width / 2, bounds.y + bounds.height / 2]
        assert.ok(
          await handle.evaluate((button, at) => button.contains(globalThis.document.elementFromPoint(...at)), [x, y]),
          'Pointer did not hit the spacing handle',
        )
        const before = await current()
        const value = await read(selector, property)
        await page.mouse.move(x, y)
        assert.deepEqual(await visibleLabels(), [property], 'Only the hovered handle should label its value')
        await page.mouse.down()
        await page.mouse.move(x, y + designDelta * scale, { steps: 5 })
        const preview = await wait(async () => {
          const rendered = await read(selector, property)
          return Math.abs(rendered - (value + valueDelta)) <= (low ? 2 : 0) && rendered
        }, 'Spacing did not preview')
        await page.waitForSelector(`[data-flex-handle="${property}"][data-flex-value="${preview}"]`)
        const previewBounds = await handle.boundingBox()
        const handleTravel = previewBounds.y - bounds.y
        if (property === 'row-gap') {
          assert.ok(Math.abs(handleTravel - designDelta * scale) <= 1, 'The gap midpoint did not follow the pointer')
        }
        assert.equal(await current(), before)
        assert.deepEqual(await visibleLabels(), [property], 'Only the dragged handle should label its value')
        const filename = `flex-${Math.round(scale * 100)}-${selector.slice(1)}-${property}`
        await page.screenshot({ path: join(output, `${filename}-preview.png`) })
        await page.mouse.up()
        const committed = await wait(async () => {
          const now = await current()
          return now !== before && now
        }, 'Spacing did not save')
        await wait(async () => (await read(selector, property)) === preview, 'The rendered value changed when released')
        await key('z')
        await wait(
          async () => (await current()) === before && (await read(selector, property)) === value,
          'Undo did not save and render',
        )
        await key('z', true)
        await wait(
          async () => (await current()) === committed && (await read(selector, property)) === preview,
          'Redo did not save and render',
        )
        const measurement = {
          scale,
          selector,
          property,
          handleWidth: bounds.width,
          beforeWheel,
          before: value,
          preview,
          handleTravel,
        }
        runs.push(measurement)
        if (low && property === 'padding-top') {
          await open(project.url)
          surface = await frameIn(frame)
          await surface.runtime.waitForSelector(selector)
          assert.equal(await current(), committed)
          await wait(async () => (await read(selector, property)) === preview, 'Reopening did not render saved padding')
          measurement.reopened = true
        } else {
          await key('z')
          await wait(
            async () => (await current()) === before && (await read(selector, property)) === value,
            'Could not reset before the next drag',
          )
        }
      }
    }
  } catch (error) {
    await page.screenshot({ path: join(output, 'flex-failure.png') })
    return { url: project.url, runs, error: error.message }
  }
  return { url: project.url, runs }
}

const results = { viewport, browser: await browser.version(), errors }
try {
  results.selection = await exerciseSelection()
  results.flex = await exerciseFlex()
} finally {
  await writeFile(join(output, 'results.json'), JSON.stringify(results, null, 2) + '\n')
  await browser.close()
}
console.log(
  JSON.stringify({
    selection: results.selection.decisions.filter((row) => row.correct).length,
    flex: results.flex.runs.length,
    report: join(output, 'results.json'),
  }),
)
assert.ok(
  results.selection.decisions.length === 16 && results.selection.decisions.every((row) => row.correct),
  results.selection.decisions.find((row) => row.error)?.error,
)
assert.ifError(results.flex.error)
assert.equal(results.flex.runs.length, 6)
assert.deepEqual(errors, [])
