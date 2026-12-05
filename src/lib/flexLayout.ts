import type { ElementInfo, StylePatch } from './frameBridge'

type FlexInfo = Pick<ElementInfo, 'flexDirection' | 'flexWrap' | 'writingMode' | 'direction'>
type AlignedFlex = FlexInfo & Pick<ElementInfo, 'justifyContent' | 'alignItems'>
const alignmentValues = ['flex-start', 'center', 'flex-end']

/** Map the physical alignment picker to CSS's main/cross axes. Reverse,
 * RTL and vertical writing change which physical edge is flex-start. */
export function flexAxes(info: FlexInfo) {
  const vertical = /^(vertical|sideways)-/.test(info.writingMode)
  const inlineForward = (info.direction !== 'rtl') !== (info.writingMode === 'sideways-lr')
  const blockForward = !vertical || info.writingMode.endsWith('-lr')
  const column = info.flexDirection.startsWith('column')
  return {
    main: (column !== vertical ? 'y' : 'x') as 'x' | 'y',
    mainForward: (column ? blockForward : inlineForward) !== info.flexDirection.endsWith('-reverse'),
    crossForward: (column ? inlineForward : blockForward) !== (info.flexWrap === 'wrap-reverse'),
    // CSS gap follows logical rows/columns even in vertical writing.
    gap: column ? 'row-gap' : 'column-gap',
    crossGap: column ? 'column-gap' : 'row-gap',
  } as const
}

export function flexAlignmentAt(info: FlexInfo, x: number, y: number) {
  const axes = flexAxes(info)
  const main = axes.main === 'x' ? x : y
  const cross = axes.main === 'x' ? y : x
  return {
    justify: alignmentValues[axes.mainForward ? main : 2 - main]!,
    align: alignmentValues[axes.crossForward ? cross : 2 - cross]!,
  }
}

export function flexAlignmentValues(info: AlignedFlex) {
  const edge = (value: string, reversed: boolean) => {
    if (value === 'start') return reversed ? 'flex-end' : 'flex-start'
    if (value === 'end') return reversed ? 'flex-start' : 'flex-end'
    return value
  }
  return {
    justify:
      info.justifyContent === 'normal'
        ? 'flex-start'
        : edge(info.justifyContent, info.flexDirection.endsWith('-reverse')),
    align: info.alignItems === 'normal' ? 'stretch' : edge(info.alignItems, info.flexWrap === 'wrap-reverse'),
  }
}

/** A change between row and column keeps a fixed alignment on the same
 * physical edges. Distributed, baseline and stretched layouts keep their
 * original CSS properties because they do not have an equivalent swapped axis. */
export function reorientFlexAlignment(el: AlignedFlex & Pick<ElementInfo, 'inline'>, direction: string): StylePatch {
  if (el.flexWrap !== 'nowrap' || el.flexDirection === direction || direction.endsWith('-reverse')) return {}
  const authored = flexAlignmentValues({
    ...el,
    justifyContent: el.inline['justify-content'] || el.justifyContent,
    alignItems: el.inline['align-items'] || el.alignItems,
  })
  const main = alignmentValues.indexOf(authored.justify)
  const cross = alignmentValues.indexOf(authored.align)
  if (main < 0 || cross < 0) return {}

  const axes = flexAxes(el)
  const mainEdge = axes.mainForward ? main : 2 - main
  const crossEdge = axes.crossForward ? cross : 2 - cross
  const [x, y] = axes.main === 'x' ? [mainEdge, crossEdge] : [crossEdge, mainEdge]
  const target = flexAlignmentAt({ ...el, flexDirection: direction }, x, y)
  return {
    ...(target.justify !== authored.justify && { 'justify-content': target.justify }),
    ...(target.align !== authored.align && { 'align-items': target.align }),
  }
}

/** The physical dimension controlled by a flex item's grow/shrink/basis. */
export function flexSizeAxis(
  info: Pick<ElementInfo, 'position' | 'parent' | 'layoutParent'>,
): 'width' | 'height' | null {
  const parent = info.layoutParent ?? info.parent
  if (info.position === 'absolute' || info.position === 'fixed' || !parent?.display.includes('flex')) return null
  const verticalWriting = /^(vertical|sideways)-/.test(parent.writingMode)
  return parent.flexDirection.startsWith('column') !== verticalWriting ? 'height' : 'width'
}
