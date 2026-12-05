import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import puppeteer from 'puppeteer-core'
import sharp from 'sharp'

const [address, output] = process.argv.slice(2)
assert(
  address && output,
  'Usage: node scripts/bench/paper-property-behavior.mjs <personal origin> <evidence directory>',
)
const origin = new URL(address)
assert(origin.protocol === 'http:' && origin.hostname === '127.0.0.1' && origin.port)
await mkdir(output, { recursive: true })

async function api(path, data, method = data === undefined ? 'GET' : 'POST') {
  const response = await fetch(new URL(path, origin), {
    method,
    headers: { Origin: origin.origin, 'Content-Type': 'application/json' },
    body: data === undefined ? undefined : JSON.stringify(data),
  })
  assert(response.ok, `${path} returned HTTP ${response.status}`)
  return response.json()
}

assert((await api('/api/locale-config')).personalLocal)
const { id } = await api('/api/canvases', { name: '画板行为复验' })
const details = () => api(`/api/canvases/${id}`)
const { pages } = await details()
await api(`/api/canvases/${id}/pages/${pages[0].id}/background`, { color: '#eeeeee' }, 'PUT')
const add = (frame) => api(`/api/canvases/${id}/frames`, frame)
const source = async (frame) => (await details()).frames.find((candidate) => candidate.id === frame.id)
const fit = await add({
  name: '适配',
  x: -430,
  y: -160,
  width: 240,
  height: 160,
  html: `<!doctype html><body style="margin:0;width:100%;height:100%;box-sizing:border-box;padding:16px 18px;
    display:flex;flex-direction:column;gap:12px;background:white">
    <div id="first" data-doop-name="首个子项" style="flex:none;width:96px;height:48px;background:#ddd"></div>
    <div id="last" data-doop-name="末个子项" style="flex:none;width:96px;height:40px;background:#ddd"></div>
  </body>`,
})
const shadow = await add({
  name: '影界',
  x: 10,
  y: -160,
  width: 220,
  height: 140,
  html: `<!doctype html><body style="margin:0;width:100%;height:100%;position:relative;overflow:hidden;background:white">
    <div id="plain" style="position:absolute;left:58px;top:25px;width:60px;height:50px;background:#ddd"></div>
    <div id="edge" style="position:absolute;left:155px;top:25px;width:65px;height:64px;background:#ddd;box-shadow:24px 2px 12px rgba(0,0,0,.6)"></div>
  </body>`,
})
const outside = await add({
  name: '选区外',
  x: 330,
  y: -135,
  width: 60,
  height: 50,
  html: `<!doctype html><body data-doop-canvas-element style="margin:0;width:100%;height:100%">
    <div id="outside" data-doop-drawing="rectangle" style="position:absolute;inset:0;background:#ddd"></div>
  </body>`,
})

const browser = await puppeteer.launch({
  executablePath:
    process.env.CHROME_PATH ||
    (process.platform === 'darwin'
      ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
      : '/usr/bin/chromium'),
  headless: true,
  defaultViewport: { width: 1703, height: 1126, deviceScaleFactor: 2 },
})
const page = await browser.newPage()
const checks = {}
const modifier = process.platform === 'darwin' ? 'Meta' : 'Control'
const field = (label) => `input[aria-label="${label}"]`
const clip = 'button[aria-label="裁剪溢出内容"]'
const mode = 'button[aria-label="将画板调整到内容尺寸"]'
const canvas = new URL(`/c/${id}`, origin).href
const errors = []
page.on('pageerror', (error) => errors.push(error.message))
page.setDefaultTimeout(8_000)

