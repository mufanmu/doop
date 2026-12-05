import type { Frame } from '../../shared/types'
import { api } from './api'
import { fixedOnResize } from './artboardFit'
import { GEOMETRY_KEYS, artboardGeometry, sameArtboardGeometry, type ArtboardGeometry } from './artboardGroup'
import { historyEpoch, recordUpdates, trackSave } from './history'
import { t } from './i18n'
import { useStore } from './store'

/** A gesture is one undo record. Keep a refused member's prior state and
 *  restore successful members with version checks before recording any changes
 *  which could not be rolled back. */
export function saveArtboardGroup(frames: Frame[], preview: Map<string, ArtboardGeometry>): Promise<void> {
  const epoch = historyEpoch()
  const changes = frames.flatMap((frame) => {
    const next = preview.get(frame.id)
    if (!next) return []
    const original = artboardGeometry(frame)
    const keys = GEOMETRY_KEYS.filter((key) => original[key] !== next[key])
    if (!keys.length) return []
    const html = fixedOnResize(frame.html, frame, next)
    const before: Partial<ArtboardGeometry> = {}
    const after: Partial<ArtboardGeometry> = {}
    for (const key of keys) {
      before[key] = original[key]
      after[key] = next[key]
    }
    return [
      {
        frame,
        next,
        before: html === frame.html ? before : { ...before, html: frame.html },
        after: html === frame.html ? after : { ...after, html },
      },
    ]
  })
  const work = (async () => {
    const writes = await Promise.allSettled(
      changes.map(({ frame, after }) => api.updateFrame(frame.id, after, frame.updatedAt)),
    )
    const failed = writes.some((write) => write.status === 'rejected')
    const remaining = await Promise.all(
      writes.map(async (write, i) => {
        const { frame, next, before, after } = changes[i]!
        if (write.status === 'rejected') {
          const store = useStore.getState()
          const live = store.canvas?.frames.find((f) => f.id === frame.id)
          if (live?.updatedAt === frame.updatedAt && sameArtboardGeometry(artboardGeometry(live), next)) {
            store.patchFrameLocal(frame.id, before)
          }
          return []
        }
        let saved = write.value
        if (failed) {
          try {
            saved = await api.updateFrame(frame.id, before, saved.updatedAt)
            reflect(saved)
            return []
          } catch {
            // A later save can win. Never undo that later version as a rollback.
          }
        }
        reflect(saved)
        return [{ frameId: frame.id, before, after }]
      }),
    )
    if (historyEpoch() === epoch) {
      recordUpdates(remaining.flat())
      if (failed) useStore.getState().pushNotice(t('inspector.saveFailed'))
    }
  })()
  trackSave(work)
  return work

  function reflect(saved: Frame) {
    const store = useStore.getState()
    const live = store.canvas?.frames.find((frame) => frame.id === saved.id)
    if (live && live.updatedAt <= saved.updatedAt) store.upsertFrame(saved)
  }
}
