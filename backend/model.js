// From an issue of Jira's to an item of the feed: what happened, who did it, and whether the person has seen it.
//
// What counts as news is what somebody else did: a comment, a change of the status, the assignee or the priority, an issue made for the
// person, and a mention. What is kept of an issue is what its item shows and the times the read mark needs: no other text. The shapes:
// https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/#api-rest-api-3-issue-issueidorkey-get

import { mentions, textOf, treeOf } from './adf.js'
import { clean, MAX } from './clean.js'
import { isId } from './http.js'
import { isName } from './mails.js'

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)
const listOf = (v) => (Array.isArray(v) ? v.filter(isObject) : [])

/** Jira's `2026-12-28T10:15:00.000+0100` in ms, or 0. */
export function timeOf(value) {
  // Without a colon in the offset it is no time of JavaScript's by the standard.
  const at = typeof value === 'string' ? Date.parse(value.replace(/([+-]\d\d)(\d\d)$/, '$1:$2')) : NaN
  return at > 0 && at < 8.64e15 ? at : 0
}

export const personOf = (user) => ({ id: typeof user?.accountId === 'string' ? user.accountId : '', name: clean(user?.displayName, MAX.name) || 'Somebody' })
const nameOf = (field) => clean(field?.name, MAX.label)

/** What Jira writes for a mention where a change keeps the text of a description: wiki markup. */
const inWiki = (text, me) => typeof text === 'string' && text.includes(`[~accountid:${me}]`)

/** One change of somebody's as words, the one that matters most to the person first; null for one that is no news. */
function changeOf(items, me) {
  const of = (field) => items.find((i) => i.field === field || i.fieldId === field)
  const [status, assignee, priority, description] = ['status', 'assignee', 'priority', 'description'].map(of)
  if (assignee?.to === me) return { text: 'assigned it to you' }
  if (description && inWiki(description.toString, me) && !inWiki(description.fromString, me)) return { text: 'mentioned you in the description', mention: true }
  // `toString` is Jira's own name for the new value, and a function of every object that has none.
  const now = (i) => (typeof i.toString === 'string' ? clean(i.toString, MAX.label) : '')
  if (status && now(status)) return { text: `changed the status to ${now(status)}`, status: { from: clean(status.fromString, MAX.label), to: now(status) } }
  if (assignee) return { text: now(assignee) ? `assigned it to ${now(assignee)}` : 'took the assignee away' }
  if (priority && now(priority)) return { text: `changed the priority to ${now(priority)}` }
  return null
}

/**
 * Everything that happened in an issue, the oldest first: { id, at, by, mine, text, mention, comment?, status? }. `text` is what a person
 * did, to stand after their name; `status`: { from, to }, when it says that the status changed.
 * @param {any} issue as `issue` answers it @param {any[]} comments of it @param {string} me the person's account id
 */
export function eventsOf(issue, comments, me) {
  const f = isObject(issue?.fields) ? issue.fields : {}
  const out = []
  for (const c of comments) {
    const at = timeOf(c.created)
    if (!isId(c.id) || !at) continue
    const by = personOf(c.author)
    const mine = by.id === me
    out.push({ id: `c${c.id}`, at, by: by.name, mine, comment: c, mention: !mine && mentions(c.body, me) })
  }
  const changes = listOf(issue?.changelog?.histories)
  for (const h of changes) {
    const at = timeOf(h.created)
    if (!isId(h.id) || !at) continue
    const by = personOf(h.author)
    const mine = by.id === me
    const change = changeOf(listOf(h.items), me)
    // Whatever the person changed: they were there.
    if (change || mine) out.push({ id: `h${h.id}`, at, by: by.name, mine, text: change?.text ?? 'changed it', mention: !mine && Boolean(change?.mention), ...(change?.status ? { status: change.status } : {}) })
  }
  const made = timeOf(f.created)
  const maker = personOf(f.creator ?? f.reporter)
  if (made && maker.id !== me) {
    const assigned = f.assignee?.accountId === me && !changes.some((h) => listOf(h.items).some((i) => i.field === 'assignee'))
    const named = mentions(f.description, me) && !changes.some((h) => listOf(h.items).some((i) => i.field === 'description'))
    if (assigned || named) out.push({ id: `m${issue.id}`, at: made, by: maker.name, mine: false, text: assigned ? 'created it and assigned it to you' : 'mentioned you in the description', mention: named })
  }
  return out.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1))
}

