/* Drive the production canvas route on a disposable loopback Doop server.
   Usage and measurement details are in docs/canvas-editor-check.md. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { arch, cpus, release, totalmem } from 'node:os'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import puppeteer from 'puppeteer-core'
import { editorBoards } from './canvas-editor-fixture.mjs'

const [address, output] = process.argv.slice(2)
assert(address, 'Pass the origin of a disposable server. See docs/canvas-editor-check.md.')
const origin = new URL(address)
assert(origin.href === `${origin.origin}/`, 'Pass the server origin without a path')
assert(
  origin.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(origin.hostname),
  'Run against a disposable loopback server',
)

const email = 'canvas-editor@doop.test'
const password = 'canvas-check-local-only'
const title = '验收画板 01'
const viewport = { width: 1440, height: 900, deviceScaleFactor: 1 }
const request = async (path, { data, cookie } = {}) => {
  const response = await fetch(new URL(path, origin), {
    method: data === undefined ? 'GET' : 'POST',
    headers: { Origin: origin.origin, 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    ...(data === undefined ? {} : { body: JSON.stringify(data) }),
    redirect: 'error',
  })
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status} ${await response.text()}`)
  return response
}
const { personalLocal } = await (await request('/api/locale-config')).json()
const cookies = []
if (!personalLocal) {
  let login
  try {
    login = await request('/api/auth/sign-in/email', { data: { email, password } })
  } catch {
    login = await request('/api/auth/sign-up/email', { data: { email, password, name: 'Canvas Editor Check' } })
  }
  cookies.push(...login.headers.getSetCookie().map((value) => value.split(';')[0]))
  assert(cookies.length, 'The disposable account did not receive a session')
}
const cookie = cookies.join('; ')

async function seed(stress) {
  const name = stress ? '画布验收 · 20 画板 × 100 层' : '画布验收 · 普通'
  const { id } = await (await request('/api/canvases', { cookie, data: { name } })).json()
  const frames = []
  for (const board of editorBoards(stress)) {
    frames.push(await (await request(`/api/canvases/${id}/frames`, { cookie, data: board })).json())
  }
  return { url: new URL(`/c/${id}`, origin).href, frames }
}

const canvases = { ordinary: await seed(false), pressure: await seed(true) }
console.log(JSON.stringify(Object.fromEntries(Object.entries(canvases).map(([name, sample]) => [name, sample.url]))))
if (output === '--seed-only') process.exit(0)

const executablePath =
  process.env.CHROME_PATH ||
  (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/bin/chromium')
const browser = await puppeteer.launch({ executablePath, headless: true, defaultViewport: viewport })
const screenshots = process.env.DOOP_CANVAS_CHECK_SCREENSHOTS
try {
  const context = await browser.createBrowserContext()
  const page = await context.newPage()
  // Keep the page, fonts and frame requests independent from network timings.
  await page.setRequestInterception(true)
  page.on('request', (req) => {
    const url = new URL(req.url())
    void (url.protocol.startsWith('http') && url.origin !== origin.origin ? req.abort() : req.continue())
  })
  await context.setCookie(
    ...cookies.map((entry) => {
      const i = entry.indexOf('=')
      return { name: entry.slice(0, i), value: entry.slice(i + 1), url: origin.origin }
    }),
  )
  page.setDefaultTimeout(3000)
  const cdp = await page.createCDPSession()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const report = {
    timestamp: new Date().toISOString(),
    machine:
      process.platform === 'darwin'
        ? execFileSync('sysctl', ['-n', 'hw.model'], { encoding: 'utf8' }).trim()
        : process.platform,
    cpu: cpus()[0]?.model,
    arch: arch(),
    ramGB: totalmem() / 1024 ** 3,
    os: release(),
    chrome: await browser.version(),
    node: process.version,
    viewport,
    samples: {},
    errors,
  }

  const camera = () =>
    page.$eval('.stage', (stage) => {
      const bounds = stage.getBoundingClientRect()
      return {
        left: bounds.left,
        top: bounds.top,
        width: bounds.width,
        height: bounds.height,
        x: parseFloat(stage.style.getPropertyValue('--vx')),
        y: parseFloat(stage.style.getPropertyValue('--vy')),
        zoom: parseFloat(stage.style.getPropertyValue('--zoom')),
      }
    })
  const percentile = (values, p) => [...values].sort((a, b) => a - b)[Math.max(0, Math.ceil(values.length * p) - 1)]

  async function measure(event, act, refreshMs) {
    // Capture the browser's input timestamp and compare the camera at the end of
    // the first animation frame in which it changed. The timer runs after the
    // frame's callbacks, including Doop's wheel flush.
    await page.evaluate((event) => {
      const stage = globalThis.document.querySelector('.stage')
      const read = () =>
        stage.style.getPropertyValue('--vx') +
        '/' +
        stage.style.getPropertyValue('--vy') +
        '/' +
        stage.style.getPropertyValue('--zoom')
      const samples = []
      const pending = []
      const frames = []
      let count = 0
      let raf = 0
      function record(ev) {
        if (!ev.isTrusted || (event === 'pointermove' && ev.buttons !== 1)) return
        count++
        pending.push({ at: ev.timeStamp, before: read() })
      }
      function frame(at) {
        frames.push(at)
        setTimeout(() => {
          const now = globalThis.performance.now()
          const after = read()
          while (pending.length && pending[0].before !== after) samples.push(now - pending.shift().at)
        }, 0)
        raf = globalThis.requestAnimationFrame(frame)
      }
      raf = globalThis.requestAnimationFrame(frame)
      globalThis.addEventListener(event, record, { capture: true, passive: true })
      globalThis.finishCameraCheck = () => {
        globalThis.cancelAnimationFrame(raf)
        globalThis.removeEventListener(event, record, true)
        return { count, samples, frames }
      }
    }, event)
    await act()
    await pause(45)
    const { count, samples, frames } = await page.evaluate(() => globalThis.finishCameraCheck())
    const frameIntervals = frames.slice(1).map((time, i) => time - frames[i])
    return {
      inputCount: count,
      observed: samples.length,
      p50Ms: percentile(samples, 0.5),
      p95Ms: percentile(samples, 0.95),
      maxMs: Math.max(...samples),
      rafPerSecond: (1000 * (frames.length - 1)) / (frames.at(-1) - frames[0]),
      longRafIntervals: frameIntervals.filter((ms) => ms > 1.5 * refreshMs).length,
      samples,
      frameIntervals,
    }
  }

  async function open(url, expectedFrames) {
    await page.goto(url, { waitUntil: 'load' })
    await page.waitForFunction(
      (n) => globalThis.document.querySelectorAll('[data-frame-title]').length === n,
      {},
      expectedFrames,
    )
    await pause(350) // Stage settles CSS zoom 250 ms after the opening fit.
  }
  async function key(key) {
    await page.keyboard.press(key)
    await pause(25)
  }
  async function chord(mod, stroke) {
    await page.keyboard.down(mod)
    await key(stroke)
    await page.keyboard.up(mod)
  }
  async function frameDoc() {
    const frame = await (await page.waitForSelector(`iframe[title="${title}"]`)).contentFrame()
    await frame.waitForSelector('#copy')
    return frame
  }
  async function canvasPoint(frame, selector) {
    const element = await frame.waitForSelector(selector)
    const at = await element.evaluate((el) => {
      const rect = el.getBoundingClientRect()
      return {
        x: (rect.x + rect.width / 2) / globalThis.innerWidth,
        y: (rect.y + rect.height / 2) / globalThis.innerHeight,
      }
    })
    return (await frame.frameElement()).evaluate((el, at) => {
      const rect = el.getBoundingClientRect()
      return { x: rect.x + rect.width * at.x, y: rect.y + rect.height * at.y }
    }, at)
  }
  const picked = () =>
    page.$$eval('[data-row-key][aria-selected=true]', (rows) => rows.map((row) => row.dataset.rowKey))
  async function savedHtml(frame) {
    const canvas = await (await request(`/api/canvases/${frame.canvasId}`, { cookie })).json()
    return canvas.frames.find((item) => item.id === frame.id).html
  }
  const wheelAt = (at, deltaX, deltaY, zoom = false) =>
    cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', ...at, deltaX, deltaY, modifiers: zoom ? 2 : 0 })
  async function zoomAnchor(point) {
    const before = await camera()
    const at = { x: Math.round(point.x), y: Math.round(point.y) }
    await wheelAt(at, 0, -12, true)
    await pause(55)
    const scaled = await camera()
    const ratio = scaled.zoom / before.zoom
    const errorPx = Math.hypot(
      scaled.left + scaled.x + (at.x - before.left - before.x) * ratio - at.x,
      scaled.top + scaled.y + (at.y - before.top - before.y) * ratio - at.y,
    )
    await wheelAt(at, 0, 12, true)
    await pause(55)
    return { startZoom: before.zoom, zoomChanged: ratio > 1, errorPx }
  }

  for (const [name, sample] of Object.entries(canvases)) {
    const results = {}
    report.samples[name] = results
    const first = sample.frames[0]
    await open(sample.url, sample.frames.length)
    let frame = await frameDoc()
    results.counts = {
      boards: sample.frames.length,
      layersPerBoard: await frame.$$eval(
        'body *',
        (nodes) => nodes.length - nodes.filter((el) => el.tagName === 'BR').length,
      ),
      lockedPerBoard: await frame.$$eval('[data-doop-locked]', (nodes) => nodes.length),
      mountedIframesAtFit: await page.$$eval('.stage iframe', (nodes) => nodes.length),
    }
    if (screenshots && name === 'pressure') await page.screenshot({ path: join(screenshots, 'pressure-overview.png') })

    const overview = await camera()
    const pivot = {
      x: Math.round(overview.left + overview.width * 0.53),
      y: Math.round(overview.top + overview.height * 0.41),
    }
    const wheel = (dx, dy, zoom = false) => wheelAt(pivot, dx, dy, zoom)
    const refresh = await page.evaluate(async () => {
      const times = []
      while (times.length < 31) times.push(await new Promise(globalThis.requestAnimationFrame))
      return times.slice(1).map((time, i) => time - times[i])
    })
    results.idleRafMedianMs = percentile(refresh, 0.5)

    results.overviewZoomAnchor = await zoomAnchor(pivot)
    results.timing = {}
    results.timing.wheelPan = await measure(
      'wheel',
      async () => {
        for (let i = 0; i < 96; i++) {
          const direction = i % 16 < 8 ? 1 : -1
          await wheel(6 * direction, -3 * direction)
          await pause(10)
        }
      },
      results.idleRafMedianMs,
    )
    results.timing.pointerZoom = await measure(
      'wheel',
      async () => {
        for (let i = 0; i < 96; i++) {
          await wheel(0, i % 16 < 8 ? 2 : -2, true)
          await pause(10)
        }
      },
      results.idleRafMedianMs,
    )
    const mod = (await page.evaluate(() => /mac/i.test(globalThis.navigator.platform))) ? 'Meta' : 'Control'
    for (const held of ['Space', 'h']) {
      const before = await camera()
      if (held === 'Space') await page.keyboard.down('Space')
      else await key('h')
      await page.mouse.move(pivot.x, pivot.y)
      await page.mouse.down()
      const drag = async () => {
        for (let i = 1; i <= 60; i++) {
          await page.mouse.move(pivot.x + 2 * i, pivot.y + 0.6 * i)
          await pause(10)
        }
      }
      if (held === 'Space') results.timing.spacePan = await measure('pointermove', drag, results.idleRafMedianMs)
      else await drag()
      await page.mouse.up()
      if (held === 'Space') await page.keyboard.up('Space')
      else await key('v')
      const after = await camera()
      results[held === 'Space' ? 'spacePanDeltaPx' : 'handPanDeltaPx'] = [after.x - before.x, after.y - before.y]
    }

    await open(`${sample.url}?frame=${first.id}`, sample.frames.length)
    frame = await frameDoc()
    // Link entry fits a frame. Reset to 100% before editing the small targets.
    await chord(mod, '0')
    const copy = await canvasPoint(frame, '#copy')
    results.fullSizeZoomAnchor = await zoomAnchor(copy)
    await key('Escape')
    await page.mouse.click(copy.x, copy.y)
    await pause(350)
    results.plainHit = await picked()
    await page.keyboard.down(mod)
    await page.mouse.click(copy.x, copy.y)
    await page.keyboard.up(mod)
    await pause(350)
    results.deepHit = await picked()
    const locked = await canvasPoint(frame, '#locked')
    await page.keyboard.down(mod)
    await page.mouse.click(locked.x, locked.y)
    await page.keyboard.up(mod)
    await pause(300)
    results.lockedHit = await picked()

    // Open the nested text's row by its first three selections, even on builds
    // where the modifier-click did not reach the text.
    const row = (selector) => `[data-row-key="${first.id}|${selector}"]`
    await page.waitForSelector(row('#nested'))
    for (const id of ['#nested', '#inner']) {
      if (!(await page.$(row(id === '#nested' ? '#inner' : '#copy')))) await page.click(row(id) + ' [data-icon]')
    }
    await page.click(row('#copy'))
    const beforeFit = await camera()
    await chord('Shift', 'Digit2')
    await pause(310)
    results.layerFit = { before: beforeFit, after: await camera(), center: await canvasPoint(frame, '#copy') }
    if (screenshots && name === 'ordinary') await page.screenshot({ path: join(screenshots, 'ordinary-layer-fit.png') })

    await open(`${sample.url}?frame=${first.id}`, sample.frames.length)
    frame = await frameDoc()
    await chord(mod, '0')
    // Cross-parent drop of two selected layers through the Layers tree.
    await page.waitForSelector(row('#from'))
    if (!(await page.$(row('#alpha')))) await page.click(row('#from') + ' [data-icon]')
    await page.click(row('#alpha'))
    await page.keyboard.down('Shift')
    await page.click(row('#beta'))
    await page.keyboard.up('Shift')
    results.multiPick = await picked()
    const targetRow = await page.waitForSelector(row('#into'))
    // The first artboard is low in the front-to-back list on the stress canvas.
    // Scroll the target away from the edge where an in-progress drag auto-scrolls.
    await targetRow.evaluate((row) => row.scrollIntoView({ block: 'center' }))
    const from = await (await page.waitForSelector(row('#alpha'))).boundingBox()
    const into = await targetRow.boundingBox()
    results.dropRow = await page.evaluate(
      (x, y) => globalThis.document.elementFromPoint(x, y)?.closest('[data-row-key]')?.dataset.rowKey,
      into.x + 100,
      into.y + into.height / 2,
    )
    await page.mouse.move(from.x + 100, from.y + from.height / 2)
    await page.mouse.down()
    await page.mouse.move(into.x + 100, into.y + into.height / 2, { steps: 12 })
    await page.mouse.up()
    const parents = () =>
      frame.$$eval('#alpha,#beta,#locked', (nodes) =>
        Object.fromEntries(nodes.map((node) => [node.id, node.parentElement.id])),
      )
    await pause(250)
    results.afterDrop = await parents()
    await chord(mod, 'z')
    await pause(230)
    results.afterUndo = await parents()
    await page.keyboard.down(mod)
    await chord('Shift', 'z')
    await page.keyboard.up(mod)
    await pause(230)
    results.afterRedo = await parents()

    const at = await canvasPoint(frame, '#copy')
    await page.mouse.click(at.x, at.y, { count: 2 })
    // On an unopened group a double-click enters it. Another can reach the text.
    if (!(await frame.$('[contenteditable=true]'))) {
      await pause(300)
      await page.mouse.click(at.x, at.y, { count: 2 })
    }
    if (!(await frame.$('[contenteditable=true]'))) {
      await pause(300)
      await page.mouse.click(at.x, at.y, { count: 2 })
    }
    await frame.waitForSelector('#copy[contenteditable=true]')
    await frame.evaluate(() => {
      globalThis.inputCheck = []
      for (const type of ['compositionstart', 'compositionupdate', 'compositionend', 'input', 'keydown']) {
        globalThis.addEventListener(
          type,
          (event) =>
            globalThis.inputCheck.push({
              type,
              trusted: event.isTrusted,
              data: event.data,
              key: event.key,
              composing: event.isComposing,
            }),
          true,
        )
      }
    })
    await page.keyboard.press('ArrowRight')
    await cdp.send('Input.imeSetComposition', { text: 'zhongwen', selectionStart: 8, selectionEnd: 8 })
    await frame.waitForFunction(() => globalThis.document.querySelector('#copy').textContent.includes('zhongwen'))
    await pause(820)
    const persistedPreedit = (await savedHtml(first)).includes('zhongwen')
    await page.keyboard.press('Escape')
    await pause(110)
    const editStayedOpen = !!(await frame.$('#copy[contenteditable=true]'))
    if (editStayedOpen) await cdp.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 })
    else {
      await page.mouse.click(at.x, at.y, { count: 2 })
      await frame.waitForSelector('#copy[contenteditable=true]')
    }
    await cdp.send('Input.imeSetComposition', { text: 'huanxing', selectionStart: 8, selectionEnd: 8 })
    await cdp.send('Input.insertText', { text: '焕型时刻' })
    await frame.waitForFunction(() => globalThis.document.querySelector('#copy').textContent.includes('焕型时刻'))
    await pause(850)
    results.ime = {
      persistedPreedit,
      editStayedOpen,
      savedCommitted: (await savedHtml(first)).includes('焕型时刻'),
      events: await frame.evaluate(() => globalThis.inputCheck),
    }
    await key('Escape')
    await chord(mod, 'z')
    await pause(400)
    const undoHtml = await savedHtml(first)
    results.ime.afterUndo = { candidate: undoHtml.includes('zhongwen'), committed: undoHtml.includes('焕型时刻') }
    await page.keyboard.down(mod)
    await chord('Shift', 'z')
    await page.keyboard.up(mod)
    await pause(260)
    results.ime.savedRedo = (await savedHtml(first)).includes('焕型时刻')
    await page.reload({ waitUntil: 'load' })
    frame = await frameDoc()
    results.afterReloadParents = await parents()
    results.ime.afterReload = await frame.$eval('#copy', (copy) => copy.textContent.includes('焕型时刻'))
    console.log(
      name,
      JSON.stringify({
        counts: results.counts,
        deepHit: results.deepHit,
        afterDrop: results.afterDrop,
        persistedPreedit,
        editStayedOpen,
      }),
    )
  }
  if (output) await writeFile(output, JSON.stringify(report, null, 2) + '\n')
  else console.log(JSON.stringify(report, null, 2))
} finally {
  await browser.close()
}
