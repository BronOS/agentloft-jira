// An issue as the page shows it, as an agent gets it, and as a program that sorts does. All three come from the same trees (adf.js), so
// they say the same.

import { textOf, treeOf } from './adf.js'
import { clean, cut } from './clean.js'
import { eventsOf, personOf, timeOf } from './model.js'

/** One message to the page is 1 MiB at most. */
const MAX_BODY = 900_000
const MAX_FILES = 200
const MAX_LABELS = 50
/** agentloft gives an agent 40 KiB of an item, and what is over is cut at the end, where the newest is. */
const ITEM_BYTES = 38 * 1024
/** Of the feed's `content`. */
const PART = 10_000
const PARTS = 50_000

const bytes = (text) => new TextEncoder().encode(text).length
const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)
const listOf = (v) => (Array.isArray(v) ? v.filter(isObject) : [])
const isoOf = (at) => (at ? new Date(at).toISOString() : null)
/** Jira's three kinds of status have a colour each. */
const COLOURS = { new: 'neutral', indeterminate: 'blue', done: 'green' }

function filesOf(issue) {
  return listOf(issue.fields.attachment)
    .filter((a) => /^\d{1,19}$/.test(a.id))
    .map((a) => ({
      id: String(a.id),
      name: clean(a.filename, 200) || 'Unnamed file',
      size: Number.isFinite(a.size) && a.size >= 0 ? a.size : null,
      picture: /^image\/(png|jpe?g|gif|webp)$/i.test(a.mimeType),
      at: timeOf(a.created),
    }))
}

/** A text's tree, no longer than one message to the page may be. */
function bodyOf(doc, o) {
  const { tree, cut: isCut } = treeOf(doc, o)
  if (bytes(JSON.stringify(tree)) <= MAX_BODY) return { tree, cut: isCut }
  return { tree: [{ t: 'p', c: [cut(textOf(tree), 200_000)] }], cut: true }
}

/**
 * The document of an issue.
 * @param {{ issue: any, comments: any[], left: number }} whole
 * @param {{ me: string | null, base?: string, seen?: number, last?: number }} o `seen`: what somebody else did after it is new;
 *   `last`: when the person last read it, 0 when that is not known
 */
export function documentOf({ issue, comments, left }, { me, base, seen = Infinity, last = 0 }) {
  const f = isObject(issue.fields) ? issue.fields : {}
  const files = filesOf(issue)
  const inText = new Set()
  /**
   * A text names a picture by its file name alone, and Jira documents nothing that ties its media id to an attachment. So it is shown only
   * when one file alone had that name as the text was last written. The minute more: the file of a pasted picture may come after the text. (A file
   * that was deleted and followed by another of its name within that minute is taken for it.)
   */
  const pictureAt = (at) => (name) => {
    const same = files.filter((x) => x.name === name && x.at <= at + 60_000)
    if (same.length !== 1 || !same[0].picture) return null
    inText.add(same[0].id)
    return { p: same[0].id }
  }
  const body = (doc, at) => bodyOf(doc, { me: me ?? undefined, base, picture: pictureAt(at) })
  const news = (e) => !e.mine && e.at > seen
  const events = eventsOf(issue, comments, me ?? '')
  const fresh = events.filter(news)
  const isNew = new Set(fresh.map((e) => e.id))
  const said = comments.map((c, i) => {
    const at = timeOf(c.created)
    const by = personOf(c.author)
    const only = clean(c.visibility?.value, 80)
    return {
      id: typeof c.id === 'string' && /^\d{1,19}$/.test(c.id) ? c.id : `x${i}`,
      who: by.name,
      mine: Boolean(me) && by.id === me,
      time: isoOf(at),
      edited: timeOf(c.updated) > at + 60_000,
      tag: c.jsdPublic === false ? 'Internal note' : only ? `Only for ${only}` : '',
      isNew: isNew.has(`c${c.id}`),
      ...body(c.body, timeOf(c.updated) || at),
    }
  })
  const colour = Object.hasOwn(COLOURS, f.status?.statusCategory?.key) ? COLOURS[f.status.statusCategory.key] : 'neutral'
  const description = body(f.description, timeOf(f.updated) || Infinity)
  const who = (user) => (isObject(user) ? { name: personOf(user).name, me: Boolean(me) && user.accountId === me } : null)
  return {
    id: String(issue.id),
    key: clean(issue.key, 60),
    title: clean(f.summary, 300) || 'No summary',
    project: clean(f.project?.name, 120),
    type: clean(f.issuetype?.name, 40),
    status: clean(f.status?.name, 40),
    colour,
    priority: clean(f.priority?.name, 40),
    assignee: who(f.assignee),
    reporter: who(f.reporter),
    created: isoOf(timeOf(f.created)),
    updated: isoOf(timeOf(f.updated)),
    /** A day of the calendar, in no zone: `2027-01-09`. */
    due: typeof f.duedate === 'string' && /^\d{4}-\d\d-\d\d$/.test(f.duedate) && timeOf(f.duedate) ? f.duedate : null,
    labels: (Array.isArray(f.labels) ? f.labels : []).slice(0, MAX_LABELS).map((l) => clean(l, 80)).filter(Boolean),
    description,
    comments: said,
    left,
    /** All that happened in it, by the ids the list's `rev` has. */
    shows: new Set(events.map((e) => e.id)),
    /** What else somebody did since: { by, act, text, time, status? }. Jira names a status in a change without its colour: only that of now is known. */
    changes: fresh
      .filter((e) => !e.comment)
      .slice(-10)
      .map((e) => ({ by: e.by, act: e.text, text: `${e.by} ${e.text}`, time: isoOf(e.at), ...(e.status ? { status: { ...e.status, colour: e.status.to === clean(f.status?.name, 40) ? colour : 'neutral' } } : {}) })),
    /** Since when all of that is new: only when it is known, and nothing new is older. */
    since: last && last >= seen && fresh.length && fresh.every((e) => e.at > last) ? isoOf(last) : null,
    files: files.slice(0, MAX_FILES).map(({ id, name, size, picture }) => ({ id, name, size, picture, inText: inText.has(id) })),
    more: Math.max(0, files.length - MAX_FILES),
  }
}

