import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import puppeteer from 'puppeteer-core'
import sharp from 'sharp'

const [address, output, paperDirectory, svgFile] = process.argv.slice(2)
assert(
  address && output && paperDirectory && svgFile,
  'Usage: node scripts/bench/paper-object-properties.mjs <isolated Doop origin> <output> <local Paper evidence> <multi-path.svg>',
)
const origin = new URL(address)
assert(origin.protocol === 'http:' && origin.hostname === '127.0.0.1' && origin.port)
await mkdir(output, { recursive: true })

async function api(path, data) {
  const response = await fetch(new URL(path, origin), {
    method: data === undefined ? 'GET' : 'POST',
    headers: { Origin: origin.origin, 'Content-Type': 'application/json' },
    body: data === undefined ? undefined : JSON.stringify(data),
  })
  assert(response.ok, `${path} returned ${response.status}`)
  return response.json()
}

assert((await api('/api/locale-config')).personalLocal, 'Use an isolated personal workspace')
const { id: canvasId } = await api('/api/canvases', { name: '属性复验 · 交接清单' })
const create = (frame) => api(`/api/canvases/${canvasId}/frames`, frame)
const board = await create({
  name: '交接画板',
  x: -320,
  y: -103,
  width: 640,
  height: 206,
  html: `<!doctype html><html lang="zh-CN">
  <head><style>
  * { box-sizing: border-box }
  html, body { width: 100%; height: 100%; margin: 0 }
  h1, p { margin: 0 }
  body { color: #202a42; font: 14px "PingFang SC", system-ui, sans-serif }
  .card { width: 290px; height: 68px; display:flex; align-items:center; gap:10px; padding:14px; border-radius:8px; border:1px solid #b9c2d2 }
  .card svg { display:block; overflow:visible; flex:none }
  </style></head>
  <body style="display:flex;flex-direction:column;gap:0;padding:24px;background:#fff;border-radius:20px">
    <header style="height:74px;flex:none;padding:16px;border-radius:8px;background:linear-gradient(105deg, #234ed7, #4c68a0);display:flex;flex-direction:column">
      <h1 id="heading" style="width:100%;height:fit-content;font:600 28px/150% 'PingFang SC',sans-serif;letter-spacing:0em;color:#fff">交接清单</h1>
    </header>
    <div style="display:flex;gap:12px;margin-top:16px">
      <div class="card"><svg width="16" height="16" viewBox="0 0 16 16"><path id="pair-path" d="M.5 8H4l2-6 3.5 12 2-6H15.5" fill="none" stroke="#234ed7" stroke-width="2" /></svg><div><strong>字号核对</strong><p>待交接</p></div></div>
      <div class="card" style="background:#e8edf7"><svg width="16" height="16"><path d="M.5 8H4l2-6 3.5 12 2-6H15.5" fill="none" stroke="#234ed7" stroke-width="2" /></svg><div><strong>图标归档</strong><p>已完成</p></div></div>
    </div>
  </body></html>`,
})
function rectangle(name, x) {
  return create({
    name,
    x,
    y: 183,
    width: 93,
    height: 139,
    html: `<!doctype html><html><head></head><body data-doop-canvas-element="true" style="margin:0;width:100%;height:100%">
    <div id="sample-rectangle" data-doop-drawing="rectangle" data-doop-name="${name}" style="position:absolute;left:0;top:0;width:100%;height:100%;background:#ddd"></div></body></html>`,
  })
}
const first = await rectangle('矩形一', -112)
const second = await rectangle('矩形二', 0)
const frames = async () => (await api(`/api/canvases/${canvasId}`)).frames
const live = async (id) => (await frames()).find((frame) => frame.id === id)
const paperCss = JSON.parse(await readFile(join(paperDirectory, 'paper-editor-css.json'), 'utf8'))
const paperResize = JSON.parse(await readFile(join(paperDirectory, 'rectangle-resize.json'), 'utf8'))
const [width, height] = paperCss.viewport
const browser = await puppeteer.launch({
  executablePath:
    process.env.CHROME_PATH ||
    (process.platform === 'darwin'
      ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
      : '/usr/bin/chromium'),
  headless: true,
  defaultViewport: { width, height, deviceScaleFactor: 2 },
})
const captures = []
const checks = {}
const context = await browser.createBrowserContext()
const page = await context.newPage()

