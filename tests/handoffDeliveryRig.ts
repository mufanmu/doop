import { execFile } from 'node:child_process'
import { cpSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import JSZip from 'jszip'
import type { Frame as BrowserFrame, Page } from 'puppeteer-core'
import sharp from 'sharp'
import { expect } from 'vitest'
import type { Manifest } from '../cli/doop/handoffPackage.ts'
import { hashOf } from '../cli/doop/project.ts'

export const run = promisify(execFile)
export const manifestOf = (root: string) => JSON.parse(readFileSync(join(root, 'handoff.json'), 'utf8')) as Manifest

export function hashes(root: string) {
  return Object.fromEntries(
    readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && !entry.parentPath.startsWith(join(root, '.git')))
      .map((entry) => {
        const file = join(entry.parentPath, entry.name)
        return [file.slice(root.length + 1), hashOf(readFileSync(file))]
      }),
  )
}

export async function gitReleases(root: string, output: string, editions: string[], name = 'doop-html') {
  const git = async (...args: string[]) =>
    (
      await run('git', args, {
        cwd: root,
        env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' },
      })
    ).stdout.trim()
  const bare = join(root, 'handoff.git')
  const author = join(root, 'author')
  await git('init', '--bare', '--initial-branch=delivery', bare)
  await git('init', '--initial-branch=delivery', author)
  const releases = []
  for (const [index, dir] of editions.entries()) {
    const version = `v${index + 1}`
    const tag = `${name}-${version}`
    if (index) await git('-C', author, 'rm', '-r', '--quiet', '--', '.')
    cpSync(dir, author, { recursive: true })
    await git('-C', author, 'add', '--all')
    await git(
      '-C',
      author,
      '-c',
      'user.name=Doop Delivery',
      '-c',
      'user.email=handoff@example.invalid',
      'commit',
      '-qm',
      `Deliver Doop HTML ${version}`,
    )
    await git('-C', author, 'tag', tag)
    await git('-C', author, 'push', bare, 'HEAD:refs/heads/delivery', `refs/tags/${tag}`)
    const commit = await git('-C', bare, 'rev-parse', `refs/tags/${tag}`)
    const zip = join(output, `${tag}.zip`)
    await git('-C', bare, 'archive', '--format=zip', `--output=${zip}`, tag)
    releases.push({ version, tag, commit, zip })
  }
  const portable = join(output, `${name}.bundle`)
  await git('-C', bare, 'bundle', 'create', portable, '--all')
  const clean = join(root, 'receiver-git')
  await git('clone', '--no-local', '--no-checkout', bare, clean)
  const checkout = (tag: string) => git('-C', clean, '-c', 'core.autocrlf=true', 'switch', '--detach', tag)
  const transferable = join(root, 'receiver-bundle')
  await git('clone', '--no-checkout', portable, transferable)
  for (const { tag, commit } of releases)
    expect(await git('-C', transferable, 'rev-parse', `refs/tags/${tag}`)).toBe(commit)
  return { releases, clean, checkout, portable }
}

/** A directory-only SMB substitute. The inbound package is unpacked from the copied archive. */
export async function receiveZip(root: string, zipPath: string): Promise<string> {
  const copy = join(root, 'receive.zip')
  mkdirSync(root, { recursive: true })
  cpSync(zipPath, copy)
  expect(hashOf(readFileSync(copy))).toBe(hashOf(readFileSync(zipPath)))
  const dest = join(root, 'unpacked')
  const zip = await JSZip.loadAsync(readFileSync(copy), { checkCRC32: true })
  for (const item of Object.values(zip.files)) {
    const path = resolve(dest, item.name)
    expect(path.startsWith(`${dest}/`)).toBe(true)
    if (item.dir) mkdirSync(path, { recursive: true })
    else {
      mkdirSync(resolve(path, '..'), { recursive: true })
      writeFileSync(path, await item.async('nodebuffer'))
    }
  }
  return dest
}

export async function shaderPixel(frame: BrowserFrame) {
  await frame.waitForSelector('#tide-surface[data-v-shader-status="ready"]')
  return frame.$eval('canvas#tide-surface', (canvas) => {
    const presentation = canvas.querySelector<HTMLImageElement>('img[data-v-shader-presentation]')
    if (presentation?.complete && presentation.naturalWidth) {
      const ctx = document.createElement('canvas').getContext('2d')!
      ctx.drawImage(presentation, 240, canvas.height - 1 - 88, 1, 1, 0, 0, 1, 1)
      return [...ctx.getImageData(0, 0, 1, 1).data]
    }
    if (presentation) return []
    const gl = canvas.getContext('webgl')!
    const bytes = new Uint8Array(4)
    gl.readPixels(240, 88, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, bytes)
    return [...bytes]
  })
}

