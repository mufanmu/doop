import { createHash } from 'node:crypto'
import { HANDOFF_MARKER, HANDOFF_WIDTHS } from '../../shared/developerHandoff.ts'
import type { Interaction } from '../../shared/prototype.ts'
import type { PreviewFrame } from './handoffPreview.ts'

export interface BrowserFrame {
  id: string
  name: string
  page: string
  version: string
  width: number
  height: number
  html: string
  file: string
  layout: string
  interactions: PreviewFrame['interactions']
  hasShaderCanvas?: boolean
}

export function htmlText(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!,
  )
}

export function scriptData(value: unknown): string {
  return JSON.stringify(value).replace(
    /[<\u2028\u2029]/g,
    (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`,
  )
}

export function replays(interaction: Interaction): boolean {
  return interaction.trigger !== 'press' && ['navigate', 'back', 'scroll-to'].includes(interaction.action)
}

type MountShaders = typeof import('../../shared/shaderRuntime.ts').shadersForDocument

/** Serialized as trusted code in the offline index. Artboard code stays inactive in srcdoc. */
function openPreview(frames: BrowserFrame[], first: string, replay: typeof replays, mountShaders?: MountShaders) {
  const viewer = document.querySelector<HTMLIFrameElement>('#artboard')!
  const select = document.querySelector<HTMLSelectElement>('#frame')!
  const size = document.querySelector<HTMLInputElement>('#width')!
  const direct = document.querySelector<HTMLAnchorElement>('#open-frame')!
  const layout = document.querySelector<HTMLAnchorElement>('#open-layout')!
  const status = document.querySelector<HTMLElement>('#frame-status')!
  const back = document.querySelector<HTMLButtonElement>('#back')!
  const history: string[] = []
  const timers: number[] = []
  let current = first
  let renderer: ReturnType<MountShaders> | undefined

  function show(id: string, focusArtboard = false) {
    const frame = frames.find((candidate) => candidate.id === id)
    if (!frame) return
    for (const timer of timers.splice(0)) window.clearTimeout(timer)
    renderer?.dispose()
    renderer = undefined
    current = id
    back.disabled = history.length === 0
    select.value = id
    viewer.title = frame.name
    status.textContent = `${frame.page} · ${frame.width} × ${frame.height} · rev ${frame.version}`
    direct.href = frame.file
    direct.textContent = frame.hasShaderCanvas ? '查看展开的 HTML' : '单独打开画板'
    direct.hidden = false
    layout.href = frame.layout
    layout.hidden = false
    viewer.style.height = `${Math.max(300, frame.height)}px`
    viewer.onload = () => {
      const doc = viewer.contentDocument
      if (!doc || current !== id) return
      if (mountShaders && frame.hasShaderCanvas) {
        const active = mountShaders(doc, undefined, true)
        renderer = active
        void active.refresh().then(() => {
          if (active !== renderer) return
          const results = [...doc.querySelectorAll('canvas[data-v-shader-status]')].map((canvas) =>
            canvas.getAttribute('data-v-shader-status'),
          )
          const ready = results.filter((result) => result === 'ready').length
          status.textContent += ` · Shader ${ready}/${results.length}`
          if (ready < results.length)
            status.textContent += ` · ${[...new Set(results.filter((result) => result !== 'ready'))].join('、')}`
        })
      }
      const targets = frame.interactions.flatMap(({ anchor, interactions }) => {
        const el = doc.querySelector(`[data-handoff-interaction="${anchor}"]`)
        return el ? [{ el, interactions: interactions.filter(replay) }] : []
      })
      function fire(interaction: Interaction) {
        if (current !== id) return
        if (
          interaction.action === 'navigate' &&
          interaction.target &&
          interaction.target !== id &&
          frames.some((candidate) => candidate.id === interaction.target)
        ) {
          history.push(id)
          show(interaction.target, true)
        }
        if (interaction.action === 'back') {
          const previous = history.pop()
          if (previous) show(previous, true)
        }
        if (interaction.action === 'scroll-to' && interaction.target) {
          try {
            doc?.querySelector(interaction.target)?.scrollIntoView({ block: 'start' })
          } catch {
            /* Invalid selector in source. */
          }
        }
      }
      const visible = (el: Element) =>
        typeof el.checkVisibility !== 'function' || el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
      for (const { el, interactions } of targets) {
        for (const interaction of interactions) {
          if (interaction.trigger === 'hover') el.addEventListener('mouseenter', () => fire(interaction))
          if (interaction.trigger === 'delay')
            timers.push(
              window.setTimeout(() => {
                if (visible(el)) fire(interaction)
              }, interaction.delay ?? 0),
            )
        }
      }
      doc.addEventListener('click', (event) => {
        const target = event.target as Element | null
        const el = target?.closest?.('[data-handoff-interaction]')
        const interaction = targets.find((entry) => entry.el === el)?.interactions.find((i) => i.trigger === 'click')
        if (interaction) {
          event.preventDefault()
          fire(interaction)
        }
      })
      doc.addEventListener('keydown', (event) => {
        if (event.repeat) return
        for (const { el, interactions } of targets) {
          const interaction = interactions.find((i) => i.trigger === 'key' && i.key === event.key)
          if (!interaction || !visible(el)) continue
          event.preventDefault()
          fire(interaction)
          break
        }
      })
      if (focusArtboard) viewer.contentWindow?.focus()
    }
    viewer.srcdoc = frame.html
  }
  function resize(width: number) {
    if (!Number.isInteger(width) || width < 240 || width > 3840) return
    viewer.style.width = `${width}px`
    size.value = String(width)
    for (const button of document.querySelectorAll('[data-width]'))
      button.setAttribute('aria-pressed', String(button.getAttribute('data-width') === String(width)))
  }
  for (const button of document.querySelectorAll('[data-width]'))
    button.addEventListener('click', () => resize(Number(button.getAttribute('data-width'))))
  size.addEventListener('change', () => {
    if (size.checkValidity()) resize(size.valueAsNumber)
  })
  select.addEventListener('change', () => {
    history.length = 0
    show(select.value)
  })
  back.addEventListener('click', () => {
    const previous = history.pop()
    if (previous) show(previous)
  })
  resize(800)
  show(first)
}

const STYLES = `
:root{color-scheme:light;font:15px/1.55 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif;color:#192431;background:#f2f4f7}
*{box-sizing:border-box}
body{margin:0}
header{background:#fff;border-bottom:1px solid #dce2e8;padding:20px clamp(16px,4vw,48px);display:grid;gap:15px}
h1,p{margin:0}
h1{font-size:23px;line-height:1.28;overflow-wrap:anywhere}
a{color:#204faf;text-underline-offset:3px}
.meta,.note{font-size:13px;color:#4d5c70}
.links,.controls,.widths{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.links{gap:16px}
label{display:flex;align-items:center;gap:8px}
button,input,select{min-height:36px;border:1px solid #c7d0db;border-radius:6px;background:#fff;color:inherit;font:inherit;padding:4px 10px}
button{cursor:pointer}
button:disabled{cursor:default;color:#596878;background:#f4f6f8}
select{max-width:min(460px,70vw)}
input{width:7ch}
[aria-pressed="true"]{color:white;background:#254f96;border-color:#254f96}
:focus-visible{outline:2px solid #1c64dc;outline-offset:3px}
main{overflow:auto;padding:clamp(14px,3vw,32px);min-height:65vh}
iframe{display:block;border:0;background:white;margin-inline:auto;box-shadow:0 0 0 1px #d4dce5}
article{max-width:1100px;margin:28px auto;padding:0 20px}
details{padding:12px 0;border-block-end:1px solid #dce2e8}
pre{white-space:pre-wrap;overflow-wrap:anywhere;margin-bottom:0}
`

export function comparisonPage(title: string, summary: string, entries: { heading: string; text: string }[]): string {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${htmlText(title)}</title><style>${STYLES}</style></head>
<body><header><a href="index.html">返回预览</a><h1>${htmlText(title)}</h1><p>${htmlText(summary)}</p><a href="changes.json">JSON 差异</a></header>
<article>${entries.map(({ heading, text }) => `<details><summary>${htmlText(heading)}</summary><pre>${htmlText(text)}</pre></details>`).join('')}</article></body></html>\n`
}

export function browserIndex(
  name: string,
  revision: string,
  frames: BrowserFrame[],
  first: string,
  compared: boolean,
  shaderRuntime?: string,
  editable?: string,
): string {
  const script = `(${openPreview.toString()})(${scriptData(frames)},${scriptData(first)},${replays.toString()},${shaderRuntime ?? 'undefined'})`
  const digest = createHash('sha256').update(script).digest('base64')
  return `<!doctype html>${HANDOFF_MARKER}
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; frame-src 'self' about:; img-src data: blob:; font-src data:; script-src 'sha256-${digest}'; base-uri 'none'">
<title>${htmlText(name)} · 开发交付</title><style>${STYLES}</style></head><body>
<header><h1>${htmlText(name)}</h1><p class="meta">开发交付 · ${revision.slice(0, 16)} · 恢复画布请使用 Doop 项目备份</p>
<nav class="links" aria-label="交付文件"><a href="handoff.json">交付清单</a><a href="source/tokens.json">设计变量</a>${compared ? '<a href="changes.html">交付差异</a>' : ''}${editable ? `<a href="${htmlText(editable)}" download>Doop 可编辑源</a>` : ''}<a id="open-layout" href="#" hidden>画板布局声明</a><a id="open-frame" href="#" hidden>单独打开画板</a></nav>
<div class="controls"><label>画板 <select id="frame">${frames.map((frame) => `<option value="${htmlText(frame.id)}">${htmlText(frame.page)} / ${htmlText(frame.name)}</option>`).join('')}</select></label>
<div class="widths" role="group" aria-label="视口宽度">${HANDOFF_WIDTHS.map((width) => `<button type="button" data-width="${width}" aria-pressed="false">${width}</button>`).join('')}
<label>px <input id="width" type="number" min="240" max="3840" required aria-label="自定义视口宽度"></label></div><button type="button" id="back">返回上一状态</button></div>
<p class="note" id="frame-status" aria-live="polite"></p></header>
<main><iframe id="artboard" title="画板预览" sandbox="allow-same-origin"></iframe></main>
<script>${script}</script></body></html>\n`
}
