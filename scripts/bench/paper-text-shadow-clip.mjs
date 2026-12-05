/* eslint-disable no-undef -- Puppeteer callbacks use the page's globals. */
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import puppeteer from 'puppeteer-core'
import sharp from 'sharp'

const [address, output, interFile, mode] = process.argv.slice(2)
assert(
  address && output && interFile,
  'Usage: node scripts/bench/paper-text-shadow-clip.mjs <personal origin> <evidence directory> <Inter Regular WOFF2> [--baseline]',
)
assert(mode === undefined || mode === '--baseline')
const origin = new URL(address)
assert(origin.protocol === 'http:' && origin.hostname === '127.0.0.1' && origin.port)
await mkdir(output, { recursive: true })
const inter = (await readFile(interFile)).toString('base64')

async function api(path, data, method = data === undefined ? 'GET' : 'POST') {
  const res = await fetch(new URL(path, origin), {
    method,
    headers: { Origin: origin.origin, 'Content-Type': 'application/json' },
    body: data === undefined ? undefined : JSON.stringify(data),
  })
  assert(res.ok, `${method} ${path} returned ${res.status}`)
  return res.json()
}

assert((await api('/api/locale-config')).personalLocal)
const { id } = await api('/api/canvases', { name: '字形投影与圆形裁切' })
const path = `/api/canvases/${id}`
const { pages } = await api(path)
await api(`${path}/pages/${pages[0].id}/background`, { color: '#282828' }, 'PUT')
const add = (frame) => api(`${path}/frames`, frame)
// Keep the authored artboard's own overflow boundary in the independent, wider viewport.
const body = (width, height) =>
  `margin:0;width:${width}px;height:${height}px;position:relative;contain:layout;background:white;overflow:hidden`
const htmlRoot = '<!doctype html><html style="background:#282828">'
const text = await add({
  name: '字形',
  x: -320,
  y: -140,
  width: 220,
  height: 140,
  html: `${htmlRoot}<head><style>
    @font-face { font-family: Inter; src: url(data:font/woff2;base64,${inter}) format('woff2'); font-weight: 400 }
  </style></head><body style="${body(220, 140)}">
    <div id="glyph" data-doop-text data-doop-name="H" style="position:absolute;left:166px;top:30px;font:400 64px/78px Inter,sans-serif;color:#000">H</div>
  </body></html>`,
})
const avatar = await add({
  name: '圆形头像',
  x: 90,
  y: -140,
  width: 120,
  height: 120,
  html: `${htmlRoot}<body style="${body(120, 120)}">
    <div id="photo" data-doop-name="头像内容" style="position:absolute;left:14px;top:14px;width:130px;height:100px;background:#ddd"></div>
  </body></html>`,
})

const viewport = { width: 1500, height: 810, deviceScaleFactor: 2 }
const browser = await puppeteer.launch({
  executablePath:
    process.env.CHROME_PATH ||
    (process.platform === 'darwin'
      ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
      : '/usr/bin/chromium'),
  headless: true,
  defaultViewport: viewport,
})
const page = await browser.newPage()
const offline = await browser.newPage()
await offline.setViewport({ width: 410, height: 260, deviceScaleFactor: viewport.deviceScaleFactor })
await offline.setRequestInterception(true)
offline.on('request', (request) => (/^https?:/.test(request.url()) ? request.abort() : request.continue()))
const modifier = process.platform === 'darwin' ? 'Meta' : 'Control'
const url = new URL(`/c/${id}`, origin).href
const errors = []
const checks = { viewport, browser: await browser.version(), text: {}, avatar: {}, native: {} }
const field = (label) => `input[aria-label="${label}"]`
const clip = 'button[aria-label="裁剪溢出内容"]'
page.setDefaultTimeout(8000)
page.on('pageerror', (error) => errors.push(error.message))

