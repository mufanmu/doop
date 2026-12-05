import { useRef, useState } from 'react'
import { PROJECT_BACKUP_EXTENSION, PROJECT_BACKUP_LIMIT, type ProjectBackupManifest } from '../../shared/projectBackup'
import { errorMessage } from '../lib/api'
import { useLocale, useT } from '../lib/i18n'
import { downloadProjectBackup, previewProjectBackup, restoreProjectBackup } from '../lib/projectBackup'
import { Button } from './ui/button'
import { CheckboxCard } from './ui/checkbox'
import { Input } from './ui/input'
import { Modal, ModalActions, ModalTitle } from './ui/modal'

const messages = {
  en: {
    download: 'Download project backup',
    restore: 'Restore project backup',
    saveDescription:
      'Keep an editable copy of this canvas, including its pages, history, and original uploads. The .doop-backup file is for restoring into Doop. Use the developer handoff tools to share code.',
    copyFonts: 'I’m allowed to copy the font files this project uses',
    fontsDescription:
      'Installed fonts and their fallbacks stay in the design as names. Uploaded fonts require permission to copy their files.',
    restoreDescription:
      'Choose a .doop-backup file. Doop checks it and restores the canvas with its original IDs. If the project already exists, use a fresh Doop folder.',
    file: 'Project backup file',
    chooseFile: 'Choose a valid .doop-backup file made by a compatible version of Doop.',
    tooLarge: 'This backup exceeds 128 MB.',
    summary: (p: ProjectBackupManifest['project']) =>
      `${p.pages} ${p.pages === 1 ? 'page' : 'pages'} · ${p.frames} ${p.frames === 1 ? 'artboard' : 'artboards'} · ${p.components} ${p.components === 1 ? 'component' : 'components'}`,
    fontSummary: (count: number) =>
      `Embedded fonts (${count}). System fonts use this device’s installed fonts and the design’s fallbacks.`,
    linked: (count: number) => `Linked resources (${count}) may need the source files or a connection.`,
    downloading: 'Preparing backup…',
    restoring: 'Checking and restoring…',
    saved: 'Backup ready. Keep the downloaded file for recovery.',
    failed: 'Doop could not finish the backup operation.',
  },
  'pt-BR': {
    download: 'Baixar backup do projeto',
    restore: 'Restaurar backup do projeto',
    saveDescription:
      'Guarde uma cópia editável deste canvas, com páginas, histórico e arquivos originais. Use o arquivo .doop-backup para restaurar no Doop. Para compartilhar código, use as ferramentas de entrega para desenvolvimento.',
    copyFonts: 'Tenho permissão para copiar as fontes que este projeto usa',
    fontsDescription:
      'Fontes instaladas e alternativas ficam no design por nome. A cópia de arquivos de fontes enviadas exige permissão.',
    restoreDescription:
      'Selecione um arquivo .doop-backup. O Doop verifica e restaura o canvas com os IDs originais. Se o projeto já existir, use uma nova pasta do Doop.',
    file: 'Arquivo de backup do projeto',
    chooseFile: 'Selecione um arquivo .doop-backup criado por uma versão compatível do Doop.',
    tooLarge: 'Este backup ultrapassa 128 MB.',
    summary: (p: ProjectBackupManifest['project']) =>
      `Páginas ${p.pages} · Pranchetas ${p.frames} · Componentes ${p.components}`,
    fontSummary: (count: number) =>
      `Fontes incorporadas (${count}). As fontes do sistema usam as fontes instaladas e as alternativas do design.`,
    linked: (count: number) => `Recursos vinculados (${count}) podem precisar dos arquivos de origem ou de conexão.`,
    downloading: 'Preparando o backup…',
    restoring: 'Verificando e restaurando…',
    saved: 'Backup pronto. Guarde o arquivo baixado para recuperar o projeto.',
    failed: 'O Doop não conseguiu concluir a operação de backup.',
  },
  'zh-CN': {
    download: '下载项目备份',
    restore: '恢复项目备份',
    saveDescription:
      '保存这份画布的可编辑副本，包含页面、历史和原始上传资源。.doop-backup 用于在 Doop 恢复项目。交付代码时请使用开发交接入口。',
    copyFonts: '我有权将此项目使用的字体文件复制到另一台设备',
    fontsDescription: '系统字体及其回退设置按名称保存。复制项目中的上传字体文件需要许可。',
    restoreDescription:
      '选择 .doop-backup 文件。Doop 会校验文件并保留原项目 ID。若项目已存在，请在全新的 Doop 数据目录恢复。',
    file: '项目备份文件',
    chooseFile: '请选择兼容版本的 Doop 生成的有效 .doop-backup 文件。',
    tooLarge: '备份超过 128 MB。',
    summary: (p: ProjectBackupManifest['project']) => `${p.pages} 个页面 · ${p.frames} 张画板 · ${p.components} 个组件`,
    fontSummary: (count: number) => `包含 ${count} 份内嵌字体。系统字体使用本机字库及设计中指定的回退字体。`,
    linked: (count: number) => `${count} 项链接资源可能需要原文件或网络连接。`,
    downloading: '正在准备备份…',
    restoring: '正在校验并恢复…',
    saved: '备份已准备好。请保留下载的文件，以便恢复项目。',
    failed: 'Doop 未能完成备份操作。',
  },
}