export async function checkOffline(page: Page, dir: string, shot: string, animated = false) {
  const requests: string[] = []
  const errors: string[] = []
  await page.setViewport({ width: 1050, height: 905, deviceScaleFactor: 1 })
  await page.setOfflineMode(true)
  await page.setRequestInterception(true)
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: animated ? 'no-preference' : 'reduce' }])
  page.on('request', (request) => {
    if (/^https?:/i.test(request.url())) {
      requests.push(request.url())
      return request.abort()
    }
    return request.continue()
  })
  page.on('pageerror', (error) => errors.push(String(error)))
  await page.goto(pathToFileURL(join(dir, 'index.html')).href, { waitUntil: 'load' })
  const view = (await (await page.waitForSelector('iframe'))?.contentFrame())!
  const pixel = await shaderPixel(view)
  await page.waitForFunction(() => document.querySelector('#frame-status')?.textContent?.includes('Shader 1/1'))
  const render = await view.evaluate(async () => {
    const images = [...document.querySelectorAll<HTMLImageElement>('img:not([data-v-shader-presentation])')]
    await Promise.all(images.map((image) => image.decode()))
    const bg = getComputedStyle(document.querySelector('#background-image')!).backgroundImage.slice(5, -2)
    const background = new Image()
    background.src = bg
    await background.decode()
    return {
      title: document.querySelector('h1')?.textContent,
      sizes: Object.fromEntries(images.map((image) => [image.id, [image.naturalWidth, image.naturalHeight]])),
      background: [background.naturalWidth, background.naturalHeight],
      vectors: [...document.querySelectorAll<SVGUseElement>('use[id]')].map((use) => ({
        target: use.getAttribute('href'),
        width: use.getBBox().width,
        height: use.getBBox().height,
      })),
      cards: [...document.querySelectorAll('.reading-card')].map((card) => ({
        label: card.querySelector('h2')?.textContent,
        detail: card.querySelector('.card-detail')?.textContent?.trim(),
        unit: card.querySelector('.unit')?.textContent,
        note: card.querySelector('.card-note')?.textContent,
        noteColor: getComputedStyle(card.querySelector('.card-note')!).color,
      })),
      authoredScript: Reflect.get(globalThis, 'tideAuthoredScriptRan') ?? false,
      overflow: document.documentElement.scrollWidth > innerWidth,
    }
  })
  expect(render).toMatchObject({
    title: '潮汐记录',
    sizes: { 'imported-image': [232, 96], 'inline-image': [12, 12] },
    background: [54, 28],
    authoredScript: false,
    overflow: false,
  })
  expect(render.vectors).toEqual([
    { target: '#station-pin', width: 20, height: 22 },
    { target: expect.stringMatching(/^#doop-handoff-svg-/), width: 20, height: 20 },
  ])
  const box = (await (await view.$('#tide-surface'))?.boundingBox())!
  const screenshot = await page.screenshot({ path: shot, fullPage: true })
  const visible = await sharp(screenshot)
    .extract({
      left: Math.round(box.x + (box.width * 240.5) / 480),
      top: Math.round(box.y + (box.height * 87.5) / 176),
      width: 1,
      height: 1,
    })
    .removeAlpha()
    .raw()
    .toBuffer()
  if (!animated)
    expect(Math.abs(visible[1]! - pixel[1]!), 'the Shader must be visible in the composited preview').toBeLessThan(7)
  let animatedPixel: number[] | undefined
  if (animated) {
    await expect
      .poll(
        async () => {
          animatedPixel = await shaderPixel(view)
          return Math.abs(animatedPixel[1]! - pixel[1]!)
        },
        { timeout: 5000 },
      )
      .toBeGreaterThan(12)
  }
  await view.click('#detail-link')
  await page.waitForFunction(
    () => document.querySelector('iframe')?.contentDocument?.querySelector('h1')?.textContent === '观测详情',
  )
  const detail = (await (await page.waitForSelector('iframe'))?.contentFrame())!
  await detail.focus('button')
  await page.keyboard.press('Escape')
  await page.waitForFunction(
    () => document.querySelector('iframe')?.contentDocument?.querySelector('h1')?.textContent === '潮汐记录',
  )
  await page.click('[data-width="375"]')
  const narrow = (await (await page.waitForSelector('iframe'))?.contentFrame())!
  await narrow.waitForFunction(() => innerWidth === 375 && document.documentElement.scrollWidth === innerWidth)
  expect(requests).toEqual([])
  expect(errors).toEqual([])
  return { pixel, visible: [...visible], animatedPixel, requests, errors, ...render }
}