async function shortcut(key) {
  await page.keyboard.down(modifier)
  await page.keyboard.press(key)
  await page.keyboard.up(modifier)
}
async function open() {
  await page.bringToFront()
  await page.goto(url)
  await page.waitForSelector('.stage [data-frame-title]')
  const activity = await page.$('button[aria-label="关闭面板"]')
  if (activity) await activity.click()
  await shortcut('0')
  await page.waitForFunction(() => Number(document.querySelector('.stage').style.getPropertyValue('--zoom')) === 1)
}
async function frameOf(frame) {
  const element = await page.waitForSelector(`iframe[title="${frame.name}"]`)
  const inner = await element.contentFrame()
  const surface = await element.evaluate((el) => {
    const box = el.closest('[data-frame-surface]').getBoundingClientRect()
    return { x: box.x, y: box.y, width: box.width, height: box.height }
  })
  return { element, inner, surface }
}
async function board(frame) {
  const [x, y] = await page.$$eval(
    '.stage [data-frame-title]',
    (labels, name) => {
      const box = labels.find((el) => el.textContent.trim() === name).getBoundingClientRect()
      return [box.x + 15, box.y + box.height / 2]
    },
    frame.name,
  )
  await page.mouse.click(x, y)
  await page.waitForSelector(`[data-row-key="${frame.id}"][aria-selected="true"]`)
}
async function layer(frame, selector, point) {
  const { element, inner } = await frameOf(frame)
  await inner.waitForSelector(selector)
  const box = await element.boundingBox()
  const [x, y] =
    point ??
    (await inner.$eval(selector, (el) => {
      const r = el.getBoundingClientRect()
      return [r.x + r.width / 2, r.y + r.height / 2]
    }))
  const [width, height] = await inner.evaluate(() => [innerWidth, innerHeight])
  await page.keyboard.down(modifier)
  await page.mouse.click(box.x + (x / width) * box.width, box.y + (y / height) * box.height)
  await page.keyboard.up(modifier)
  await page.waitForSelector(`[data-row-key="${frame.id}|${selector}"][aria-selected="true"]`)
  return inner
}
async function input(name, value) {
  await page.locator(field(name)).click({ count: 3 })
  await page.keyboard.press('Backspace')
  await page.keyboard.sendCharacter(String(value))
  await page.keyboard.press('Enter')
}
function frameSave(frame) {
  return page.waitForResponse(
    (res) =>
      res.request().method() === 'PATCH' && new URL(res.url()).pathname === `/api/frames/${frame.id}` && res.ok(),
  )
}
async function undo(frame) {
  const save = frameSave(frame)
  await shortcut('z')
  await (await save).json()
}
function waitOverflow(inner, overflow) {
  return inner.waitForFunction((value) => getComputedStyle(document.body).overflow === value, {}, overflow)
}
async function setClip(frame, inner, overflow) {
  const saved = frameSave(frame)
  await page.click(clip)
  await waitOverflow(inner, overflow)
  await (await saved).json()
}
function waitShadow(inner, expected) {
  return inner.waitForFunction(
    (value) => getComputedStyle(document.querySelector('#glyph')).textShadow.includes(value),
    {},
    expected,
  )
}
async function measure(frame, name, surface, leftInset, topInset) {
  const image = join(output, `${name}.png`)
  const dpr = viewport.deviceScaleFactor
  const left = Math.round((surface.x - leftInset) * dpr)
  const top = Math.round((surface.y - topInset) * dpr)
  const width = frame.width + 64 + leftInset
  const height = frame.height + 24 + topInset
  const cropped = await sharp(image)
    .extract({ left, top, width: width * dpr, height: height * dpr })
    .removeAlpha()
    .raw()
    .toBuffer()
  await sharp(cropped, { raw: { width: width * dpr, height: height * dpr, channels: 3 } })
    .resize(width, height)
    .png()
    .toFile(join(output, `${name}-crop.png`))
  const pixel = (x, y) => {
    const offsetX = (x + leftInset) * dpr + Math.floor(dpr / 2)
    const offsetY = (y + topInset) * dpr + Math.floor(dpr / 2)
    const offset = (offsetY * width * dpr + offsetX) * 3
    return Array.from(cropped.subarray(offset, offset + 3))
  }
  let coloredGlyphInside = 0
  let coloredGlyphOutside = 0
  let paintedOutsidePoint = null
  for (let y = 20; y < 125; y++) {
    for (let x = 0; x < Math.min(frame.width + 60, 280); x++) {
      const [r, g, b] = pixel(x, y)
      if (r > g + 40 && r > b + 20) {
        if (x >= frame.width + 2) {
          coloredGlyphOutside++
          paintedOutsidePoint = [x, y]
        } else coloredGlyphInside++
      }
    }
  }
  return {
    surface,
    coloredGlyphInside,
    coloredGlyphOutside,
    paintedOutsidePoint,
    corner: pixel(16, 16),
    middle: pixel(80, 55),
    pastRight: pixel(frame.width + 8, 55),
  }
}
async function capture(frame, name) {
  const { inner, surface, element } = await frameOf(frame)
  await page.evaluate(async () => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    await Promise.all([...document.querySelectorAll('[data-artboard-shadows] img')].map((img) => img.decode()))
  })
  await page.screenshot({ path: join(output, `${name}.png`) })
  const view = await inner.evaluate(() => [innerWidth, innerHeight])
  const radius = await element.evaluate((el) => getComputedStyle(el.closest('[data-frame-surface]')).borderRadius)
  assert.deepEqual(view, [frame.width, frame.height])
  assert.deepEqual([surface.width, surface.height], view)
  return { ...(await measure(frame, name, surface, 16, 20)), view, radius }
}

