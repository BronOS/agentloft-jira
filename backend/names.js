// What the views of the issues are called. A view is known by its issue's number, but a mail names an issue by its key alone, and a view must
// be there before Jira is asked. So such an issue is called by that key, from then on too: its notes are kept under what it is called, and one
// issue must not have two views.

const KEY = 'opened'
const MOST = 500
const MOST_NAMES = 5

export class Names {
  /** By number: { called, names }, the one opened last at the end. */
  #by = new Map()
  #owner
  #line = Promise.resolve()
  #store

  /** @param {object} store `ctx.storage.app` */
  constructor(store) {
    this.#store = store
  }

  async load() {
    const kept = (await this.#store.get(KEY).catch(() => null))?.value
    if (typeof kept?.owner !== 'string' || !Array.isArray(kept.by)) return
    this.#owner = kept.owner
    this.#by = new Map(kept.by.filter((x) => Array.isArray(x) && x.every((s) => typeof s === 'string')).map(([id, called, ...names]) => [id, { called, names }]))
  }

  /** Those of the account there is now. Another one's go. */
  for(owner) {
    if (owner === undefined || owner === this.#owner) return
    const had = this.#by.size
    this.#owner = owner
    this.#by.clear()
    if (had) this.#save()
  }

  /** What the issue of a number is called. */
  called(id) {
    return this.#by.get(id)?.called ?? id
  }

  /** The number of an issue by one of its keys, or by what it is called; undefined when it was never opened. */
  number(name) {
    return [...this.#by].find(([, x]) => x.called === name || x.names.includes(name))?.[0]
  }

  /** The issue of that number is open, called so. What it was called first stays. */
  put(id, called, name) {
    const had = this.#by.get(id)
    const names = [...new Set([name, ...(had?.names ?? [])])].filter(Boolean).slice(0, MOST_NAMES)
    if (had && had.names.join() === names.join()) return
    this.#by.delete(id)
    this.#by.set(id, { called: had?.called ?? called, names })
    for (const oldest of this.#by.keys()) if (this.#by.size > MOST) this.#by.delete(oldest)
    this.#save()
  }

  #save() {
    this.#line = this.#line
      .then(() => (this.#by.size ? this.#store.set(KEY, { owner: this.#owner, by: [...this.#by].map(([id, x]) => [id, x.called, ...x.names]) }) : this.#store.delete(KEY)))
      .catch(() => {})
  }
}
