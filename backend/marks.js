// What the person has seen. Jira has no read state, so it is kept here, by issue, and nothing of it goes to Jira.
//
// Everything before `since` counts as seen: a day before the plugin first looked. So the first list is not a flood of news that is long
// known, and what came since yesterday is still there.

const KEY = 'marks'
const DAY = 86_400_000
/** Older ones say nothing any more: no list goes back so far. */
const KEEP_MS = 90 * DAY
const MOST = 3_000
const FIRST_MS = DAY

const isTime = (v) => Number.isSafeInteger(v) && v >= 0 && v < 8.64e15

export class Marks {
  since = Infinity
  /** By issue: { at, unread? }. */
  #by = new Map()
  #owner = null
  #line = Promise.resolve()
  #o

  /** @param {{ store: object, time: import('./limit.js').Time }} o `store`: `ctx.storage.app` */
  constructor(o) {
    this.#o = o
  }

  /** Those of `owner`, or new ones. Rejects while the storage cannot be read: nothing may be written over them then. */
  async load(owner) {
    const kept = (await this.#o.store.get(KEY))?.value
    const mine = kept?.owner === owner && isTime(kept.since) && typeof kept.by === 'object' && kept.by !== null
    this.#owner = owner
    this.#by = new Map(mine ? Object.entries(kept.by).flatMap(([id, m]) => (Array.isArray(m) && isTime(m[0]) ? [[id, { at: m[0], ...(m[1] ? { unread: true } : {}) }]] : [])) : [])
    this.since = mine ? kept.since : this.#o.time.now() - FIRST_MS
    if (!mine) await this.#write()
  }

  /** Nobody's any more. */
  async drop() {
    this.#owner = null
    this.#by.clear()
    this.since = Infinity
    await this.#o.store.delete(KEY)
  }

  of(id) {
    return this.#by.get(id)
  }

  /**
   * Marks one, here and now. Answers how to take it back, which does nothing once it was marked again.
   * @param {string} id @param {{ at: number, unread?: true }} mark @returns {() => void}
   */
  put(id, mark) {
    const was = this.#by.get(id)
    this.#by.set(id, mark)
    return () => {
      if (this.#by.get(id) !== mark) return
      if (was) this.#by.set(id, was)
      else this.#by.delete(id)
    }
  }

  /** Until what is marked by now is kept. */
  keep() {
    return this.#write()
  }

  /** One after another, each with all there is by then. */
  #write() {
    const done = this.#line.then(async () => {
      const old = this.#o.time.now() - KEEP_MS
      const by = [...this.#by].filter(([, m]) => m.at > old).slice(-MOST)
      await this.#o.store.set(KEY, { owner: this.#owner, since: this.since, by: Object.fromEntries(by.map(([id, m]) => [id, m.unread ? [m.at, 1] : [m.at]])) })
    })
    this.#line = done.catch(() => {})
    return done
  }
}
