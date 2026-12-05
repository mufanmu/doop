import { describe, expect, it } from 'vitest'
import type { ElementInfo } from '../src/lib/frameBridge'
import {
  layerSelectionGroups,
  resizeSelectedLayers,
  rotateSelectedLayers,
  snapLayerSelectionResize,
} from '../src/lib/selectionTransforms'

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

  it('snaps the original drag edges in screen pixels before Flex reflows', () => {
    const box = { x: 98, y: 283, width: 36, height: 34 }
    const parent = { x: 70, y: 251, width: 220, height: 98 }
    const delta = { dx: 40, dy: 24 }
    const atHalf = snapLayerSelectionResize(box, 'se', delta, [parent], 0.5, [])
    expect(atHalf.delta).toEqual({ dx: 46, dy: 32 })
    expect(atHalf.guides.map((g) => [g.axis, g.at])).toEqual([
      ['v', 180],
      ['h', 349],
    ])
    expect(snapLayerSelectionResize(box, 'se', delta, [parent], 1, []).delta).toEqual(delta)
    expect(snapLayerSelectionResize(box, 'se', { dx: 37.5, dy: 23.5 }, [parent], 0.5, []).guides).toEqual([])
  })

  it('uses the closest live sibling and can snap west and north independently', () => {
    const box = { x: 98, y: 283, width: 36, height: 34 }
    const parent = { x: 70, y: 251, width: 220, height: 98 }
    const sibling = { x: 152, y: 283, width: 44, height: 34 }
    const delta = { dx: 40, dy: 24 }
    expect(snapLayerSelectionResize(box, 'se', delta, [parent, sibling], 0.5, []).delta).toEqual({ dx: 40, dy: 32 })
    expect(snapLayerSelectionResize(box, 'se', delta, [parent, { ...sibling, x: 192 }], 0.5, []).delta).toEqual({
      dx: 46,
      dy: 32,
    })
    expect(snapLayerSelectionResize(box, 'nw', { dx: -24, dy: -28 }, [parent], 0.5, []).delta).toEqual({
      dx: -28,
      dy: -32,
    })
  })

  it('centres a sibling group and gives separate parents their own centre', () => {
    const common = layerSelectionGroups([layer('#a', '#parent', 0, 56), layer('#b', '#parent', 107, 56)])
    const [a, b] = resizeSelectedLayers(common, common[0]!.bounds, 'se', { dx: 20, dy: 12 }, false, false, true)
    expect(a).toMatchObject({ styles: { width: '70px', height: '64px' }, geometry: { x: -20, y: 8 } })
    expect(b).toMatchObject({ styles: { width: '70px', height: '64px' }, geometry: { x: 113, y: 8 } })

    const split = layerSelectionGroups([layer('#a', '#left', 10, 52), layer('#b', '#right', 150, 56)])
    const [left, right] = resizeSelectedLayers(split, split[1]!.bounds, 'se', { dx: 18, dy: 12 }, false, false, true)
    expect(left).toMatchObject({ styles: { width: '86px', height: '64px' }, geometry: { x: -7, y: 8 } })
    expect(right).toMatchObject({ styles: { width: '92px', height: '64px' }, geometry: { x: 132, y: 8 } })
  })

  it('snaps the dragged Option edge while moving its opposite edge symmetrically', () => {
    const selected = { x: 98, y: 283, width: 36, height: 34 }
    const parent = { x: 70, y: 251, width: 220, height: 98 }
    const { delta, guides } = snapLayerSelectionResize(selected, 'se', { dx: 40, dy: 24 }, [parent], 0.5, [], true)
    expect(delta).toEqual({ dx: 46, dy: 32 })
    expect(guides.map((g) => [g.axis, g.at])).toEqual([
      ['v', 180],
      ['h', 349],
    ])
    expect(guides[0]?.points).toEqual([251, 349, 341])
    expect(guides[1]?.points).toEqual([70, 290, 174, 180])
  })
})
