import { lstatSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { resolveToken, tokensCss } from '../../shared/designTokens.ts'
import { HANDOFF_FORMAT, HANDOFF_MARKER, HANDOFF_SCHEMA, HANDOFF_WIDTHS } from '../../shared/developerHandoff.ts'
import { shaderRuntimeExpression } from '../../shared/shaderRuntime.ts'
import { readHandoffSnapshot } from './api.ts'
import { need, type Context, type Outcome } from './context.ts'
import { CliError, EXIT, usage } from './errors.ts'
import { installHandoff } from './handoffApply.ts'
import { HandoffAssets, licensesFrom } from './handoffAssets.ts'
import { includeProjectBackup } from './handoffBackup.ts'
import { browserIndex, comparisonPage, replays, scriptData, type BrowserFrame } from './handoffBrowser.ts'
import {
  compareReleases,
  compareText,
  fileEntries,
  json,
  revisionOf,
  verifyPackage,
  writePackage,
  type HandoffFiles,
  type Manifest,
  type Release,
} from './handoffPackage.ts'
import { inspectPreview, type HandoffObject } from './handoffPreview.ts'
import { hashOf } from './project.ts'

declare const DOOP_RUNTIME_LICENSE: string
declare const DOOP_PAPER_SHADERS_LICENSE: string
declare const DOOP_PAPER_SHADERS_NOTICE: string

const EXPORT_USAGE =
  'doop handoff export --canvas <id> -o <new-dir> [--base <package>] [--font-licenses <json>] [--project-backup <file>]'
const INSTALL_USAGE = 'doop handoff apply <package> -o <generated-dir> [--base <installed-package>]'

const PACKAGE_README = `# Doop 开发交付包

双击 \`index.html\`。工具栏可切换画板状态、选择 ${HANDOFF_WIDTHS.join('、')} px 或填写自定义宽度。查看安装前后的对象差异请打开 \`changes.html\`（指定上一包时生成）。

- \`handoff.json\` 记录画布、页面、画板审批版本、对象、值来源、文件散列与缺项。
- \`source/\` 提供源 HTML 文本、布局和字体声明、组件接口、模板、命名变量及主题。
- \`preview/\` 提供展开后的离线画板。离线页面重放点击、悬停、键盘和延时触发的画板前进、返回及定位滚动。其他动作和转场保留声明。业务脚本、联网资源及外部跳转在预览中关闭。
- \`generated/\` 提供展开画板的样式表和实例数据。元素内联样式查阅 \`preview/\` 或 \`source/\`。断点是原文件的 CSS 条件，断点 token 的声明和 CSS 条件各自记录。
- \`assets/\` 和 \`fonts/\` 保存原始图片、SVG、纹理，以及获准转交的字体与许可。请查看 \`handoff.json\` 中的缺项。系统字体取决于本机字体和源 CSS 的回退设置。
- 有可交接的 Shader 时，\`shaders/\` 提供原始 GLSL 与模块，\`runtime/\` 提供 Doop 预览使用的运行器。用 \`index.html\` 查看效果和编译状态。
- 若包含 \`editable/project.doop-backup\`，在支持这些画板的本地 Doop 首页选择「恢复项目备份」。同一项目的不同版本请用各自的本地 Doop 数据目录打开。

验证和安装可在离线设备运行。为开发者的手写代码使用独立目录。

\`\`\`sh
doop handoff verify v1
doop handoff apply v1 -o generated/doop
doop handoff apply v2 --base v1 -o generated/doop
doop handoff rollback v1 --base v2 -o generated/doop
\`\`\`

Git 提交整个交付目录，包括 \`.gitattributes\`。通过 SMB 交接时，复制同一目录或其完整 ZIP，解压后在接收设备上运行 \`doop handoff verify\`。保留各版本目录供核对和回滚。
`

function fileKey(id: string): string {
  return Buffer.from(id).toString('hex')
}

async function exportHandoff(context: Context): Promise<Outcome> {
  const out = resolve(context.cwd, need(context.flags.out, 'an output directory', EXPORT_USAGE))
  if (lstatSync(out, { throwIfNoEntry: false })) throw new CliError(`destination already exists: ${out}`)
  const base = context.flags.base ? verifyPackage(resolve(context.cwd, context.flags.base)).manifest : undefined
  const connection = context.connection
  const canvasId = context.canvasId()
  if (base && (base.source.canvasId !== canvasId || base.source.server !== connection.server))
    throw new CliError('handoff packages must come from the same canvas and server')
  const snapshot = await readHandoffSnapshot(connection, canvasId)
  if (snapshot.schemaVersion !== HANDOFF_SCHEMA || snapshot.canvas.id !== canvasId)
    throw new CliError('the server returned an unexpected handoff schema or canvas')
  if (!snapshot.frames.length)
    throw new CliError('the canvas has no visible frames marked ready for dev', EXIT.notFound)

  const payload: HandoffFiles = new Map([['.gitattributes', '* -text -filter -ident -working-tree-encoding\n']])
  const licenses = licensesFrom(
    context.flags['font-licenses'] ? resolve(context.cwd, context.flags['font-licenses']) : undefined,
  )
  const editable = context.flags['project-backup']
    ? includeProjectBackup(resolve(context.cwd, context.flags['project-backup']), snapshot, payload, licenses)
    : undefined
  const assets = new HandoffAssets(payload, connection.server, snapshot.assetOrigin, snapshot.fonts, licenses)
  for (const frame of snapshot.frames) inspectPreview(frame, (ref, kind) => assets.discover(frame.id, ref, kind))
  await assets.materialize()

  const { canvas, components, tokens, themes } = snapshot
  const objects: HandoffObject[] = []
  const losses: Release['losses'] = []
  const releaseFrames: Release['frames'] = []
  const screens: BrowserFrame[] = []
  const generated: { id: string; stylesheet: string; instances: HandoffObject[] }[] = []
  const shaderResources = new Map<string, Record<string, unknown>>()
  let usesPaperShaders = false
  const ready = new Set(snapshot.frames.map((frame) => frame.id))
  const usedBy = (name: string, key: 'tokens' | 'components') =>
    snapshot.frames
      .filter((frame) => frame.dependencies[key].includes(name))
      .map((frame) => frame.id)
      .sort()

  for (const frame of snapshot.frames) {
    const preview = inspectPreview(frame, (url, kind) => assets.resolve(url, kind), assets.symbolsFor(frame.id))
    const key = fileKey(frame.id)
    const source = `source/frames/${key}.html.txt`
    const previewFile = `preview/${key}.html`
    const css = `generated/frame-${key}.css`
    const layout = `source/frames/${key}.layout.json`
    payload.set(source, `${HANDOFF_MARKER}\n${frame.source}`)
    payload.set(previewFile, preview.html)
    payload.set(css, `/* ${HANDOFF_MARKER} */\n${preview.css}\n`)
    for (const { entry, modules, vertexEntry, scope, effect } of preview.shaders) {
      usesPaperShaders ||= Boolean(effect)
      for (const [id, text] of Object.entries(modules)) {
        const scoped = scope ? `-${hashOf(scope).slice(0, 14)}` : ''
        const file = `shaders/${key}${scoped}-${fileKey(id)}.glsl`
        payload.set(file, text)
        if (id === entry || id === vertexEntry || !shaderResources.has(file))
          shaderResources.set(file, {
            kind: id === entry ? 'shader-source' : id === vertexEntry ? 'shader-vertex' : 'shader-module',
            source: scope ? `${frame.id}:${scope}#${id}` : `${frame.id}#${id}`,
            file,
            sha256: hashOf(text),
            status: 'bundled',
            frames: [frame.id],
            ...(effect ? { effect, license: 'shaders/PAPER-LICENSE.txt' } : {}),
          })
      }
    }
    payload.set(
      layout,
      json({ lang: preview.lang, declarations: preview.layout, cssVariableReferences: frame.dependencies.tokens }),
    )

    const { source: _source, rendered: _rendered, instances: _instances, ...metadata } = frame
    releaseFrames.push({ ...metadata, source, preview: previewFile, generatedCss: css, layout, lang: preview.lang })
    screens.push({
      id: frame.id,
      name: frame.name,
      page: canvas.pages.find((page) => page.id === frame.pageId)?.name ?? frame.pageId,
      version: frame.version,
      width: frame.width,
      height: frame.height,
      html: preview.html,
      file: previewFile,
      layout,
      interactions: preview.interactions,
      ...(preview.hasShaderCanvas && { hasShaderCanvas: true }),
    })
    const instances = preview.objects.filter((item) => item.kind === 'instance')
    generated.push({ id: frame.id, stylesheet: basename(css), instances })
    objects.push(
      {
        kind: 'frame',
        id: frame.id,
        frames: [frame.id],
        values: {
          name: frame.name,
          pageId: frame.pageId,
          width: frame.width,
          height: frame.height,
          lang: preview.lang,
        },
      },
      ...preview.objects,
    )
    for (const item of preview.losses) losses.push({ frameId: frame.id, ...item })
    for (const item of preview.objects.filter((item) => item.kind === 'interaction')) {
      const list = item.values.interactions as BrowserFrame['interactions'][number]['interactions']
      for (const interaction of list) {
        if (!replays(interaction))
          losses.push({ frameId: frame.id, reason: 'prototype-action-not-replayed', at: item.id })
        if (interaction.transition !== 'instant')
          losses.push({ frameId: frame.id, reason: 'prototype-transition-not-replayed', at: item.id })
        if (
          interaction.target &&
          ['navigate', 'overlay', 'swap-overlay'].includes(interaction.action) &&
          !ready.has(interaction.target)
        )
          losses.push({
            frameId: frame.id,
            reason: 'prototype-target-not-in-ready-set',
            at: `${item.id} → ${interaction.target}`,
          })
      }
    }
  }

  for (const page of canvas.pages) {
    const frames = releaseFrames.filter((frame) => frame.pageId === page.id).map((frame) => frame.id)
    if (frames.length) objects.push({ kind: 'page', id: page.id, frames, values: { ...page } })
  }
  for (const component of components) {
    const path = `source/components/${fileKey(component.id)}`
    const { template, rawCss, ...values } = component
    payload.set(`${path}.html.txt`, `${HANDOFF_MARKER}\n${template}`)
    payload.set(`${path}.css`, `/* ${HANDOFF_MARKER} */\n${rawCss}`)
    payload.set(`${path}.json`, json(values))
    objects.push({
      kind: 'component',
      id: component.id,
      frames: usedBy(component.id, 'components'),
      values: {
        ...values,
        template: `${path}.html.txt`,
        templateSha256: hashOf(template),
        stylesheet: `${path}.css`,
        stylesheetSha256: hashOf(rawCss),
        metadata: `${path}.json`,
      },
    })
    if (!component.code?.name && !component.code?.path)
      losses.push({ reason: 'component-code-mapping-unset', at: component.id })
  }
  for (const token of tokens) {
    const { updatedAt: _time, updatedBy: _user, ...values } = token
    const resolved = Object.fromEntries(
      ['default', ...themes].map((theme) => [theme, resolveToken(tokens, token.name, theme)]),
    )
    // Keep aliases as authored, while giving developers the values applied in each mode.
    objects.push({
      kind: 'token',
      id: token.name,
      frames: usedBy(token.name, 'tokens'),
      values: { ...values, resolved, source: 'canvas-token' },
    })
    if (Object.values(resolved).includes(null)) losses.push({ reason: 'token-alias-unresolved', at: token.name })
  }
  for (const face of snapshot.fonts)
    objects.push({
      kind: 'font',
      id: face.id,
      frames: snapshot.frames.filter((frame) => frame.rendered.includes(face.url)).map((frame) => frame.id),
      values: { ...face, source: 'canvas-font-library' },
    })

  const shaderFrames = screens.filter((frame) => frame.hasShaderCanvas).map((frame) => frame.id)
  const shaderRuntime = shaderFrames.length ? shaderRuntimeExpression() : undefined
  if (shaderRuntime) {
    const file = 'runtime/doop-shader.js'
    const text = `export const mountDoopShaders = ${shaderRuntime}\n`
    payload.set(file, text)
    const license = typeof DOOP_RUNTIME_LICENSE === 'string' ? 'runtime/LICENSE.txt' : undefined
    if (license) payload.set(license, DOOP_RUNTIME_LICENSE)
    shaderResources.set(file, {
      kind: 'shader-runtime',
      source: usesPaperShaders ? 'doop-webgl' : 'doop-webgl1',
      file,
      sha256: hashOf(text),
      status: 'bundled',
      frames: shaderFrames,
      license,
    })
  }
  if (usesPaperShaders) {
    const license =
      typeof DOOP_PAPER_SHADERS_LICENSE === 'string'
        ? DOOP_PAPER_SHADERS_LICENSE
        : readFileSync(new URL('../../public/shaders/LICENSE', import.meta.url), 'utf8')
    const notice =
      typeof DOOP_PAPER_SHADERS_NOTICE === 'string'
        ? DOOP_PAPER_SHADERS_NOTICE
        : readFileSync(new URL('../../public/shaders/NOTICE', import.meta.url), 'utf8')
    payload.set('shaders/PAPER-LICENSE.txt', license)
    payload.set('shaders/PAPER-NOTICE.txt', notice)
  }
  const inventory = [...assets.inventory(), ...shaderResources.values()]
  payload.set('source/tokens.json', json({ tokens, themes }))
  payload.set('source/tokens.css', tokensCss(tokens, themes))
  payload.set(
    'generated/instances.js',
    `// ${HANDOFF_MARKER}\nglobalThis.doopHandoffFrames = ${scriptData(generated)}\n`,
  )
  payload.set('README.md', PACKAGE_README)
  objects.sort((a, b) => compareText(a.kind, b.kind) || compareText(a.id, b.id))
  const release: Release = {
    format: HANDOFF_FORMAT,
    schemaVersion: HANDOFF_SCHEMA,
    source: { server: connection.server, canvasId: canvas.id, name: canvas.name, doopVersion: snapshot.doopVersion },
    frames: releaseFrames,
    objects,
    losses,
    assets: inventory,
    ...(editable && { editable }),
    files: fileEntries(payload, 'payload'),
  }
  const revision = revisionOf(release)
  const manifest: Manifest = { ...release, revision, ...(base ? { comparedWith: base.revision } : {}) }
  const first =
    canvas.pages.find((page) => page.startFrameId && ready.has(page.startFrameId))?.startFrameId ?? screens[0]!.id
  const presentation: HandoffFiles = new Map([
    ['index.html', browserIndex(canvas.name, revision, screens, first, !!base, shaderRuntime, editable?.file)],
  ])
  if (base) {
    const diff = compareReleases(base, manifest)
    presentation.set('changes.json', json(diff))
    presentation.set(
      'changes.html',
      comparisonPage(
        '交付差异',
        `${diff.from.slice(0, 12)} → ${diff.to.slice(0, 12)} · ${diff.changes.length} 个对象、${diff.affectedFrames.length} 个画板`,
        [
          ...diff.changes.map((change) => ({
            heading: `${change.kind} · ${change.id} · ${change.status}`,
            text: json(change.fields),
          })),
          { heading: '受影响画板', text: json(diff.affectedFrames) },
          { heading: '文件变化', text: json(diff.files) },
        ],
      ),
    )
  }
  manifest.files = [...release.files, ...fileEntries(presentation, 'presentation')]
  writePackage(out, new Map([...payload, ...presentation]), manifest)
  return {
    text: `wrote ${out}\n${release.frames.length} ready frame(s), revision ${revision}\nOpen ${join(out, 'index.html')}`,
    data: { directory: out, revision, frames: releaseFrames.length, preview: join(out, 'index.html') },
  }
}

export async function handoff(context: Context): Promise<Outcome> {
  const [action, ref, next] = context.args
  if (action === 'export') return exportHandoff(context)
  if (action !== 'verify' && action !== 'diff' && action !== 'apply' && action !== 'rollback')
    throw usage('choose export, verify, diff, apply or rollback', '`doop handoff --help` lists the commands')
  const root = resolve(context.cwd, need(ref, 'a handoff package', '`doop handoff --help` lists the commands'))
  const bundle = verifyPackage(root)
  if (action === 'verify')
    return {
      text: `verified ${bundle.manifest.revision} (${bundle.files.size} files)`,
      data: { revision: bundle.manifest.revision, files: bundle.files.size },
    }
  if (action === 'diff') {
    const second = verifyPackage(resolve(context.cwd, need(next, 'the newer package', 'doop handoff diff <old> <new>')))
    const diff = compareReleases(bundle.manifest, second.manifest)
    const body = json(diff)
    if (context.flags.out) writeFileSync(resolve(context.cwd, context.flags.out), body, { flag: 'wx' })
    return { text: body.trimEnd(), data: diff }
  }
  const out = resolve(context.cwd, need(context.flags.out, 'a generated directory', INSTALL_USAGE))
  const base = context.flags.base ? verifyPackage(resolve(context.cwd, context.flags.base)) : undefined
  if (action === 'rollback' && !base) throw usage('rollback requires --base <installed-package>')
  const result = installHandoff(out, bundle, base)
  const data = { ...result, revision: bundle.manifest.revision, directory: out }
  if (result.conflicts.length)
    return {
      text: `handoff conflict in ${result.conflicts.join(', ')}\nBoth sides: ${result.evidence}`,
      data,
      exitCode: EXIT.conflict,
    }
  return {
    text: `${action === 'rollback' ? 'restored' : 'installed'} ${bundle.manifest.revision} in ${out}\n${result.changes.length} file(s) changed, ${result.kept.length} local edit(s) kept`,
    data,
  }
}
