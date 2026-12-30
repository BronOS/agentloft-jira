// What the person has seen. Jira has no read state, so it is kept here, by issue, and nothing of it goes to Jira.
//
// Everything before `since` counts as seen: a day before the plugin first looked. So the first list is not a flood of news that is long
// known, and what came since yesterday is still there.

import { background } from './limit.js'

const KEY = 'marks'
const DAY = 86_400_000
/** Older ones say nothing any more: no list goes back so far. */
const KEEP_MS = 90 * DAY
const MOST = 3_000
const FIRST_MS = DAY

const isTime = (v) => Number.isSafeInteger(v) && v >= 0 && v < 8.64e15

export class Marks {
  since = Infinity
  /** By issue: { at, unread?, when? }, as the storage has them. `at`: the news it is about; `when`: when it was marked read. */
  #kept = new Map()
  /** Those on their way there, in order: a map for each call. */
  #coming = []
  #owner = null
  #line = Promise.resolve()
  #aside = background()
  #o

  /** @param {{ store: object, time: import('./limit.js').Time }} o `store`: `ctx.storage.app` */
  constructor(o) {
    this.#o = o
  }

  /** Those of `owner`, or new ones. Rejects while the storage cannot be read: nothing may be written over them then. */
  load(owner) {
    return this.#inLine(async () => {
      const kept = (await this.#o.store.get(KEY))?.value
      const mine = kept?.owner === owner && isTime(kept.since) && typeof kept.by === 'object' && kept.by !== null
      this.#owner = owner
      this.#kept = new Map(mine ? Object.entries(kept.by).flatMap(([id, m]) => (Array.isArray(m) && isTime(m[0]) ? [[id, { at: m[0], ...(m[1] ? { unread: true } : {}), ...(isTime(m[2]) ? { when: m[2] } : {}) }]] : [])) : [])
      this.since = mine ? kept.since : this.#o.time.now() - FIRST_MS
      if (!mine) await this.#write([])
    })
  }

  /** Nobody's any more. */
  drop() {
    return this.#inLine(async () => {
      this.#owner = null
      this.#kept.clear()
      this.since = Infinity
      await this.#o.store.delete(KEY)
    })
  }

  of(id) {
    return this.#coming.findLast((marks) => marks.has(id))?.get(id) ?? this.#kept.get(id)
  }

  /**
   * Marks some, here at once. When they cannot be kept it rejects, and they are gone here too.
   * @param {Map<string, { at: number, unread?: true, when?: number }>} marks by issue
   */
  put(marks) {
    this.#coming.push(marks)
    return this.#inLine(async () => {
      try {
        const old = this.#o.time.now() - KEEP_MS
        const others = [...this.#kept].filter(([id, m]) => !marks.has(id) && m.at > old).sort(([, a], [, b]) => b.at - a.at)
        await this.#write([...marks, ...others].slice(0, MOST))
      } finally {
        this.#coming.splice(this.#coming.indexOf(marks), 1)
      }
    })
  }

  async #write(all) {
    await this.#o.store.set(KEY, { owner: this.#owner, since: this.since, by: Object.fromEntries(all.map(([id, m]) => [id, m.unread ? [m.at, 1] : m.when ? [m.at, 0, m.when] : [m.at]])) })
    this.#kept = new Map(all)
  }

  /** One after another, so that each begins with what is really kept. Not in the caller's own call: it may give up, and a mark must not. */
  #inLine(work) {
    const done = this.#line.then(() => this.#aside(work))
    this.#line = done.catch(() => {})
    return done
  }
}