async function compareNative(frame, name) {
  const saved = (await api(path)).frames.find(({ id }) => id === frame.id)
  assert.deepEqual([saved.width, saved.height], [frame.width, frame.height])
  const dir = resolve(output, name)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'source.html'), saved.html)
  await page.browserContext().setDownloadBehavior({ policy: 'allow', downloadPath: dir })
  const exportButton = 'button[title="导出 HTML"]'
  await page.waitForSelector(exportButton)
  const summary = await page.$('details:not([open]):has(button[title="导出 HTML"]) > summary')
  if (summary) await summary.click()
  await page.locator(exportButton).click()
  const exportedName = `${frame.name}.html`
  const exported = join(dir, exportedName)
  let html
  for (let attempt = 0; attempt < 50 && html === undefined; attempt++) {
    html = await readFile(exported, 'utf8').catch((error) => {
      if (error.code !== 'ENOENT') throw error
    })
    if (html === undefined) await setTimeout(100)
  }
  assert(html?.includes('contain: layout') || html?.includes('contain:layout'))
  assert(!html.includes('data-artboard-shadows'))
  const surface = { x: 0, y: 0, width: frame.width, height: frame.height }
  const variants = {}
  await offline.bringToFront()
  for (const [kind, file] of Object.entries({ source: 'source.html', export: exportedName })) {
    await offline.goto(pathToFileURL(join(dir, file)).href)
    if (frame === text) await offline.evaluate(() => document.fonts.load('64px Inter'))
    const png = `${name}/${kind}`
    await offline.screenshot({ path: join(output, `${png}.png`) })
    variants[kind] = await measure(frame, png, surface, 0, 0)
  }
  assert.deepEqual(variants.export, variants.source)
  const sourceImage = await readFile(join(dir, 'source.png'))
  assert(sourceImage.equals(await readFile(join(dir, 'export.png'))))
  await page.bringToFront()
  checks.native[name] = variants
}
async function compareOutside(frame, state, editorImage, nativeImage) {
  const dpr = viewport.deviceScaleFactor
  const region = { left: (frame.width + 2) * dpr, top: 25 * dpr, width: 54 * dpr, height: 95 * dpr }
  const pixels = (image, extract) => sharp(join(output, image)).extract(extract).removeAlpha().raw().toBuffer()
  const [native, editor] = await Promise.all([
    pixels(nativeImage, region),
    pixels(editorImage, {
      ...region,
      left: region.left + Math.round(state.surface.x * dpr),
      top: region.top + Math.round(state.surface.y * dpr),
    }),
  ])
  let maxChannelDelta = 0
  let total = 0
  for (let i = 0; i < native.length; i += 3) {
    const delta = Math.max(
      Math.abs(native[i] - editor[i]),
      Math.abs(native[i + 1] - editor[i + 1]),
      Math.abs(native[i + 2] - editor[i + 2]),
    )
    maxChannelDelta = Math.max(maxChannelDelta, delta)
    total += delta
  }
  const pixelCount = region.width * region.height
  return { pixelCount, maxChannelDelta, meanMaxChannelDelta: total / pixelCount }
}
const textPaint = (inner) =>
  inner.$eval('#glyph', (el) => {
    const s = getComputedStyle(el)
    const r = el.getBoundingClientRect()
    return { textShadow: s.textShadow, boxShadow: s.boxShadow, font: s.font, bounds: [r.x, r.y, r.width, r.height] }
  })
const readShadowField = () =>
  page.$eval(field('阴影颜色'), (el) => {
    const field = el.closest('[data-property-field]')
    const swatch = field.querySelector('span[style]')
    return {
      value: el.value,
      placeholder: el.placeholder,
      rect: field.getBoundingClientRect().toJSON(),
      swatch: getComputedStyle(swatch).backgroundColor,
    }
  })

