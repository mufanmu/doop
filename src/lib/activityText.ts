import { translateIn, type Locale, type MessageKey } from './i18n'

/** Older records store the server's activity sentence. Localize the parts
 *  Doop authored while keeping names and the content of comments intact. */
const history: [RegExp, MessageKey][] = [
  [/^created frame “(?<frame>.*)”$/s, 'panels.activityFrameCreated'],
  [/^(?:updated|tweaked) the design of “(?<frame>.*)”$/s, 'panels.activityFrameUpdated'],
  [/^deleted frame “(?<frame>.*)”$/s, 'panels.activityFrameDeleted'],
  [/^renamed “(?<before>.*)” to “(?<after>.*)”$/s, 'panels.activityFrameRenamed'],
  [/^renamed the canvas to “(?<name>.*)”$/s, 'panels.activityCanvasRenamed'],
  [/^commented on the canvas: “(?<comment>.*)”$/s, 'panels.activityCanvasComment'],
  [/^commented on an element in “(?<frame>.*)”: “(?<comment>.*)”$/s, 'panels.activityElementComment'],
  [/^replied to a comment on the canvas: “(?<comment>.*)”$/s, 'panels.activityCanvasReply'],
  [/^replied to a comment in “(?<frame>.*)”: “(?<comment>.*)”$/s, 'panels.activityElementReply'],
  [/^restored “(?<frame>.*)” to an earlier version by (?<author>.*)$/s, 'panels.activityFrameRestored'],
  [/^pinned “(?<frame>.*)” to Memory as a style reference$/s, 'panels.activityReferencePinned'],
  [/^unpinned the reference “(?<frame>.*)” from Memory$/s, 'panels.activityReferenceRemoved'],
]

export function activityText(locale: Locale, message: string): string {
  if (locale === 'en') return message
  for (const [pattern, key] of history) {
    const groups = pattern.exec(message)?.groups
    if (groups) return translateIn(locale, key, groups)
  }
  return message
}
