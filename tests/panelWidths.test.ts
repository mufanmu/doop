import { describe, expect, it } from 'vitest'
import { LAYERS_MIN, fitLayersWidth } from '../src/lib/panelWidths'

describe('fitLayersWidth', () => {
  it('keeps the layers column out of the fixed chrome and docked stage', () => {
    expect(fitLayersWidth(350, 1000, 700)).toEqual({ width: 300, max: 300 })
    expect(fitLayersWidth(350, 910, 750)).toEqual({ width: LAYERS_MIN, max: LAYERS_MIN })
  })

  it('honors saved widths and limits the column to its share of the window', () => {
    expect(fitLayersWidth(260, 1000, 408)).toEqual({ width: 260, max: 350 })
    expect(fitLayersWidth(500, 1600, 408)).toEqual({ width: 480, max: 480 })
  })
})