try {
  await page.evaluateOnNewDocument(() => {
    if (top !== self) return
    localStorage.setItem('doop-locale', 'zh-CN')
    localStorage.setItem('doop-theme', 'dark')
  })
  await open()
  let inner = await layer(text, '#glyph')
  await inner.evaluate(async () => await document.fonts.load('64px Inter'))
  assert(
    await inner.evaluate(() => [...document.fonts].some((face) => face.family === 'Inter' && face.status === 'loaded')),
  )
  await page.waitForSelector(field('字号'))
  assert.equal(await page.$('button[aria-label="添加内阴影"]'), null)
  checks.text.before = await capture(text, 'glyph-before')
  await page.click('button[aria-label="添加投影"]')
  await waitShadow(inner, '0px 4px 12px')
  await input('阴影横向偏移', 24)
  await waitShadow(inner, '24px 4px 12px')
  await input('阴影纵向偏移', 2)
  await waitShadow(inner, '24px 2px 12px')
  await input('阴影颜色', '#CC3366')
  await waitShadow(inner, '204, 51, 102')
  const opaqueShadow = (await textPaint(inner)).textShadow
  await input('阴影不透明度', 60)
  await waitShadow(inner, '0.6')
  const changedOpacity = (await textPaint(inner)).textShadow
  await undo(text)
  await waitShadow(inner, opaqueShadow)
  const restoredOpacity = (await textPaint(inner)).textShadow
  await page.evaluate(() => document.activeElement?.blur())
  const redoOpacity = frameSave(text)
  await page.keyboard.down('Shift')
  await shortcut('z')
  await page.keyboard.up('Shift')
  await (await redoOpacity).json()
  await waitShadow(inner, changedOpacity)
  await layer(text, '#glyph')
  checks.text.opacity = { before: opaqueShadow, changed: changedOpacity, undone: restoredOpacity }
  checks.text.clipped = { ...(await capture(text, 'glyph-clipped')), paint: await textPaint(inner) }
  checks.text.clipped.field = await readShadowField()
  assert.equal(checks.text.clipped.field.value.toUpperCase(), '#CC3366')
  assert.equal(checks.text.clipped.paint.boxShadow, 'none')
  assert(checks.text.clipped.coloredGlyphInside > 0)
  await input('阴影横向偏移', -44)
  await waitShadow(inner, '-44px 2px 12px')
  checks.text.separated = await capture(text, 'glyph-separated')
  assert(checks.text.separated.coloredGlyphInside > checks.text.clipped.coloredGlyphInside)
  await undo(text)
  await waitShadow(inner, '24px 2px 12px')
  await board(text)
  await setClip(text, inner, 'visible')
  checks.text.unclipped = await capture(text, 'glyph-unclipped')
  await undo(text)
  await waitOverflow(inner, 'hidden')
  checks.text.clipUndone = await capture(text, 'glyph-clip-undone')
  assert.equal(checks.text.clipUndone.coloredGlyphOutside, 0)
  await setClip(text, inner, 'visible')
  await layer(text, '#glyph')
  await input('阴影横向偏移', 38)
  await waitShadow(inner, '38px 2px 12px')
  checks.text.edited = { ...(await capture(text, 'glyph-edited')), paint: await textPaint(inner) }
  await undo(text)
  await waitShadow(inner, '24px 2px 12px')
  checks.text.undone = await capture(text, 'glyph-undone')
  await page.waitForFunction((selector) => document.querySelector(selector)?.value === '24', {}, field('阴影横向偏移'))
  const saveReappliedShadow = frameSave(text)
  await input('阴影横向偏移', 38)
  await waitShadow(inner, '38px 2px 12px')
  assert((await (await saveReappliedShadow).json()).html.includes('38px 2px 12px'))
  await open()
  inner = await layer(text, '#glyph')
  await waitShadow(inner, '38px 2px 12px')
  await page.waitForSelector(field('阴影颜色'))
  await page.$eval(field('阴影颜色'), (el) => el.scrollIntoView({ block: 'nearest' }))
  checks.text.reopened = { ...(await capture(text, 'glyph-reopened')), paint: await textPaint(inner) }
  checks.text.reopened.field = await readShadowField()
  assert.equal(checks.text.reopened.field.value.toUpperCase(), '#CC3366')
  assert.equal(checks.text.reopened.field.swatch, 'rgb(204, 51, 102)')
  await board(text)
  await compareNative(text, 'glyph-visible-html')
  await setClip(text, inner, 'hidden')
  checks.text.closed = await capture(text, 'glyph-closed')
  await compareNative(text, 'glyph-hidden-html')
  await undo(text)
  await waitOverflow(inner, 'visible')
  checks.text.closeUndone = await capture(text, 'glyph-close-undone')
  if (!mode) {
    const [x, y] = checks.text.closeUndone.paintedOutsidePoint
    const { surface } = await frameOf(text)
    await page.mouse.click(surface.x + text.width + 65, surface.y + text.height + 36)
    const hit = await page.evaluate(
      (x, y) => document.elementFromPoint(x, y)?.closest('[data-frame-surface], [data-artboard-shadows]') !== null,
      surface.x + x,
      surface.y + y,
    )
    assert(!hit)
    await page.mouse.click(surface.x + x, surface.y + y)
    assert.equal(await page.$(`[data-row-key="${text.id}"][aria-selected="true"]`), null)
    checks.text.hit = { outsidePaintedPoint: [x, y], targetsFrame: hit, selectedBoard: false }
    await layer(text, '#glyph')
    checks.text.hit.insideSelection = '#glyph'
  }

  await board(avatar)
  const avatarDoc = (await frameOf(avatar)).inner
  const savedRadius = frameSave(avatar)
  await input('圆角半径', 60)
  await avatarDoc.waitForFunction(() => getComputedStyle(document.body).borderTopLeftRadius === '60px')
  await (await savedRadius).json()
  checks.avatar.clipped = await capture(avatar, 'avatar-clipped')
  assert(checks.avatar.clipped.corner.every((channel) => channel < 64))
  assert.deepEqual(checks.avatar.clipped.middle, [221, 221, 221])
  await compareNative(avatar, 'avatar-hidden-html')
  await setClip(avatar, avatarDoc, 'visible')
  checks.avatar.unclipped = await capture(avatar, 'avatar-unclipped')
  await compareNative(avatar, 'avatar-visible-html')
  await undo(avatar)
  await waitOverflow(avatarDoc, 'hidden')
  checks.avatar.undone = await capture(avatar, 'avatar-undone')
  assert(checks.avatar.undone.corner.every((channel) => channel < 64))
  await page.waitForFunction(
    (selector) => document.querySelector(selector)?.getAttribute('aria-checked') === 'true',
    {},
    clip,
  )
  await setClip(avatar, avatarDoc, 'visible')
  await open()
  await board(avatar)
  await waitOverflow((await frameOf(avatar)).inner, 'visible')
  checks.avatar.reopened = await capture(avatar, 'avatar-reopened')
  if (!mode) {
    await layer(avatar, '#photo', [16, 16])
    checks.avatar.cornerSelection = '#photo'
  }
  await board(avatar)
  await setClip(avatar, (await frameOf(avatar)).inner, 'hidden')
  await board(text)
  await setClip(text, (await frameOf(text)).inner, 'hidden')
  await open()
  await board(avatar)
  await waitOverflow((await frameOf(avatar)).inner, 'hidden')
  checks.avatar.reopenedHidden = await capture(avatar, 'avatar-reopened-hidden')
  await board(text)
  await waitOverflow((await frameOf(text)).inner, 'hidden')
  checks.text.reopenedHidden = await capture(text, 'glyph-reopened-hidden')

  const nativeText = checks.native['glyph-visible-html'].source
  const nativeCircle = checks.native['avatar-visible-html'].source
  assert(nativeText.coloredGlyphOutside > 0)
  assert.equal(checks.native['glyph-hidden-html'].source.coloredGlyphOutside, 0)
  assert.equal(checks.text.closed.coloredGlyphOutside, 0)
  assert.equal(checks.text.reopenedHidden.coloredGlyphOutside, 0)
  assert.deepEqual(checks.avatar.reopenedHidden.corner, checks.avatar.clipped.corner)
  assert(
    checks.avatar.clipped.corner.every(
      (value, channel) => Math.abs(value - checks.native['avatar-hidden-html'].source.corner[channel]) <= 2,
    ),
  )
  assert.deepEqual(nativeCircle.corner, [221, 221, 221])
  if (mode === '--baseline') {
    assert.equal(checks.text.reopened.coloredGlyphOutside, 0)
    assert.notDeepEqual(checks.avatar.reopened.corner, nativeCircle.corner)
  } else {
    for (const [state, image] of Object.entries({
      edited: 'edited',
      reopened: 'reopened',
      closeUndone: 'close-undone',
    })) {
      const sample = checks.text[state]
      assert(sample.coloredGlyphOutside > 0)
      sample.nativeDifference = await compareOutside(
        text,
        sample,
        `glyph-${image}.png`,
        'glyph-visible-html/export.png',
      )
      assert(sample.nativeDifference.maxChannelDelta <= 2)
    }
    for (const state of [checks.avatar.unclipped, checks.avatar.reopened]) {
      assert.deepEqual(state.corner, nativeCircle.corner)
    }
  }
  assert.deepEqual(errors, [])
} catch (error) {
  await page.screenshot({ path: join(output, 'failure.png') })
  throw error
} finally {
  await writeFile(join(output, 'results.json'), JSON.stringify({ url, checks, errors }, null, 2))
  await browser.close()
}