async function open() {
  await page.goto(canvas)
  await page.waitForSelector('.stage [data-frame-title]')
  const activity = await page.$('button[aria-label="关闭面板"], button[aria-label="Close panel"]')
  if (activity) await activity.click()
  await shortcut('0')
  await page.waitForFunction(() => Number(document.querySelector('.stage').style.getPropertyValue('--zoom')) === 1)
}
async function shortcut(key) {
  await page.keyboard.down(modifier)
  await page.keyboard.press(key)
  await page.keyboard.up(modifier)
}
async function frameOf(frame) {
  const element = await page.waitForSelector(`iframe[title="${frame.name}"]`)
  return { element, inner: await element.contentFrame() }
}
async function board(frame, extend = false) {
  const title = await page.waitForFunction(
    (name) => [...document.querySelectorAll('.stage [data-frame-title]')].some((el) => el.textContent.trim() === name),
    {},
    frame.name,
  )
  await title.dispose()
  const [x, y] = await page.$$eval(
    '.stage [data-frame-title]',
    (nodes, label) => {
      const box = nodes.find((node) => node.textContent.trim() === label).getBoundingClientRect()
      return [box.x + 20, box.y + box.height / 2]
    },
    frame.name,
  )
  if (extend) await page.keyboard.down('Shift')
  await page.mouse.click(x, y)
  if (extend) await page.keyboard.up('Shift')
  await page.waitForSelector(`[data-row-key="${frame.id}"][aria-selected="true"]`)
}
async function layer(frame, selector, shift = false) {
  const { element, inner } = await frameOf(frame)
  await inner.waitForSelector(selector)
  const box = await element.boundingBox()
  const [x, y] = await inner.$eval(selector, (el) => {
    const r = el.getBoundingClientRect()
    return [(r.x + r.width / 2) / innerWidth, (r.y + r.height / 2) / innerHeight]
  })
  await page.keyboard.down(modifier)
  if (shift) await page.keyboard.down('Shift')
  await page.mouse.click(box.x + x * box.width, box.y + y * box.height)
  if (shift) await page.keyboard.up('Shift')
  await page.keyboard.up(modifier)
  await page.waitForSelector(`[data-row-key="${frame.id}|${selector}"][aria-selected="true"]`)
  return inner
}
async function input(name, value) {
  const selector = field(name)
  await page.locator(selector).click({ count: 3 })
  await page.keyboard.press('Backspace')
  await page.keyboard.sendCharacter(String(value))
  await page.keyboard.press('Enter')
}
async function awaitSource(frame, expected) {
  const deadline = Date.now() + 8_000
  let latest
  while (Date.now() < deadline) {
    latest = await source(frame)
    if (expected(latest)) return latest
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  assert.fail(`Unexpected saved state for ${frame.name}: ${JSON.stringify(latest)}`)
}
async function readFit(name, expected, modes = [true, true]) {
  await awaitSource(fit, (saved) => saved.width === expected[0] && saved.height === expected[1])
  const { inner } = await frameOf(fit)
  await inner.waitForFunction(
    ([w, h], [fitW, fitH]) =>
      innerWidth === w &&
      innerHeight === h &&
      document.body.hasAttribute('data-doop-fit-width') === fitW &&
      document.body.hasAttribute('data-doop-fit-height') === fitH,
    {},
    expected,
    modes,
  )
  checks.fit[name] = await inner.evaluate(() => [
    innerWidth,
    innerHeight,
    document.body.hasAttribute('data-doop-fit-width'),
    document.body.hasAttribute('data-doop-fit-height'),
  ])
  await page.screenshot({ path: join(output, `fit-${name}.png`) })
}
async function shadowPixel(name) {
  const { element, inner } = await frameOf(shadow)
  const box = await element.boundingBox()
  const dpr = await page.evaluate(() => devicePixelRatio)
  const point = [Math.round((box.x + box.width + 12) * dpr), Math.round((box.y + 51) * dpr)]
  const path = join(output, `shadow-${name}.png`)
  await page.screenshot({ path })
  const pixel = await sharp(path)
    .extract({ left: point[0], top: point[1], width: 1, height: 1 })
    .removeAlpha()
    .raw()
    .toBuffer()
  return { pixel: [...pixel], point, viewport: await inner.evaluate(() => [innerWidth, innerHeight]) }
}
const fillName = '选区颜色 #DDDDDD'
const colorsOf = (inner) =>
  inner.evaluate(() =>
    ['#plain', '#edge'].map((selector) => getComputedStyle(document.querySelector(selector)).backgroundColor),
  )
const outsideColor = async () =>
  (await frameOf(outside)).inner.$eval('#outside', (el) => getComputedStyle(el).backgroundColor)

try {
  await page.evaluateOnNewDocument(() => {
    if (globalThis.top !== globalThis.self) return
    localStorage.setItem('doop-locale', 'zh-CN')
    localStorage.setItem('doop-theme', 'dark')
  })
  await open()
  checks.fit = {}
  await board(fit)
  await page.click(mode)
  await page.locator('::-p-text(宽度适配内容)').click()
  await awaitSource(fit, (saved) => saved.html.includes('data-doop-fit-width'))
  await page.locator('::-p-text(高度适配内容)').click()
  await page.keyboard.press('Escape')
  await readFit('before', [132, 132])
  const fitInner = await layer(fit, '#last')
  await input('宽度', 180)
  await input('高度', 80)
  await readFit('child-grows', [216, 172])
  await layer(fit, '#last')
  await page.keyboard.press('Backspace')
  await fitInner.waitForSelector('#last', { hidden: true })
  await readFit('child-removed', [132, 80])
  await shortcut('z')
  await fitInner.waitForSelector('#last')
  await readFit('undo-remove', [216, 172])
  await open()
  await readFit('reopened', [216, 172])
  await board(fit)
  await input('宽度', 270)
  await readFit('fixed-width', [270, 172], [false, true])
  assert.deepEqual(checks.fit['fixed-width'].slice(2), [false, true])
  await shortcut('z')
  await readFit('undo-fixed-width', [216, 172])
  assert.deepEqual(checks.fit['undo-fixed-width'].slice(2), [true, true])

  await board(shadow)
  await page.waitForFunction(
    (selector) => document.querySelector(selector)?.getAttribute('aria-checked') === 'true',
    {},
    clip,
  )
  const clipped = await shadowPixel('clipped')
  await page.click(clip)
  await awaitSource(shadow, (saved) => /overflow: visible/.test(saved.html))
  await page.waitForSelector('[data-artboard-shadows]')
  const visible = await shadowPixel('visible')
  assert(visible.pixel[0] < clipped.pixel[0] - 40)
  assert.deepEqual(visible.viewport, [220, 140])
  await shortcut('z')
  await page.waitForSelector('[data-artboard-shadows]', { hidden: true })
  assert.deepEqual((await shadowPixel('undo')).pixel, clipped.pixel)
  await page.click(clip)
  await awaitSource(shadow, (saved) => /overflow: visible/.test(saved.html))
  await open()
  await page.waitForSelector('[data-artboard-shadows]')
  const reopened = await shadowPixel('reopened')
  assert.deepEqual(reopened.pixel, visible.pixel)
  await board(shadow)
  await page.click(clip)
  await page.waitForSelector('[data-artboard-shadows]', { hidden: true })
  await page.click('button[aria-label="添加投影"]')
  await input('阴影横向偏移', 24)
  await input('阴影纵向偏移', 2)
  await input('阴影不透明度', 60)
  await page.waitForFunction(() =>
    [...document.querySelectorAll('[data-artboard-shadows] div')].some(
      (el) => el.style.boxShadow.includes('24px 2px 12px') && el.style.boxShadow.includes('0.6'),
    ),
  )
  const root = await shadowPixel('root-own')
  assert(root.pixel[0] < clipped.pixel[0] - 40)
  await shortcut('z')
  checks.shadow = { clipped, visible, reopened, root }

  await board(shadow)
  await page.waitForSelector(field(fillName))
  const hasPalette = () => page.$(field(fillName))
  const inner = await layer(shadow, '#plain')
  await page.waitForSelector(field('填充颜色'))
  await page.waitForSelector(field(fillName), { hidden: true })
  assert.equal(await hasPalette(), null)
  await layer(shadow, '#edge', true)
  await page.waitForSelector(field(fillName))
  await page.waitForSelector(field('选区颜色 #000000 的不透明度'))
  await page.screenshot({ path: join(output, 'colors-multiple.png') })
  await input(fillName, '#1d59cc')
  await awaitSource(shadow, (saved) => !saved.html.includes('background:#ddd'))
  assert.deepEqual(await colorsOf(inner), ['rgb(29, 89, 204)', 'rgb(29, 89, 204)'])
  assert.equal(await outsideColor(), 'rgb(221, 221, 221)')
  await page.screenshot({ path: join(output, 'colors-edited.png') })
  await shortcut('z')
  await page.waitForSelector(field(fillName))
  assert.deepEqual(await colorsOf(inner), ['rgb(221, 221, 221)', 'rgb(221, 221, 221)'])
  await page.screenshot({ path: join(output, 'colors-undo.png') })
  await input(fillName, '#1d59cc')
  await awaitSource(shadow, (saved) => !saved.html.includes('background:#ddd'))
  await open()
  const { inner: reopenedColor } = await frameOf(shadow)
  await reopenedColor.waitForSelector('#plain')
  checks.colors = { selected: await colorsOf(reopenedColor), outside: await outsideColor() }
  assert.deepEqual(checks.colors.selected, ['rgb(29, 89, 204)', 'rgb(29, 89, 204)'])
  assert.equal(checks.colors.outside, 'rgb(221, 221, 221)')

  const main = await add({
    name: '母件',
    x: -355,
    y: 70,
    width: 140,
    height: 100,
    html: '<!doctype html><body style="margin:0"><section id="card"><div style="width:64px;height:36px;background-color:#234ed7"></div></section></body>',
  })
  const instances = await add({
    name: '实例',
    x: -135,
    y: 70,
    width: 240,
    height: 140,
    html: '<!doctype html><body style="margin:0;display:flex;gap:20px"><div id="slot1"></div><div id="slot2"></div></body>',
  })
  const { component } = await api(`/api/canvases/${id}/components`, {
    name: '色样',
    frameId: main.id,
    element: '#card',
  })
  for (const target of ['#slot1', '#slot2'])
    await api(`/api/frames/${instances.id}/instances`, { component: component.id, target, position: 'inside' })
  await open()
  await board(instances)
  const readInstances = (inner) =>
    inner.$$eval('[data-doop-instance] > div', (els) => els.map((el) => getComputedStyle(el).backgroundColor))
  let instanceFrame = (await frameOf(instances)).inner
  await instanceFrame.waitForSelector('[data-doop-instance] > div')
  const beforeOverride = await readInstances(instanceFrame)
  assert.deepEqual(beforeOverride, ['rgb(35, 78, 215)', 'rgb(35, 78, 215)'])
  await input('选区颜色 #234ED7', '#3c845e')
  await awaitSource(instances, (saved) => saved.html.split('data-doop-overrides').length === 3)
  assert.deepEqual(await readInstances(instanceFrame), ['rgb(60, 132, 94)', 'rgb(60, 132, 94)'])
  assert.match((await source(main)).html, /#234ed7/)
  await shortcut('z')
  await awaitSource(instances, (saved) => !saved.html.includes('data-doop-overrides'))
  await instanceFrame.waitForFunction(() => {
    const layers = [...document.querySelectorAll('[data-doop-instance] > div')]
    return layers.length === 2 && layers.every((el) => getComputedStyle(el).backgroundColor === 'rgb(35, 78, 215)')
  })
  await page.waitForSelector(field('选区颜色 #234ED7'))
  assert.deepEqual(await readInstances(instanceFrame), beforeOverride)
  await input('选区颜色 #234ED7', '#3c845e')
  await awaitSource(instances, (saved) => saved.html.split('data-doop-overrides').length === 3)
  await open()
  instanceFrame = (await frameOf(instances)).inner
  await instanceFrame.waitForSelector('[data-doop-instance] > div')
  checks.overrides = { before: beforeOverride, reopened: await readInstances(instanceFrame) }
  assert.deepEqual(checks.overrides.reopened, ['rgb(60, 132, 94)', 'rgb(60, 132, 94)'])

  await board(fit)
  await board(shadow, true)
  const white = field('选区颜色 #FFFFFF')
  await page.waitForFunction(
    (selector) =>
      document.querySelector(selector)?.parentElement.parentElement.lastElementChild.textContent.trim() === '2',
    {},
    white,
  )
  await input('选区颜色 #FFFFFF', '#f5f6f7')
  const artboardFills = async () =>
    Promise.all(
      [fit, shadow].map(async (frame) => {
        const { inner } = await frameOf(frame)
        return inner.evaluate(() => getComputedStyle(document.body).backgroundColor)
      }),
    )
  const taupe = 'rgb(245, 246, 247)'
  for (const frame of [fit, shadow]) await awaitSource(frame, (saved) => saved.html.includes(taupe))
  checks.artboardColors = { edited: await artboardFills() }
  assert.deepEqual(checks.artboardColors.edited, [taupe, taupe])
  await page.screenshot({ path: join(output, 'colors-artboards-edited.png') })
  await shortcut('z')
  for (const frame of [fit, shadow]) {
    await awaitSource(frame, (saved) => !saved.html.includes(taupe))
    const { inner } = await frameOf(frame)
    await inner.waitForFunction(() => getComputedStyle(document.body).backgroundColor === 'rgb(255, 255, 255)')
  }
  await page.waitForSelector(white)
  checks.artboardColors.undone = await artboardFills()
  assert.deepEqual(checks.artboardColors.undone, ['rgb(255, 255, 255)', 'rgb(255, 255, 255)'])
  await page.screenshot({ path: join(output, 'colors-artboards-undo.png') })
  assert.deepEqual(errors, [])
} catch (error) {
  await page.screenshot({ path: join(output, 'failure.png') })
  throw error
} finally {
  await writeFile(join(output, 'results.json'), JSON.stringify({ canvas, checks, errors }, null, 2))
  await browser.close()
}
