// Text of strangers as one clean line, and the limits of the feed (docs/plugins/inbox-feed.md in agentloft).

/** In UTF-16 units. */
export const MAX = { rev: 100, title: 300, preview: 400, name: 120, place: 120, label: 40, labels: 8, key: 64, text: 200 }

/** Without what draws nothing: control and format characters (direction marks, zero-width spaces), but for the joiners between letters or emoji. */
export const visible = (text) =>
  text
    .replace(/(?<![^\s\p{Cf}])[\u200c\u200d]|[\u200c\u200d](?![^\s\p{Cf}])/gu, '')
    .replace(/(?![\u200c\u200d])[\p{Cf}\u034f\u115f\u1160\u17b4\u17b5\u180b-\u180f]/gu, '')

/** One line of text at most `max` long; '' for what is no text. Never half a character. */
export function clean(value, max) {
  if (typeof value !== 'string') return ''
  const line = value
    // Before the work on each character: nothing here grows a text.
    .slice(0, max * 8)
    .toWellFormed()
    .replace(/[\s\p{Cc}\u2800\u3164\uffa0]+/gu, ' ')
  return cut(visible(line).replace(/ {2,}/g, ' ').trim(), max)
}

/** At most `max` long, with an ellipsis when something is gone. */
export function cut(text, max) {
  if (text.length <= max) return text
  const end = /[\ud800-\udbff]/.test(text[max - 2]) ? max - 2 : max - 1
  return `${text.slice(0, end).trimEnd()}…`
}
