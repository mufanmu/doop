// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Frame } from '../shared/types'
import { api, ApiError } from '../src/lib/api'
import { writeFrameHtmlEdit } from '../src/lib/frameHtmlEdit'

function html(first: string, second: string) {
  return (
    '<!doctype html><html><head></head><body>' +
    `<div id="first" data-doop-drawing="rectangle" style="background-color:${first}"></div>` +
    `<div id="second" data-doop-drawing="rectangle" style="background-color:${second}"></div>` +
    '</body></html>'
  )
}

const initial: Frame = {
  id: 'frame',
  canvasId: 'canvas',
  name: 'Concurrent rectangles',
  x: 0,
  y: 0,
  width: 320,
  height: 240,
  html: html('yellow', 'orange'),
  createdAt: 0,
  updatedAt: 1,
  updatedBy: 'User',
}

const browserEdit = html('blue', 'orange')
const agentEdit = { ...initial, html: html('yellow', 'green'), updatedAt: 2 }
const update = vi.spyOn(api, 'updateFrame')

function stale(frame: Frame) {
  return new ApiError(409, JSON.stringify({ frame }))
}

describe('versioned runtime HTML saves', () => {
  beforeEach(() => {
    update.mockReset()
  })

  it('retries a stale rectangle styling over the independent edit with the new version', async () => {
    const merged = { ...agentEdit, html: html('blue', 'green'), updatedAt: 3 }
    update.mockRejectedValueOnce(stale(agentEdit)).mockResolvedValueOnce(merged)

    await expect(writeFrameHtmlEdit(initial, initial.html, browserEdit)).resolves.toEqual({
      before: agentEdit,
      frame: merged,
      merged: true,
    })
    expect(update.mock.calls).toEqual([
      ['frame', { html: browserEdit }, 1],
      ['frame', { html: merged.html }, 2],
    ])
  })

  it('keeps the first confirmed edit when both sides change the same rectangle', async () => {
    const competing = { ...agentEdit, html: html('pink', 'orange') }
    update.mockRejectedValueOnce(stale(competing))

    await expect(writeFrameHtmlEdit(initial, initial.html, browserEdit)).resolves.toEqual({ conflict: competing })
    expect(update).toHaveBeenCalledTimes(1)
  })

  it('undoes only the original style when a second rectangle was saved meanwhile', async () => {
    const combined = { ...agentEdit, html: html('blue', 'green') }
    update.mockResolvedValueOnce({ ...agentEdit, updatedAt: 3 })

    const result = await writeFrameHtmlEdit(combined, browserEdit, initial.html)
    expect(result).toMatchObject({ frame: { html: agentEdit.html }, before: combined })
    expect(update).toHaveBeenCalledExactlyOnceWith('frame', { html: agentEdit.html }, 2)
  })

  it('refuses a structural local change over an independent save', async () => {
    const deleted = browserEdit.replace(/<div id="second".*?<\/div>/, '')
    update.mockRejectedValueOnce(stale(agentEdit))

    await expect(writeFrameHtmlEdit(initial, initial.html, deleted)).resolves.toEqual({ conflict: agentEdit })
    expect(update).toHaveBeenCalledTimes(1)
  })
})
