// The opened issues: what their pages show and what an agent gets, for each issue once however many windows show it.
//
// - An issue is known here, and to its views and buttons, by its account and its number together (`keyOf`): two Jiras may both have a 10001,
//   and a tab of the first one must neither show nor send what the second one says.
// - An issue is read whole when it is opened, and again when a look finds that it changed or finds it no more, or the person asks. Its text
//   is in memory alone, while a page shows it and for some minutes after. Nothing of it is ever kept.
// - What is shown stays shown when it can no longer be read, and the page says why. But for one thing: the issues of a Jira that is no
//   longer set up, or of another one, are gone here at once.

import { documentOf, itemText } from './document.js'
import { MINUTE } from './limit.js'
import { timeOf } from './model.js'
import { loadPictures } from './pictures.js'
import { say, whyOf } from './words.js'

const KEEP_MS = 10 * MINUTE
const KEEP = 5
/** agentloft keeps a blob for an hour. */
const FRESH_MS = 50 * MINUTE
/** One that could not be read is tried again by itself no sooner. */
const AGAIN_MS = MINUTE

const GONE = { why: 'gone', title: 'This issue is no longer in Jira', text: 'It was deleted, or you may no longer see it.' }
const NOT_IN = {
  signedOut: { why: 'signedOut', title: 'Jira is not set up', text: 'Its address, your email or the API token is missing in Settings › Plugins › Jira. Save it there, then open this issue from Inbox once more.' },
  other: { why: 'other', title: 'This issue is from another Jira', text: 'The address or the email in Settings › Plugins › Jira is another one since. Close this, and open the issue from Inbox again.' },
}
/** Before what an agent gets of one that is gone. */
const WAS = '(This issue is no longer in Jira, or the person may no longer see it. This is what it said when it was last read.)\n\n'
const NONE = { busy: false, failed: 0, later: false, rest: 0 }

const KEY = /^([0-9a-f]{32})\/(\d{1,19})$/
/** What an issue of an account is called here and as the `key` of its view; null for what is none. */
export function keyOf(owner, id) {
  const key = `${owner}/${id}`
  return isKey(key) ? key : null
}
export const isKey = (key) => typeof key === 'string' && KEY.test(key)

export class Issues {
  /** By key. */
  #open = new Map()
  /** The pages there are, by instance: { key, page }. */
  #pages = new Map()
  #sweeping
  #o

  /**
   * @param {{ account: import('./account.js').Account, source: () => import('./source.js').Source, time: import('./limit.js').Time,
   *   put: (bytes: Uint8Array, type: string) => Promise<any>, label: (placement: any, state: { read: boolean, busy: boolean, off: boolean, gone: boolean }) => void }} o
   */
  constructor(o) {
    this.#o = o
  }

  /** The person opens one from the list: read anew, unless it is being read. */
  open(key) {
    const e = this.#entry(key)
    e.knew = this.#item(e)?.at ?? 0
    if (!e.loading) void this.#load(e)
  }