export function sizeText(size) {
  if (size === null) return ''
  if (size < 1024) return `${size} B`
  return size < 1024 * 1024 ? `${Math.round(size / 1024)} KB` : `${(size / 1024 / 1024).toFixed(1)} MB`
}

const LINE = '-----'
/** A line of a writer's that looks like one of ours is set apart. */
const LIKE_OURS = /^(?=[-\u2010-\u2015\u2212\u2500\u2501]{5}|\((?:the rest|it is too long|left out))/gim
export const plainTime = (time) => `${time.slice(0, 16).replace('T', ' ')} UTC`
const stamp = (time) => (time ? `, ${plainTime(time)}` : '')

/** What an agent gets with the person's notes: all that the page shows, the oldest comments left out first when it is too long. */
export function itemText(doc, base) {
  const text = ({ tree, cut: isCut }, none) => [textOf(tree).replace(LIKE_OURS, '> ') || none, ...(isCut ? ['', '(It is too long to be shown in full. The rest is in Jira.)'] : []), ''].join('\n')
  const person = (p) => (p ? `${p.name}${p.me ? ' (the person)' : ''}` : 'nobody')
  const total = doc.comments.length + doc.left
  const named = doc.files.slice(0, 40).map((f) => `${f.name}${f.size === null ? '' : ` (${sizeText(f.size)})`}`)
  const others = doc.files.length + doc.more - named.length
  const head = [
    `Issue ${doc.key}${doc.type ? `, ${doc.type}` : ''}${doc.project ? `, in ${doc.project}` : ''}`,
    ...(base ? [`Address: ${base}/browse/${doc.key}`] : []),
    ...(doc.status ? [`Status: ${doc.status}`] : []),
    ...(doc.priority ? [`Priority: ${doc.priority}`] : []),
    `Assigned to: ${person(doc.assignee)}`,
    `Reported by: ${person(doc.reporter)}`,
    ...(doc.due ? [`Due: ${doc.due}`] : []),
    ...(doc.created ? [`Created: ${plainTime(doc.created)}`] : []),
    ...(doc.updated ? [`Changed: ${plainTime(doc.updated)}`] : []),
    ...(doc.labels.length ? [`Labels: ${doc.labels.join(', ')}`] : []),
    ...(named.length ? [`Attached, not opened: ${named.join(', ')}${others > 0 ? ` and ${others} more` : ''}`] : []),
    ...doc.changes.map((c) => `New: ${c.text}${stamp(c.time)}`),
    '',
    `${LINE} Description ${LINE}`,
    text(doc.description, '(It has no description.)'),
  ].join('\n')
  const texts = doc.comments.map((c, i) => `${LINE} Comment ${i + 1 + doc.left} of ${total}: ${c.mine ? 'the person, ' : ''}${c.who}${stamp(c.time)}${c.tag ? `, ${c.tag.toLowerCase()}` : ''}${c.isNew ? ', new' : ''} ${LINE}\n${text(c, '(It has no text.)')}`)
  let gone = doc.left
  const size = () => bytes(head) + texts.reduce((n, t) => n + bytes(t) + 1, 200)
  while (texts.length > 1 && size() > ITEM_BYTES) {
    texts.shift()
    gone++
  }
  const left = gone ? [`(Left out here: the oldest ${gone === 1 ? 'comment' : `${gone} comments`}. They are in Jira.)`, ''] : []
  const out = [head, ...left, ...texts].join('\n').trim()
  if (bytes(out) <= ITEM_BYTES) return out
  // A cut character at the end becomes none.
  return `${new TextDecoder().decode(new TextEncoder().encode(out).subarray(0, ITEM_BYTES)).replace(/\ufffd$/, '')}\n\n(The rest is left out here: it is too long. It is in Jira.)`
}

/**
 * The same for a program that sorts: { parts, cut? }, the description first, then the comments. `news`: the newest that somebody else did, as
 * the list says it. When that is no comment ("… assigned it to you") it is a part too, at its time: else such a program never hears of it.
 */
export function partsOf(whole, { me, base, news }) {
  const doc = documentOf(whole, { me, base })
  let isCut = doc.left > 0
  const part = (time, body, whose = {}) => {
    const text = textOf(body.tree)
    isCut ||= body.cut || text.length > PART
    return { ...(time ? { time } : {}), ...whose, text: cut(text, PART) }
  }
  const all = [
    // Who wrote it Jira does not say: the reporter may be somebody it was written for, and others may have changed it since.
    part(doc.created, doc.description),
    ...doc.comments.map((c) => part(c.time, c, { from: c.who, mine: c.mine })),
  ].filter((p) => p.text)
  const [first, ...rest] = all
  const act = news && !news.id.startsWith('c') ? { time: isoOf(news.at), text: news.text } : null
  let room = PARTS - (first?.text.length ?? 0) - (act?.text.length ?? 0)
  const kept = []
  for (const p of rest.reverse()) {
    room -= p.text.length
    if (room < 0) {
      isCut = true
      break
    }
    kept.unshift(p)
  }
  const parts = first ? [first, ...kept] : []
  if (act) {
    const later = parts.findIndex((p, n) => n > 0 && Date.parse(p.time) > news.at)
    parts.splice(later < 0 ? parts.length : later, 0, act)
  }
  return { parts, ...(isCut ? { cut: true } : {}) }
}
