// Jira's mails about its issues ("Mails about an item" in docs/plugins/inbox-feed.md of agentloft): what a reader asks to open for one, which
// mail a view was opened for, and which event of the issue a mail is about. Nothing here has read a mail: only its source, its id and its time
// are known.

import { timeOf, eventsOf, personOf } from './model.js'

const MINUTE = 60_000
/** Jira puts what happens within some minutes into one mail, 10 at most, and it takes a while on its way. */
const BEFORE_MS = 15 * MINUTE
/** Two clocks. */
const AFTER_MS = MINUTE
/** One act may be a comment and a change. */
const TOGETHER_MS = 5_000
const MOST = 200

const PLUGIN = /^(?=.{3,64}$)[a-z0-9-]+(\.[a-z0-9-]+)+$/
const ID = /^[\x21\x23-\x5b\x5d-\x7e]{1,200}$/
const NAME = /^[A-Z][A-Z0-9_]{0,49}-[1-9][0-9]{0,9}$/
const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,3})?Z$/

/** An issue's key as the contract has it. */
export const isName = (v) => typeof v === 'string' && NAME.test(v)
/** A time of the contract's in ms, or null. */
export const feedTime = (v) => (typeof v === 'string' && TIME.test(v) && Date.parse(v) > 0 ? Date.parse(v) : null)

/** The agent a view was opened with, by its id; null for none, and for what is no id. */
export const agentOf = (v) => (typeof v === 'string' && v.length <= 128 && ID.test(v) ? v : null)

/** The mail that `openFor` was given: { source, id, time, read }, and nothing else of it; null for what is none. */
export function mailOf(v) {
  if (typeof v !== 'object' || v === null) return null
  const { source, id, time, read } = v
  const good = typeof source === 'string' && PLUGIN.test(source) && typeof id === 'string' && ID.test(id) && feedTime(time) !== null && (read === null || typeof read === 'boolean')
  return good ? { source, id, time, read } : null
}

/**
 * What a mail is about: { by, mine, act, time, comment? }, the one act near its time, or null. With two of them nobody knows which it was, and
 * with something missing nobody knows that it was one. `comment` is a comment's id.
 * @param {{ issue: any, comments: any[], left: number }} whole @param {string} time the mail's @param {string} me
 */
export function aboutMail({ issue, comments, left }, time, me) {
  const mail = feedTime(time) ?? 0
  const [from, to] = [mail - BEFORE_MS, mail + AFTER_MS]
  const { histories, total } = issue?.changelog ?? {}
  const changes = Array.isArray(histories) ? histories : []
  const all = eventsOf(issue, comments, me).map((e) => ({ ...e, act: e.comment ? 'commented' : e.text, said: e.comment && String(e.comment.id) }))
  const known = new Set(all.map((e) => e.id))
  const more = (id, at, user, act, said) => known.has(id) || all.push({ id, at, by: personOf(user).name, mine: personOf(user).id === me, act, said })
  // What is no news to the list may have sent a mail all the same.
  for (const h of changes) more(`h${h?.id}`, timeOf(h?.created), h?.author, 'changed it')
  more(`m${issue?.id}`, timeOf(issue?.fields?.created), issue?.fields?.creator ?? issue?.fields?.reporter, 'created it')
  for (const c of comments) if (timeOf(c.updated) > timeOf(c.created) + MINUTE) more(`e${c.id}`, timeOf(c.updated), c.updateAuthor ?? c.author, 'edited a comment', String(c.id))
  const oldest = (list) => Math.min(...list.map((x) => timeOf(x?.created)))
  if ((left && oldest(comments) > from) || (total > changes.length && oldest(changes) > from)) return null
  const near = all.filter((e) => e.at >= from && e.at <= to).sort((a, b) => a.at - b.at)
  const [first] = near
  if (!first || near.some((e) => e.by !== first.by || e.mine !== first.mine || e.at - first.at > TOGETHER_MS)) return null
  const { by, mine, act, at, said } = near.find((e) => e.said) ?? first
  // Two things in one act, neither of them a comment.
  return { by, mine, act: !said && near.length > 1 ? 'changed it' : act, time: new Date(at).toISOString(), ...(said ? { comment: said } : {}) }
}

/**
 * Which mail each view was opened for, by its placement. Kept, so that the switch is there after a stop too: the mail's source, id and time,
 * and the agent that Send in the view goes to, which the mail's view gets too.
 */
export class Mails {
  /** By placement: { key, source, id, time, read, agent, n }. `key`: the view's, since a placement alone may be another's by then. `n`: which opening. */
  #by = new Map()
  #n = 0
  #owner
  #line = Promise.resolve()
  #store

  /** @param {object} store `ctx.storage.app` */
  constructor(store) {
    this.#store = store
  }

  /** @param {{ placement: number, key?: string }[]} views those there are */
  async load(views) {
    const kept = (await this.#store.get('mails').catch(() => null))?.value
    for (const [placement, key, source, id, time, n, agent] of Array.isArray(kept) ? kept.filter(Array.isArray) : []) {
      const mail = mailOf({ source, id, time, read: null })
      // Whether it was read is not kept: `undefined`.
      if (mail && views.some((v) => v.placement === placement && v.key === key)) this.#by.set(placement, { ...mail, read: undefined, agent: agentOf(agent), key, n })
      this.#n = Math.max(this.#n, Number(n) || 0)
    }
  }

  /** The account there is now. A view of another one keeps its switch, but nothing of that stays in the storage. */
  for(owner) {
    if (owner === undefined || owner === this.#owner) return
    this.#owner = owner
    if (this.#by.size) this.#save()
  }

  of(placement, key) {
    const mail = this.#by.get(placement)
    return mail?.key === key ? mail : null
  }

  /**
   * `mail`: null for a view that was opened for none. `agent`: what the view was opened with.
   * @param {number} placement @param {string} key @param {any} mail @param {unknown} [agent]
   */
  put(placement, key, mail, agent = null) {
    if (!mail && !this.#by.has(placement)) return
    this.#by.delete(placement)
    if (mail) this.#by.set(placement, { ...mail, agent: agentOf(agent), key, n: ++this.#n })
    for (const oldest of this.#by.keys()) if (this.#by.size > MOST) this.#by.delete(oldest)
    this.#save()
  }

  #save() {
    this.#line = this.#line.then(() => this.#store.set('mails', [...this.#by].filter(([, m]) => m.key.startsWith(`${this.#owner}/`)).map(([placement, m]) => [placement, m.key, m.source, m.id, m.time, m.n, m.agent]))).catch(() => {})
  }
}