export function useProjectBackupLabels() {
  const { locale }: { locale: string } = useLocale()
  return locale === 'zh-CN' ? messages['zh-CN'] : locale === 'pt-BR' ? messages['pt-BR'] : messages.en
}

export type ProjectBackupSelection = { mode: 'download'; canvas: { id: string; name: string } } | { mode: 'restore' }

export function ProjectBackupDialog({
  selection,
  onClose,
  onRestored,
}: {
  selection: ProjectBackupSelection
  onClose: () => void
  onRestored: (canvas: { id: string; name: string }) => void
}) {
  const labels = useProjectBackupLabels()
  const t = useT()
  const [includeFonts, setIncludeFonts] = useState(false)
  const [chosen, setChosen] = useState<{ file: File; manifest: ProjectBackupManifest } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [savedLinks, setSavedLinks] = useState<number | null>(null)
  const fileSelection = useRef(0)

  async function choose(file: File | undefined) {
    const request = ++fileSelection.current
    setChosen(null)
    setError('')
    if (!file) return
    if (file.size > PROJECT_BACKUP_LIMIT) {
      setError(labels.tooLarge)
      return
    }
    const manifest = await previewProjectBackup(file).catch(() => null)
    if (request !== fileSelection.current) return
    if (manifest) setChosen({ file, manifest })
    else setError(labels.chooseFile)
  }

  async function apply() {
    setError('')
    setBusy(true)
    try {
      if (selection.mode === 'download') setSavedLinks(await downloadProjectBackup(selection.canvas, includeFonts))
      else if (chosen) onRestored(await restoreProjectBackup(chosen.file))
    } catch (failure) {
      setError(errorMessage(failure, labels.failed))
    } finally {
      setBusy(false)
    }
  }

  const downloading = selection.mode === 'download'
  const heading = downloading ? labels.download : labels.restore
  return (
    <Modal
      onClose={() => {
        if (!busy) onClose()
      }}
      size="sm"
    >
      <ModalTitle>{heading}</ModalTitle>
      <p className="mt-2 text-copy text-ink-soft">{downloading ? labels.saveDescription : labels.restoreDescription}</p>
      {selection.mode === 'download' && (
        <>
          <p className="mt-3 truncate text-copy font-medium">{selection.canvas.name}</p>
          <CheckboxCard
            title={labels.copyFonts}
            description={labels.fontsDescription}
            checked={includeFonts}
            disabled={busy}
            onChange={setIncludeFonts}
          />
        </>
      )}
      {selection.mode === 'restore' && (
        <>
          <Input
            className="mt-4"
            type="file"
            aria-label={labels.file}
            accept={PROJECT_BACKUP_EXTENSION}
            disabled={busy}
            onChange={(event) => {
              void choose(event.currentTarget.files?.[0])
            }}
          />
          {chosen && (
            <div className="mt-4 grid gap-1 text-copy text-ink-soft">
              <p className="break-words font-medium text-ink">{chosen.manifest.project.name}</p>
              <p>{labels.summary(chosen.manifest.project)}</p>
              <p>{labels.fontSummary(chosen.manifest.fonts.uploaded.length)}</p>
              {chosen.manifest.linked.length > 0 && (
                <details className="mt-2">
                  <summary>{labels.linked(chosen.manifest.linked.length)}</summary>
                  <ul className="mt-2 max-h-32 list-inside list-disc overflow-auto break-all">
                    {chosen.manifest.linked.map((link) => (
                      <li key={link}>{link}</li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          )}
        </>
      )}
      {error && (
        <p className="mt-3 text-copy text-danger" role="alert">
          {error}
        </p>
      )}
      {savedLinks !== null && (
        <p className="mt-3 text-copy text-ink" role="status">
          {labels.saved} {savedLinks > 0 ? labels.linked(savedLinks) : ''}
        </p>
      )}
      <ModalActions>
        <Button variant="default" onClick={onClose} disabled={busy}>
          {t('common.close')}
        </Button>
        <Button variant="primary" onClick={() => void apply()} disabled={busy || (!downloading && !chosen)}>
          {busy ? (downloading ? labels.downloading : labels.restoring) : heading}
        </Button>
      </ModalActions>
    </Modal>
  )
}