try {
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.evaluateOnNewDocument(() => {
    if (globalThis.top !== globalThis.self) return
    globalThis.localStorage.setItem('doop-locale', 'zh-CN')
    globalThis.localStorage.setItem('doop-theme', 'dark')
  })
  await page.setRequestInterception(true)
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (url.protocol.startsWith('http') && url.origin !== origin.origin) void request.abort()
    else void request.continue()
  })
  const canvas = new URL(`/c/${canvasId}`, origin).href
  await page.goto(canvas)
  page.setDefaultTimeout(8_000)
  await page.waitForSelector('.stage [data-frame-title]')
  async function dismissActivity() {
    const close = await page.$('button[aria-label="关闭面板"], button[aria-label="Close panel"]')
    if (close) await close.click()
  }
  await dismissActivity()
  const modifier = process.platform === 'darwin' ? 'Meta' : 'Control'
  const field = (label) => `input[aria-label="${label}"]`
  const button = (label) => `button[aria-label="${label}"]`
  const workFrame = (name) => page.waitForSelector(`iframe[title="${name}"]`)
  async function shortcut(key) {
    await page.keyboard.down(modifier)
    await page.keyboard.press(key)
    await page.keyboard.up(modifier)
  }
  async function persist(check, status) {
    const deadline = Date.now() + 8_000
    do {
      if (await check()) return
      await new Promise((resolve) => setTimeout(resolve, 45))
    } while (Date.now() < deadline)
    assert.fail(status)
  }
  async function input(label, value) {
    const selector = field(label)
    await page.waitForSelector(selector)
    await page.click(selector, { count: 3 })
    await page.keyboard.press('Backspace')
    if (value !== '') await page.keyboard.sendCharacter(String(value))
    await page.keyboard.press('Enter')
  }
  async function pick(name, target, deep = false) {
    const element = await workFrame(name)
    const inner = await element.contentFrame()
    await inner.waitForSelector(target)
    const bounds = await inner.$eval(target, (el) => {
      const r = el.getBoundingClientRect()
      if (el instanceof SVGGeometryElement) {
        const transform = el.getScreenCTM()
        if (transform) {
          const center = new DOMPoint(r.x + r.width / 2, r.y + r.height / 2)
          const filled =
            getComputedStyle(el).fill !== 'none' && el.isPointInFill(center.matrixTransform(transform.inverse()))
          const point = filled ? center : el.getPointAtLength(el.getTotalLength() * 0.25).matrixTransform(transform)
          return { x: point.x, y: point.y, width: innerWidth, height: innerHeight }
        }
      }
      return {
        x: r.left + Math.min(32, r.width / 2),
        y: r.top + r.height / 2,
        width: innerWidth,
        height: innerHeight,
      }
    })
    const box = await element.boundingBox()
    assert(box, `Frame ${name} is off-screen`)
    if (deep) await page.keyboard.down(modifier)
    await page.mouse.click(
      box.x + (bounds.x * box.width) / bounds.width,
      box.y + (bounds.y * box.height) / bounds.height,
    )
    if (deep) await page.keyboard.up(modifier)
    return inner
  }
  function dimensions(selector) {
    return page.$eval(selector, (element) => {
      const field = element.closest('[data-property-field]') ?? element.closest('label') ?? element
      const rect = field.getBoundingClientRect()
      const text = globalThis.getComputedStyle(element)
      const css = globalThis.getComputedStyle(field)
      const token = field.ownerDocument.createElement('span')
      token.style.cssText = 'display:none;outline:2px solid var(--personal-focus)'
      field.append(token)
      const themeOutline = globalThis.getComputedStyle(token).outline
      token.remove()
      return {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        fontSize: text.fontSize,
        radius: css.borderRadius,
        focus: css.outline,
        outlineOffset: css.outlineOffset,
        themeCorner: css.getPropertyValue('--personal-input-corner').trim(),
        themeOutlineOffset: css.getPropertyValue('--personal-input-outline-offset').trim(),
        themeFocus: css.getPropertyValue('--personal-focus').trim(),
        themeOutline,
        border: css.border,
        value: element.value,
      }
    })
  }
  async function capture(name, paperName) {
    const path = join(output, `${name}.png`)
    await page.screenshot({ path })
    if (paperName) {
      const crop = { left: width - 281, top: 0, width: 281, height }
      const [paper, doop] = await Promise.all([
        sharp(join(paperDirectory, `${paperName}.png`))
          .extract(crop)
          .png()
          .toBuffer(),
        sharp(path)
          .extract({ left: crop.left * 2, top: 0, width: crop.width * 2, height: crop.height * 2 })
          .resize({ width: crop.width, height: crop.height })
          .png()
          .toBuffer(),
      ])
      await sharp({ create: { width: 566, height, channels: 3, background: '#343434' } })
        .composite([
          { input: paper, left: 0, top: 0 },
          { input: doop, left: 285, top: 0 },
        ])
        .png()
        .toFile(join(output, `pair-${name}.png`))
    }
    captures.push(name)
  }
  async function panToPaper() {
    await shortcut('0')
    const frame = await workFrame(board.name)
    const rect = await frame.boundingBox()
    await page.keyboard.down('Space')
    await page.mouse.move(950, 330)
    await page.mouse.down()
    await page.mouse.move(950 + 531.5 - rect.x, 330 + 460 - rect.y, { steps: 5 })
    await page.mouse.up()
    await page.keyboard.up('Space')
  }
  const metric = () =>
    page.evaluate(() => ({
      width: globalThis.innerWidth,
      height: globalThis.innerHeight,
      dpr: globalThis.devicePixelRatio,
      zoom: +globalThis.getComputedStyle(globalThis.document.querySelector('.stage')).getPropertyValue('--zoom') || 1,
    }))

  async function focusProof(label, key, captureName) {
    const selector = field(label)
    const [x, y] = await page.$eval(selector, (input) => {
      const box = input.getBoundingClientRect()
      // The trailing token button can appear under the pointer on hover.
      return [box.x + Math.min(6, box.width / 4), box.y + box.height / 2]
    })
    await page.mouse.click(x, y)
    await page.waitForFunction(
      (name) => globalThis.document.activeElement?.getAttribute('aria-label') === name,
      {},
      label,
    )
    await page.mouse.move(width - 292, 70)
    checks[`${key}Focus`] = await dimensions(selector)
    await capture(`${captureName}-focus`)
    await page.keyboard.press('Tab')
    await page.keyboard.down('Shift')
    await page.keyboard.press('Tab')
    await page.keyboard.up('Shift')
    await page.waitForFunction(
      (name) => globalThis.document.activeElement?.getAttribute('aria-label') === name,
      {},
      label,
    )
    const keyboard = (checks[`${key}KeyboardFocus`] = await dimensions(selector))
    if (keyboard.themeCorner && keyboard.themeOutlineOffset) {
      assert.equal(keyboard.radius, keyboard.themeCorner)
      assert.equal(keyboard.outlineOffset, keyboard.themeOutlineOffset)
      assert.equal(keyboard.focus, keyboard.themeOutline)
      assert.match(keyboard.focus, /solid 2px$/)
    }
    await capture(`${captureName}-keyboard-focus`)
  }

  await panToPaper()
  checks.viewport = await metric()
  await page.click('.stage [data-frame-title]')
  await page.waitForSelector(field('宽度'))
  await capture('02-frame', '02-frame')
  checks.frameWidth = await dimensions(field('宽度'))
  assert.deepEqual(
    [checks.frameWidth.x, checks.frameWidth.y, checks.frameWidth.width, checks.frameWidth.height],
    [1435, 117, 80, 24],
  )
  await focusProof('宽度', 'frameWidth', '02-frame-width')
  await page.click(button('将画板调整到内容尺寸'))
  await capture('03-width-options', '03-width-options')
  await page.keyboard.press('Escape')

  await pick(first.name, '#sample-rectangle')
  await page.waitForFunction((sel) => globalThis.document.querySelector(sel)?.value === '93', {}, field('宽度'))
  await page.waitForSelector(field('圆角半径'))
  await capture('04-rectangle', '04-rectangle')
  checks.rectangleWidth = await dimensions(field('宽度'))
  await page.waitForSelector(field('圆角半径'))
  checks.radius = await dimensions(field('圆角半径'))
  await page.hover(field('宽度'))
  checks.widthHover = await dimensions(field('宽度'))
  await capture('04-width-hover')
  await page.click(field('宽度'), { count: 3 })
  checks.widthFocus = await dimensions(field('宽度'))
  await capture('04-width-focus')
  await page.keyboard.press('Tab')
  await page.keyboard.down('Shift')
  await page.keyboard.press('Tab')
  await page.keyboard.up('Shift')
  await page.waitForFunction(() => globalThis.document.activeElement?.getAttribute('aria-label') === '宽度')
  checks.widthKeyboardFocus = await dimensions(field('宽度'))
  await capture('04-width-keyboard-focus')
  await input('宽度', 109)
  await persist(async () => (await live(first.id)).width === 109, 'Width did not persist to the frame')
  const rectangleBoxes = async () => {
    const a = await (await workFrame(first.name)).boundingBox()
    const b = await (await workFrame(second.name)).boundingBox()
    return [
      [a.x, a.width],
      [b.x, b.width],
    ]
  }
  checks.widthChanged = await rectangleBoxes()
  assert.deepEqual(
    checks.widthChanged.map((box) => box[1]),
    paperResize.changed.boxes.map((box) => box[1]),
  )
  await capture('05-rectangle-edited', '05-rectangle-edited')
  await shortcut('z')
  await persist(async () => (await live(first.id)).width === 93, 'One undo did not restore the rectangle')
  checks.widthUndone = await rectangleBoxes()
  assert.deepEqual(
    checks.widthUndone.map((box) => box[1]),
    paperResize.after.boxes.map((box) => box[1]),
  )

  await page.keyboard.down('Shift')
  await pick(second.name, '#sample-rectangle')
  await page.keyboard.up('Shift')
  await page.waitForFunction((sel) => globalThis.document.querySelector(sel)?.value === '93', {}, field('宽度'))
  await page.waitForFunction(
    (sel) => globalThis.document.querySelector(sel)?.placeholder === '混合',
    {},
    field('X 坐标'),
  )
  await capture('06-multiple', '06-multiple')
  await input('宽度', 105)
  await persist(
    async () => (await live(first.id)).width === 105 && (await live(second.id)).width === 105,
    'Batch width did not save both frames',
  )
  await shortcut('z')
  await persist(
    async () => (await live(first.id)).width === 93 && (await live(second.id)).width === 93,
    'Batch resize needs more than one undo',
  )
  await input('填充颜色', '#aabbcc')
  await persist(
    async () =>
      (await live(first.id)).html.includes('170, 187, 204') && (await live(second.id)).html.includes('170, 187, 204'),
    'Batch paint did not save both frames',
  )
  await shortcut('z')
  await persist(
    async () => (await live(first.id)).html.includes('#ddd') && (await live(second.id)).html.includes('#ddd'),
    'Batch paint needs more than one undo',
  )
  checks.multiple = { mixed: 'X', common: '93 × 139', verified: ['resize', 'fill', 'undo both'] }

  const inner = await pick(board.name, '#heading', true)
  await page.waitForSelector(field('行高'))
  checks.fontSize = await dimensions(field('字号'))
  assert.deepEqual(
    [checks.fontSize.x, checks.fontSize.y, checks.fontSize.width, checks.fontSize.height],
    [1435, 492, 80, 24],
  )
  checks.spacingBefore = await inner.$eval('#heading', (el) => {
    const css = globalThis.getComputedStyle(el)
    return [css.fontSize, css.lineHeight, css.letterSpacing, css.fontWeight]
  })
  const zeroSpacing = checks.spacingBefore[2]
  assert(['normal', '0px'].includes(zeroSpacing))
  assert.deepEqual(checks.spacingBefore, ['28px', '42px', zeroSpacing, '600'])
  await capture('07-text', '07-text')
  await focusProof('字号', 'fontSize', '07-font')
  await page.click(button('排版设置'))
  await capture('08-text-settings', '08-text-settings')
  await page.keyboard.press('Escape')
  await pick(board.name, '#heading', true)
  await input('行高', '1.75')
  await inner.waitForFunction(
    () => globalThis.getComputedStyle(globalThis.document.querySelector('#heading')).lineHeight === '49px',
  )
  await input('字距', '5%')
  await inner.waitForFunction(
    () => globalThis.getComputedStyle(globalThis.document.querySelector('#heading')).letterSpacing === '1.4px',
  )
  await persist(
    async () => (await live(board.id)).html.includes('letter-spacing: 0.05em'),
    'Letter spacing did not save',
  )
  await capture('07-text-edited')
  await shortcut('z')
  await inner.waitForFunction(
    (zero) => globalThis.getComputedStyle(globalThis.document.querySelector('#heading')).letterSpacing === zero,
    {},
    zeroSpacing,
  )
  assert.equal(await inner.$eval('#heading', (el) => globalThis.getComputedStyle(el).lineHeight), '49px')
  await persist(async () => (await live(board.id)).html.includes('letter-spacing: 0em'), 'Undo did not persist')
  await page.reload()
  await dismissActivity()
  await panToPaper()
  const reopened = await pick(board.name, '#heading', true)
  await page.waitForFunction((sel) => globalThis.document.querySelector(sel)?.value === '175%', {}, field('行高'))
  checks.spacingReopened = await reopened.$eval('#heading', (el) => [
    globalThis.getComputedStyle(el).lineHeight,
    globalThis.getComputedStyle(el).letterSpacing,
  ])
  await capture('07-text-reopened')
  await input('行高', '')
  await reopened.waitForFunction(
    () => globalThis.getComputedStyle(globalThis.document.querySelector('#heading')).lineHeight === 'normal',
  )
  await shortcut('z')
  await reopened.waitForFunction(
    () => globalThis.getComputedStyle(globalThis.document.querySelector('#heading')).lineHeight === '49px',
  )

  await pick(board.name, '#pair-path', true)
  const svgSelect = 'select[aria-label="选择 SVG 形状"]'
  await page.waitForFunction(
    (select, stroke, width) =>
      !!document.querySelector(select) || (!!document.querySelector(stroke) && !document.querySelector(width)),
    {},
    svgSelect,
    field('边框宽度'),
    field('宽度'),
  )
  if (await page.$(svgSelect)) {
    const pathSelector = await page.$eval(
      svgSelect,
      (el) => [...el.options].find((option) => option.text === 'pair-path')?.value,
    )
    assert(pathSelector)
    await page.select(svgSelect, pathSelector)
  }
  await page.waitForSelector(field('边框宽度'))
  await page.waitForFunction((sel) => !globalThis.document.querySelector(sel), {}, field('宽度'))
  assert.equal(await page.$eval(field('边框宽度'), (el) => el.value), '2')
  assert.equal(await page.$(field('宽度')), null)
  await capture('16-vector-path', '16-icon-hit')

  // Use the file input behind Doop's Place image command.
  const file = await page.waitForSelector('input[type="file"][accept*=".svg"]')
  await file.uploadFile(resolve(svgFile))
  let imported
  await persist(async () => {
    imported = (await frames()).find((frame) => frame.html.includes('sample-right'))
    return !!imported
  }, 'File drop did not import the shared SVG')
  const selectedPath = 'svg[data-name="sample-right"] > path'
  const readPaint = (svg) =>
    svg.evaluate(() =>
      ['sample-left', 'sample-right'].map((name) => {
        const layer = globalThis.document.querySelector(`svg[data-name="${name}"]`)
        const css = globalThis.getComputedStyle(layer.querySelector('path'))
        return {
          id: layer.getAttribute('data-doop-id') ?? layer.id,
          fill: css.fill,
          stroke: css.stroke,
          width: css.strokeWidth,
        }
      }),
    )
  const row = () =>
    page.evaluate(
      () =>
        [...globalThis.document.querySelectorAll('[data-row-key][aria-selected="true"]')].find((el) =>
          el.innerText.includes('sample-right'),
        )?.dataset.rowKey,
    )
  const svg = await pick(imported.name, selectedPath, true)
  await persist(async () => !!(await row()), 'The right imported path was not selected')
  const selected = await row()
  const original = await readPaint(svg)
  assert(original[0].id && original[1].id && original[0].id !== original[1].id)
  assert.match(original[1].fill, /^url\(/)
  await page.waitForFunction((sel) => globalThis.document.querySelector(sel)?.value === '4', {}, field('边框宽度'))
  await input('填充颜色', '#cc0033')
  await svg.waitForFunction(
    (selector) => globalThis.getComputedStyle(globalThis.document.querySelector(selector)).fill === 'rgb(204, 0, 51)',
    {},
    selectedPath,
  )
  await input('边框宽度', 6)
  await svg.waitForFunction(
    (selector) => globalThis.getComputedStyle(globalThis.document.querySelector(selector)).strokeWidth === '6px',
    {},
    selectedPath,
  )
  const changed = await readPaint(svg)
  assert.deepEqual(changed[0], original[0])
  await persist(async () => (await live(imported.id)).html.includes('stroke-width: 6px'), 'Stroke edit did not save')
  await capture('svg-import-selected')
  async function undoPaint() {
    const response = page.waitForResponse(
      (result) =>
        result.request().method() === 'PATCH' &&
        new URL(result.url()).pathname === `/api/frames/${imported.id}` &&
        result.ok(),
    )
    await shortcut('z')
    await (await response).json()
  }
  await undoPaint()
  await svg.waitForFunction(
    (selector) => globalThis.getComputedStyle(globalThis.document.querySelector(selector)).strokeWidth === '4px',
    {},
    selectedPath,
  )
  await undoPaint()
  await svg.waitForFunction(
    (selector, fill) => globalThis.getComputedStyle(globalThis.document.querySelector(selector)).fill === fill,
    {},
    selectedPath,
    original[1].fill,
  )
  const undone = await readPaint(svg)
  assert.deepEqual(undone, original)
  checks.importedSvg = { selected, original, changed, undone }
  await page.waitForFunction(
    (selector) => globalThis.document.querySelector(selector)?.value === '',
    {},
    field('填充颜色'),
  )
  await input('填充颜色', '#cc0033')
  await svg.waitForFunction(
    (selector) => globalThis.getComputedStyle(globalThis.document.querySelector(selector)).fill === 'rgb(204, 0, 51)',
    {},
    selectedPath,
  )
  await input('边框宽度', 6)
  await persist(
    async () => (await live(imported.id)).html.includes('stroke-width: 6px'),
    'The re-applied stroke edit did not save',
  )
  await page.reload()
  await dismissActivity()
  await panToPaper()
  const svgReopened = await pick(imported.name, selectedPath, true)
  await persist(async () => (await row()) === selected, 'Reopening changed the selected path ID')
  assert.deepEqual(await readPaint(svgReopened), changed)
  await capture('svg-import-reopened')
  // Reapply a different stroke after reopening and verify a single undo
  // against the persisted fill and width.
  await input('边框宽度', 8)
  await svgReopened.waitForFunction(
    (selector) => globalThis.getComputedStyle(globalThis.document.querySelector(selector)).strokeWidth === '8px',
    {},
    selectedPath,
  )
  await shortcut('z')
  await svgReopened.waitForFunction(
    (selector) => globalThis.getComputedStyle(globalThis.document.querySelector(selector)).strokeWidth === '6px',
    {},
    selectedPath,
  )
  checks.importedSvg = { selected, original, changed, undone, reopened: await readPaint(svgReopened) }
  assert.deepEqual(checks.importedSvg.reopened, changed)

  const constraint = await create({
    name: '绝对定位与填满',
    x: -320,
    y: -103,
    width: 760,
    height: 220,
    html: `<!doctype html><html><body style="margin:0">
      <main id="holder" style="position:relative;width:640px;height:220px;overflow:hidden;background:#e8edf7">
        <div id="pinned" style="position:absolute;left:42px;top:46px;width:160px;height:36px;background:#234ed7"></div>
        <div id="both" style="position:absolute;left:42px;right:18px;top:96px;width:160px;height:36px;background:#554bcc"></div>
        <div id="normal" style="width:160px;height:30px;background:#202a42"></div>
      </main></body></html>`,
  })
  await page.reload()
  await dismissActivity()
  await panToPaper()
  const constraintFrame = await pick(constraint.name, '#pinned', true)
  const widthMode = 'select[aria-label="宽度模式"]'
  const ownBox = (frame, selector) =>
    frame.$eval(selector, (el) => {
      const child = el.getBoundingClientRect()
      const parent = el.parentElement.getBoundingClientRect()
      return [child.left - parent.left, child.width, child.right - parent.left]
    })
  const waitBox = (frame, selector, expected) =>
    persist(async () => {
      const box = await ownBox(frame, selector)
      return box.every((value, i) => value === expected[i])
    }, `Unexpected bounds for ${selector}. Expected ${expected}`)
  await page.waitForSelector(widthMode)
  const pinnedBefore = await ownBox(constraintFrame, '#pinned')
  assert.deepEqual(pinnedBefore, [42, 160, 202])
  await page.select(widthMode, 'fill')
  await waitBox(constraintFrame, '#pinned', [42, 598, 640])
  await capture('absolute-fill-640')
  await shortcut('z')
  await waitBox(constraintFrame, '#pinned', pinnedBefore)
  await page.waitForFunction((sel) => globalThis.document.querySelector(sel)?.value === 'fixed', {}, widthMode)
  await page.select(widthMode, 'fill')
  await waitBox(constraintFrame, '#pinned', [42, 598, 640])
  await persist(async () => (await live(constraint.id)).html.includes('right: 0px'), 'The right anchor did not persist')
  await page.reload()
  await dismissActivity()
  await panToPaper()
  const constraintReopened = await pick(constraint.name, '#pinned', true)
  await page.waitForFunction((sel) => globalThis.document.querySelector(sel)?.value === 'fill', {}, widthMode)
  await waitBox(constraintReopened, '#pinned', [42, 598, 640])
  await pick(constraint.name, '#holder', true)
  await page.waitForFunction((sel) => globalThis.document.querySelector(sel)?.value === '640', {}, field('宽度'))
  await input('宽度', 720)
  await waitBox(constraintReopened, '#pinned', [42, 678, 720])
  await pick(constraint.name, '#both', true)
  await page.waitForFunction((sel) => globalThis.document.querySelector(sel)?.value === '160', {}, field('宽度'))
  await page.select(widthMode, 'fill')
  await waitBox(constraintReopened, '#both', [42, 660, 702])
  await pick(constraint.name, '#normal', true)
  await page.waitForFunction((sel) => globalThis.document.querySelector(sel)?.value === '160', {}, field('宽度'))
  await page.select(widthMode, 'fill')
  await waitBox(constraintReopened, '#normal', [0, 720, 720])
  await capture('absolute-fill-720')
  checks.fillConstraints = {
    fields: ['left', 'width', 'right'],
    before: pinnedBefore,
    fill640: [42, 598, 640],
    afterUndo: pinnedBefore,
    reopened: [42, 598, 640],
    resized: await ownBox(constraintReopened, '#pinned'),
    bothAnchors: await ownBox(constraintReopened, '#both'),
    normalFlow: await ownBox(constraintReopened, '#normal'),
  }
  assert.deepEqual(errors, [])
} catch (error) {
  await page.screenshot({ path: join(output, 'failure.png') })
  throw error
} finally {
  await writeFile(join(output, 'operation-results.json'), JSON.stringify({ canvasId, checks, captures }, null, 2))
  await browser.close()
}
