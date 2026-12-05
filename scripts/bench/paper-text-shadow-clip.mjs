import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import puppeteer from 'puppeteer-core'
import sharp from 'sharp'

const [address, output, interFile] = process.argv.slice(2)
assert(
  address && output && interFile,
  'Usage: node scripts/bench/paper-text-shadow-clip.mjs <personal origin> <evidence directory> <Inter Regular WOFF2>',
)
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
const body = 'margin:0;width:100%;height:100%;position:relative;background:white;overflow:hidden'
const text = await add({
  name: '字形',
  x: -320,
  y: -140,
  width: 220,
  height: 140,
  html: `<!doctype html><html><head><style>
    @font-face { font-family: Inter; src: url(data:font/woff2;base64,${inter}) format('woff2'); font-weight: 400 }
    html { width:100%; height:100% }
  </style></head><body style="${body}">
    <div id="glyph" data-doop-text data-doop-name="H" style="position:absolute;left:166px;top:30px;font:400 64px/78px Inter,sans-serif;color:#000">H</div>
  </body></html>`,
})
const avatar = await add({
  name: '圆形头像',
  x: 90,
  y: -140,
  width: 120,
  height: 120,
  html: `<!doctype html><html style="width:100%;height:100%"><body style="${body}">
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
const modifier = process.platform === 'darwin' ? 'Meta' : 'Control'
const url = new URL(`/c/${id}`, origin).href
const errors = []
const checks = { viewport, text: {}, avatar: {} }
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
async function layer(frame, selector) {
  const { element, inner } = await frameOf(frame)
  await inner.waitForSelector(selector)
  const box = await element.boundingBox()
  const [x, y] = await inner.$eval(selector, (el) => {
    const r = el.getBoundingClientRect()
    return [(r.x + r.width / 2) / innerWidth, (r.y + r.height / 2) / innerHeight]
  })
  await page.keyboard.down(modifier)
  await page.mouse.click(box.x + x * box.width, box.y + y * box.height)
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
function waitShadow(inner, expected) {
  return inner.waitForFunction(
    (value) => getComputedStyle(document.querySelector('#glyph')).textShadow.includes(value),
    {},
    expected,
  )
}
async function capture(frame, name) {
  const { surface } = await frameOf(frame)
  const dir = join(output, `${name}.png`)
  await page.screenshot({ path: dir })
  const dpr = viewport.deviceScaleFactor
  const left = Math.round((surface.x - 16) * dpr)
  const top = Math.round((surface.y - 20) * dpr)
  const width = surface.width + 80
  const height = surface.height + 44
  const cropped = await sharp(dir)
    .extract({ left, top, width: width * dpr, height: height * dpr })
    .removeAlpha()
    .resize(width, height)
    .raw()
    .toBuffer()
  await sharp(cropped, { raw: { width, height, channels: 3 } })
    .png()
    .toFile(join(output, `${name}-crop.png`))
  const pixel = (x, y) =>
    Array.from(cropped.subarray(((y + 20) * width + x + 16) * 3, ((y + 20) * width + x + 16) * 3 + 3))
  let coloredGlyphInside = 0
  let coloredGlyphOutside = 0
  for (let y = 20; y < 125; y++) {
    for (let x = 0; x < Math.min(width - 16, 270); x++) {
      const [r, g, b] = pixel(x, y)
      if (r > g + 40 && r > b + 20) {
        if (x >= surface.width) coloredGlyphOutside++
        else coloredGlyphInside++
      }
    }
  }
  return {
    surface,
    coloredGlyphInside,
    coloredGlyphOutside,
    corner: pixel(16, 16),
    middle: pixel(80, 55),
    pastRight: pixel(surface.width + 8, 55),
  }
}
const textPaint = (inner) =>
  inner.$eval('#glyph', (el) => {
    const s = getComputedStyle(el)
    const r = el.getBoundingClientRect()
    return { textShadow: s.textShadow, boxShadow: s.boxShadow, font: s.font, bounds: [r.x, r.y, r.width, r.height] }
  })
const readShadowField = () =>
  page.$eval(field('阴影颜色'), (el) => ({
    value: el.value,
    placeholder: el.placeholder,
    rect: el.closest('[data-property-field]').getBoundingClientRect().toJSON(),
  }))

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
  await layer(text, '#glyph')
  await input('阴影不透明度', 60)
  await waitShadow(inner, changedOpacity)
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
  await page.click(clip)
  await waitOverflow(inner, 'visible')
  checks.text.unclipped = await capture(text, 'glyph-unclipped')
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

  await board(avatar)
  const avatarDoc = (await frameOf(avatar)).inner
  await input('圆角半径', 60)
  await avatarDoc.waitForFunction(() => getComputedStyle(document.body).borderTopLeftRadius === '60px')
  checks.avatar.clipped = await capture(avatar, 'avatar-clipped')
  assert(checks.avatar.clipped.corner.every((channel) => channel < 64))
  assert.deepEqual(checks.avatar.clipped.middle, [221, 221, 221])
  await page.click(clip)
  await waitOverflow(avatarDoc, 'visible')
  checks.avatar.unclipped = await capture(avatar, 'avatar-unclipped')
  await undo(avatar)
  await waitOverflow(avatarDoc, 'hidden')
  checks.avatar.undone = await capture(avatar, 'avatar-undone')
  assert(checks.avatar.undone.corner.every((channel) => channel < 64))
  await page.waitForFunction(
    (selector) => document.querySelector(selector)?.getAttribute('aria-checked') === 'true',
    {},
    clip,
  )
  const saveReappliedClip = frameSave(avatar)
  await page.click(clip)
  await waitOverflow(avatarDoc, 'visible')
  await (await saveReappliedClip).json()
  await open()
  await board(avatar)
  await waitOverflow((await frameOf(avatar)).inner, 'visible')
  checks.avatar.reopened = await capture(avatar, 'avatar-reopened')
  assert.deepEqual(errors, [])
} catch (error) {
  await page.screenshot({ path: join(output, 'failure.png') })
  throw error
} finally {
  await writeFile(join(output, 'results.json'), JSON.stringify({ url, checks, errors }, null, 2))
  await browser.close()
}
