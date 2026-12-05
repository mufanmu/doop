import { describe, expect, it } from 'vitest'
import type { ElementInfo } from '../src/lib/frameBridge'
import { layerSelectionGroups, resizeSelectedLayers, rotateSelectedLayers } from '../src/lib/selectionTransforms'

function layer(selector: string, parent: string, x: number, width: number, flow = false) {
  const info = {
    parent: { selector: parent, display: flow ? 'flex' : 'block', flexDirection: 'row', writingMode: 'horizontal-tb' },
    position: flow ? 'static' : 'absolute',
    rect: { x, y: 20, width, height: 40 },
    geometry: { rotation: 0, enabled: true },
    scale: { x: 1, y: 1 },
    width,
    height: 40,
    inline: {},
  } as ElementInfo
  return { selector, info }
}

describe('layer selection transforms', () => {
  it('anchors absolute siblings together and uses the greater fractional change on Shift', () => {
    const groups = layerSelectionGroups([layer('#a', '#parent', 0, 56), layer('#b', '#parent', 107, 56)])
    const [a, b] = resizeSelectedLayers(groups, groups[0]!.bounds, 'se', { dx: 34, dy: 19 }, true, true)
    expect(Number.parseFloat(a!.styles!.width!)).toBeCloseTo(82.45, 1)
    expect(a!.styles!.height).toBe('59px')
    expect(a!.geometry).toEqual({ kind: 'move', x: 0, y: 20 })
    expect(b!.geometry).toMatchObject({ kind: 'move', x: expect.closeTo(157.55, 0), y: 20 })
  })

  it('uses the grabbed box as the scale reference across parents', () => {
    const groups = layerSelectionGroups([layer('#a', '#left', 10, 52), layer('#b', '#right', 150, 56)])
    const [a, b] = resizeSelectedLayers(groups, groups[1]!.bounds, 'e', { dx: 34, dy: 0 }, false, false)
    expect(Number.parseFloat(a!.styles!.width!)).toBeCloseTo(83.57, 1)
    expect(b!.styles!.width).toBe('90px')
    expect(a!.geometry).toEqual({ kind: 'move', x: 10, y: 20 })
    expect(b!.geometry).toEqual({ kind: 'move', x: 150, y: 20 })
  })

  it('leaves sibling placement to Flex during resize and turns each layer about its own centre', () => {
    const layers = [layer('#a', '#flex', 0, 36, true), layer('#b', '#flex', 54, 44, true)]
    const groups = layerSelectionGroups(layers)
    const [a, b] = resizeSelectedLayers(groups, groups[0]!.bounds, 'se', { dx: 34, dy: 19 }, false, false)
    expect(Number.parseFloat(a!.styles!.width!)).toBeCloseTo(48.49, 1)
    expect(a!.styles).toMatchObject({ height: '59px', 'flex-shrink': '0' })
    expect(a!.geometry).toBeUndefined()
    expect(b!.geometry).toBeUndefined()
    expect(rotateSelectedLayers(layers, null, 30)).toEqual([
      [
        { selector: '#a', geometry: { kind: 'rotate', value: 30 } },
        { selector: '#b', geometry: { kind: 'rotate', value: 30 } },
      ],
    ])
  })
})
