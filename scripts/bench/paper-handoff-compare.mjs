import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import puppeteer from 'puppeteer-core'

const [address, reference, output] = process.argv.slice(2)
assert(
  address && reference && output,
  'Usage: node scripts/bench/paper-handoff-compare.mjs <personal origin> <Paper research evidence directory> <output>',
)
const origin = new URL(address)
assert(origin.protocol === 'http:' && origin.hostname === '127.0.0.1' && origin.href === `${origin.origin}/`)
await mkdir(output, { recursive: true })
const run = await mkdtemp(resolve(output, 'handoff-'))
const directory = join(run, 'package')

async function api(path, data, method = data === undefined ? 'GET' : 'POST') {
  const response = await fetch(new URL(path, origin), {
    method,
    headers: { Origin: origin.origin, 'Content-Type': 'application/json' },
    body: data === undefined ? undefined : JSON.stringify(data),
    redirect: 'error',
  })
  assert.ok(response.ok, `${path}: HTTP ${response.status}`)
  return response.json()
}

assert((await api('/api/locale-config')).personalLocal)
const executablePath =
  process.env.CHROME_PATH ||
  (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/bin/chromium')
const browser = await puppeteer.launch({ executablePath, headless: true })
try {
  const page = await browser.newPage()
  await page.setOfflineMode(true)
  await page.setViewport({ width: 800, height: 600, deviceScaleFactor: 1 })
  await page.goto(pathToFileURL(resolve(reference, 'source.html')).href)
  await page.waitForFunction(
    () => globalThis.document.querySelectorAll('button[data-component="TaskRow"]').length === 2,
  )
  // Take the initial rendered state and retain its CSS. The source function
  // produced the visible buttons and is absent from this captured markup.
  const html = await page.evaluate(() => {
    const root = globalThis.document.documentElement.cloneNode(true)
    for (const script of root.querySelectorAll('script')) script.remove()
    return '<!doctype html>\n' + root.outerHTML
  })
  const { id } = await api('/api/canvases', { name: '同源对照 · 交接清单' })
  const frame = await api(`/api/canvases/${id}/frames`, { name: '交接清单', width: 800, height: 420, html })
  await api(`/api/frames/${frame.id}/approval`, { status: 'ready_for_dev', expectedUpdatedAt: frame.updatedAt }, 'PUT')
  const key = await api('/api/agent-keys', { name: '同源交付复验' })
  try {
    const cli = fileURLToPath(new URL('../../public/cli/doop.mjs', import.meta.url))
    const env = { ...process.env, DOOP_API_KEY: key.secret, DOOP_CONFIG_DIR: join(run, 'config') }
    execFileSync(
      process.execPath,
      [cli, 'handoff', 'export', '--server', origin.origin, '--canvas', id, '-o', directory],
      { env },
    )
    execFileSync(process.execPath, [cli, 'handoff', 'verify', directory], { env })
  } finally {
    await api(`/api/agent-keys/${key.id}`, undefined, 'DELETE')
  }

  const manifest = JSON.parse(await readFile(join(directory, 'handoff.json'), 'utf8'))
  const rows = []
  for (const [name, file] of [
    ['Paper', resolve(reference, 'rendered-v2.html')],
    ['Doop', join(directory, manifest.frames[0].preview)],
  ]) {
    for (const width of [375, 520, 521, 800]) {
      await page.setViewport({ width, height: 600, deviceScaleFactor: 1 })
      await page.goto(pathToFileURL(file).href)
      const row = await page.evaluate(() => {
        const root = globalThis.document.querySelector('main') || globalThis.document.querySelector('body > div')
        const list = root.children[1]
        const [a, b] = list.children
        return {
          width: globalThis.innerWidth,
          height: globalThis.innerHeight,
          dpr: globalThis.devicePixelRatio,
          rootWidth: root.getBoundingClientRect().width,
          scrollWidth: globalThis.document.documentElement.scrollWidth,
          title: root.firstElementChild.innerText,
          first: a.innerText,
          second: b.innerText,
          direction: Math.abs(a.getBoundingClientRect().top - b.getBoundingClientRect().top) > 5 ? 'column' : 'row',
          buttons: root.querySelectorAll('button').length,
          paths: root.querySelectorAll('svg path').length,
        }
      })
      assert.equal(row.title, '交接清单')
      assert.match(row.first, /待交接/)
      assert.match(row.second, /已完成/)
      assert.equal(row.paths, 2)
      if (name === 'Paper') assert.deepEqual([row.rootWidth, row.buttons], [640, 0])
      else {
        assert.equal(row.buttons, 2)
        assert.equal(row.scrollWidth, width)
        assert.equal(row.direction, width <= 520 ? 'column' : 'row')
      }
      rows.push({ product: name, ...row })
      await page.screenshot({ path: join(output, `${name.toLowerCase()}-${width}.png`) })
    }
  }
  const report = {
    browser: await browser.version(),
    paper: '0.5.19 research JSX rendered offline',
    directory,
    revision: manifest.revision,
    rows,
  }
  await writeFile(join(output, 'results.json'), JSON.stringify(report, null, 2) + '\n')
  console.log(JSON.stringify(report))
} finally {
  await browser.close()
}