  /** A page is there, for the issue its view was opened with. Answers what it shows. */
  hello(page, key) {
    this.#pages.set(page.instance, { key, page })
    const e = this.#entry(key)
    if (e.doc ? this.#isOld(e) : !e.trouble) void this.#load(e)
    this.#label(e)
    return this.#head(e)
  }

  again(key) {
    const e = this.#open.get(key)
    if (e) void this.#load(e)
  }

  /** The text of a part: `description`, or a comment's id. */
  body(key, part) {
    const e = this.#open.get(key)
    if (!e?.doc || this.#notIn(e)) return null
    const found = part === 'description' ? e.doc.description : e.doc.comments.find((c) => c.id === part)
    return found ? { tree: found.tree, cut: found.cut, version: e.version } : null
  }

  /** The pictures that are not here yet. */
  async pictures(key) {
    const e = this.#open.get(key)
    if (!e?.doc || this.#notIn(e)) return
    this.#stale(e)
    const wanted = e.doc.files.filter((f) => f.picture && !e.got.has(f.id))
    if (e.shown.busy || !wanted.length) return
    // Those that were not asked for the last time come first.
    wanted.sort((a, b) => e.tried.has(a.id) - e.tried.has(b.id))
    e.shown = { ...NONE, busy: true }
    this.#tell(e)
    const { signal } = e.over
    const { failed, later, rest } = await loadPictures(wanted, {
      ask: (attachment, how) => this.#o.source().attachment(attachment, how),
      put: this.#o.put,
      signal,
      got: (picture, what) => {
        e.got.set(picture, what)
        this.#post(e, { picture: { id: picture, ...what } })
      },
    })
    if (signal.aborted) return
    for (const x of failed) e.tried.add(x)
    e.shown = { busy: false, failed: failed.length, later, rest }
    this.#tell(e)
  }

  /** The pages there are now, one for each window that shows a view. */
  pagesAre(list) {
    const there = new Set(list.map((p) => p.instance))
    for (const key of this.#pages.keys()) if (!there.has(key)) this.#pages.delete(key)
    // One from before a stop: agentloft does not tell a page of a backend that was away for a moment only, as when the address is saved.
    for (const page of list) if (!this.#pages.has(page.instance)) page.post({ hello: true }).catch(() => {})
    this.#sweep()
  }

  /** What an agent gets with the person's notes. */
  async text(key) {
    if (!isKey(key)) throw new Error('This is no issue of Jira’s.')
    const e = this.#entry(key)
    if (this.#notIn(e)) throw new Error(this.#notIn(e).title)
    if (!e.doc || this.#isOld(e)) await this.#load(e)
    if (!e.doc || this.#notIn(e)) throw new Error(this.#notIn(e)?.title ?? e.trouble?.title ?? 'The issue could not be read.')
    return (e.trouble === GONE ? WAS : '') + itemText(e.doc, this.#base())
  }

  /**
   * Marks it the other way; as read no more than its page shows, so with something newer it stays unread. Answers whether it is read now, or
   * null when it could not be done, which its page then says.
   */
  async mark(key) {
    const e = this.#open.get(key)
    const item = e && this.#item(e)
    if (!item || e.marking) return null
    const read = !item.read
    e.marking = true
    e.unmarked = null
    this.#label(e)
    let refused
    try {
      refused = (await this.#o.source().setRead({ ids: [e.id], read }, e.doc ? e.doc.last : e.knew)).refused[0]?.text
    } catch (err) {
      refused = err?.message ?? 'agentloft could not do it.'
    }
    e.marking = false
    if (refused) e.unmarked = { why: 'unmarked', title: `It is not marked ${read ? 'read' : 'unread'}`, text: refused }
    this.#anew(e)
    return refused ? null : (this.#item(e)?.read ?? read)
  }

  /** Its page in the browser; null when it is not here. */
  address(key) {
    const e = this.#open.get(key)
    const base = this.#base()
    const name = e && !this.#notIn(e) ? (e.doc?.key ?? this.#item(e)?.key) : null
    return base && name && /^[A-Z][A-Z0-9_]{0,40}-\d{1,12}$/i.test(name) ? `${base}/browse/${name}` : null
  }

  // What the source tells

  /** The list may be another. */
  shown() {
    for (const e of this.#open.values()) {
      if (this.#notIn(e) || e.loading) continue
      const rested = !e.trouble || this.#o.time.steady() - e.failedAt >= AGAIN_MS
      if (this.#pagesOf(e).length && rested && (this.#isOld(e) || e.trouble?.again)) void this.#load(e)
      else if ((this.#item(e)?.seen ?? null) !== e.seen) this.#anew(e)
      this.#label(e)
    }
  }

  /** Another Jira, another token, or none. */
  accountChanged() {
    for (const e of this.#open.values()) {
      const not = this.#notIn(e)
      if (not && not.why !== 'waiting') {
        e.over.abort()
        Object.assign(e, { whole: null, doc: null, trouble: null, over: new AbortController(), shown: { ...NONE } })
        e.got.clear()
      } else if (!not && e.loading) e.anew = true
      else if (!not && (!e.doc || e.trouble) && this.#pagesOf(e).length) void this.#load(e)
      this.#label(e)
      this.#tell(e)
    }
  }

  /** Jira takes the token no more, or again. */
  problemChanged() {
    for (const e of this.#open.values()) if (!e.loading) this.#tell(e)
  }

  // Inside

  #base() {
    const { site } = this.#o.account
    return site ? `https://${site}` : undefined
  }

  /** What the list says of it; undefined when it is not in it, or the list is another account's. */
  #item(e) {
    return this.#notIn(e) ? undefined : this.#o.source().item(e.id)
  }

  /** Whether what was read of it is no longer all there is: it changed since, or no look finds it any more, and it may be gone. */
  #isOld(e) {
    if (!e.doc) return false
    const updated = this.#o.source().updated(e.id)
    return updated === undefined ? e.known : updated > e.updated
  }

  #entry(key) {
    let e = this.#open.get(key)
    if (!e) {
      const [, owner, id] = KEY.exec(key)
      e = { key, id, owner, whole: null, doc: null, version: 0, updated: 0, known: false, seen: null, knew: 0, trouble: null, failedAt: 0, loading: null, marking: false, unmarked: null, got: new Map(), gotAt: this.#o.time.steady(), tried: new Set(), shown: { ...NONE }, over: new AbortController() }
      this.#open.set(key, e)
      e.knew = this.#item(e)?.at ?? 0
    }
    e.usedAt = this.#o.time.steady()
    this.#sweep()
    return e
  }

  /** Why nothing of it may be shown: its account is not the one that is set up. */
  #notIn(e) {
    const { account } = this.#o
    if (account.owner === undefined) return { ...account.status().problem, why: 'waiting' }
    if (account.owner === null) return NOT_IN.signedOut
    return account.owner === e.owner ? null : NOT_IN.other
  }

  #load(e) {
    return (e.loading ??= this.#read(e))
  }

  async #read(e) {
    // After what the caller does now.
    await null
    const { signal } = e.over
    e.trouble = e.trouble === GONE ? GONE : null
    this.#tell(e)
    try {
      if (this.#notIn(e)) return
      const whole = await this.#o.source().whole(e.id, { signal })
      if (signal.aborted) return
      e.whole = whole
      e.trouble = null
      this.#draw(e)
    } catch (err) {
      if (signal.aborted) return
      e.failedAt = this.#o.time.steady()
      e.trouble = err?.kind === 'notFound' ? GONE : wordsFor(whyOf(err) ?? 'odd')
      if (e.trouble === GONE) e.known = false
    } finally {
      e.loading = null
      // The token it was asked with is another by now.
      if (e.anew && !signal.aborted) void this.#load(e)
      e.anew = false
      this.#label(e)
      this.#tell(e)
      if (!signal.aborted && e.doc) void this.pictures(e.key)
    }
  }

  #draw(e) {
    e.updated = timeOf(e.whole.issue.fields?.updated)
    e.known = this.#o.source().updated(e.id) !== undefined
    e.seen = this.#item(e)?.seen ?? null
    e.doc = documentOf(e.whole, { me: this.#o.account.me, base: this.#base(), seen: e.seen ?? Infinity })
    e.version++
  }

  /** The same issue, with what is new in it as it is now. */
  #anew(e) {
    if (e.whole && !this.#notIn(e)) {
      const { version } = e
      this.#draw(e)
      // The texts are the same.
      e.version = version
    }
    this.#label(e)
    this.#tell(e)
  }

  /** Blobs too old to be shown on another page: as if they had never been asked for. */
  #stale(e) {
    const now = this.#o.time.steady()
    if (now - e.gotAt < FRESH_MS || e.shown.busy) return
    e.got.clear()
    e.gotAt = now
  }

  /** What the page draws around the texts, which it asks for one by one. */
  #head(e) {
    const not = this.#notIn(e)
    if (not) return { state: not.why === 'waiting' && !not.title ? 'loading' : 'none', notice: not.title ? { title: not.title, text: not.text, again: false } : null }
    const { state, problem } = this.#o.account.status()
    // What was read stays, but nothing new comes: said on the issue too.
    const out = state === 'failed' && problem?.state === 'signedOut' ? wordsFor(problem.why) : null
    const notice = e.trouble ?? e.unmarked ?? out
    if (!e.doc) return { state: e.loading || !e.trouble ? 'loading' : 'none', notice }
    const { description: _, last: _l, comments, ...doc } = e.doc
    return {
      ...doc,
      state: 'ready',
      version: e.version,
      notice: e.trouble === GONE ? { ...GONE, text: `${GONE.text} Below is what it said when it was last read.` } : notice,
      comments: comments.map(({ tree: _t, cut: _c, ...c }) => c),
      pictures: { ...e.shown, left: doc.files.filter((f) => f.picture && !e.got.has(f.id)).length },
      got: Object.fromEntries(e.got),
    }
  }

  #pagesOf(e) {
    return [...this.#pages.values()].filter((p) => p.key === e.key)
  }

  #post(e, message) {
    for (const { page } of this.#pagesOf(e)) page.post(message).catch(() => {})
  }

  #tell(e) {
    this.#post(e, { head: this.#head(e) })
  }

  #label(e) {
    const item = this.#item(e)
    const state = { read: item?.read ?? true, busy: e.marking, off: !item, gone: !this.address(e.key) }
    for (const { page } of this.#pagesOf(e)) this.#o.label(page.placement, state)
  }

  /** Lets go of what no page shows: after some minutes, or when there are more than a few. */
  #sweep() {
    const now = this.#o.time.steady()
    const shown = new Set([...this.#pages.values()].map((p) => p.key))
    for (const e of this.#open.values()) if (shown.has(e.key)) e.usedAt = now
    const idle = [...this.#open.values()].filter((e) => !shown.has(e.key)).sort((a, b) => b.usedAt - a.usedAt)
    for (const [i, e] of idle.entries()) {
      if (i < KEEP && now - e.usedAt < KEEP_MS) continue
      e.over.abort()
      this.#open.delete(e.key)
    }
    if (!this.#open.size || this.#sweeping) return
    this.#sweeping = this.#o.time.after(KEEP_MS, () => {
      this.#sweeping = undefined
      this.#sweep()
    })
  }
}

/** As the settings page says it, with where that page is. */
function wordsFor(why) {
  const { title, text, state } = say(why)
  return { why, title, text: state === 'signedOut' ? `${text} That is in Settings › Plugins › Jira.` : text, again: state === 'error' }
}