/** What stands under the title in the list: "Marek Novak commented: …". */
function saidOf(e, me) {
  if (!e.comment) return clean(`${e.by} ${e.text}`, MAX.preview)
  const blocks = treeOf(e.comment.body, { me }).tree.slice(0, 20)
  // "mentioned you" says it already when it begins with their name.
  const [first] = blocks
  if (first?.c?.[0]?.a?.kind === 'me') blocks[0] = { ...first, c: first.c.slice(1) }
  const words = textOf(blocks, { bare: true }).replace(/^[\s,:]+/, '')
  return clean(`${e.by} ${e.mention ? 'mentioned you' : 'commented'}: ${words || 'a picture or a file'}`, MAX.preview)
}

/**
 * What is kept of an issue.
 * @param {any} issue @param {any[]} comments @param {{ me: string, from: number, mentioned: boolean }} o
 *   `from`: older news does not count; `mentioned`: it is not the person's, so only a mention is news
 * @returns {object | null} null for an issue that cannot be read
 */
export function keptOf(issue, comments, { me, from, mentioned }) {
  if (!isId(issue?.id) || !isObject(issue.fields)) return null
  const f = issue.fields
  const events = eventsOf(issue, comments, me)
  const news = events.findLast((e) => !e.mine && e.at >= from && (!mentioned || e.mention))
  const mention = events.findLast((e) => e.mention && e.at >= from)
  const key = clean(issue.key, 60)
  return {
    id: issue.id,
    key,
    title: clean(f.summary, MAX.title) || 'No summary',
    place: clean(f.project?.name, MAX.place),
    labels: [f.status, f.priority, f.issuetype].map(nameOf).filter(Boolean),
    assigned: f.assignee?.accountId === me,
    /** Of what was read, not of what the search says: that may know of more. */
    updated: timeOf(f.updated),
    mentioned,
    /** The newest of somebody else's, and the newest where the person is named. */
    news: news ? { id: news.id, at: news.at, text: saidOf(news, me) } : null,
    mention: mention?.at ?? 0,
    /** When the person was last there, as far as Jira knows: their own comment or change. */
    mine: events.findLast((e) => e.mine)?.at ?? 0,
  }
}

/** What an earlier version kept, without whose the issue is: it stays in the list, and the next look reads it again. */
export const broughtUp = (k) => (isObject(k) && k.assigned === undefined ? { ...k, assigned: false, updated: 0 } : k)

const isTime = (v) => Number.isSafeInteger(v) && v >= 0 && v < 8.64e15
/** Whether something read back from the storage is what `keptOf` made. */
export const isKept = (k) =>
  isObject(k) &&
  isId(k.id) &&
  typeof k.key === 'string' &&
  typeof k.title === 'string' &&
  k.title !== '' &&
  typeof k.place === 'string' &&
  Array.isArray(k.labels) &&
  k.labels.every((l) => typeof l === 'string') &&
  [k.updated, k.mention, k.mine].every(isTime) &&
  typeof k.mentioned === 'boolean' &&
  typeof k.assigned === 'boolean' &&
  (k.news === null || (isObject(k.news) && /^[chm]\d{1,19}$/.test(k.news.id) && isTime(k.news.at) && typeof k.news.text === 'string'))

/**
 * Up to when the person has seen an issue. `mark`: { at, unread? } of theirs, or none; `since`: everything before counts as seen.
 * An issue they marked unread stays so, whatever they did in it before.
 */
export const seenOf = (kept, mark, since) => (mark?.unread ? mark.at : Math.max(mark?.at ?? 0, since, kept.mine))

/**
 * When the person last read an issue, or was in it; 0 when that is not known, as before their first mark. Not the same as `seenOf`, which
 * is the time of the news they have read.
 */
export const lastReadOf = (kept, mark) => (mark?.unread ? 0 : Math.max(mark?.when ?? 0, kept.mine))

/** The feed's item, or null while there is no news in it since `from`. */
export function itemOf(kept, seen, from) {
  if (!kept.news || kept.news.at < from) return null
  const labels = [...new Set([...(kept.assigned ? ['Assigned to you'] : []), ...kept.labels])]
  return {
    id: kept.id,
    rev: kept.news.id,
    title: kept.title,
    time: new Date(kept.news.at).toISOString(),
    read: kept.news.at <= seen,
    preview: kept.news.text,
    ...(kept.key ? { from: { name: kept.key } } : {}),
    ...(isName(kept.key) ? { key: kept.key } : {}),
    ...(kept.mention >= from && kept.mention ? { mentionsMe: true } : {}),
    ...(kept.place ? { place: kept.place } : {}),
    ...(labels.length ? { labels } : {}),
  }
}
