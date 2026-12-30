// The opened issues: what their pages show and what an agent gets, for each issue once however many windows show it.
//
// - An issue is known here, and to its views and buttons, by its account and its number together (`keyOf`): two Jiras may both have a 10001,
//   and a tab of the first one must neither show nor send what the second one says.
// - One that a mail names by its key is called so until Jira has said its number, and its view for good (names.js). It is read by its number.
// - An issue is read whole when it is opened, and again when a look finds that it changed or finds it no more, or the person asks. Its text
//   is in memory alone, while a page shows it and for some minutes after. Nothing of it is ever kept.
// - What is shown stays shown when it can no longer be read, and the page says why. But for one thing: the issues of a Jira that is no
//   longer set up, or of another one, are gone here at once.

import { documentOf, itemText, plainTime } from './document.js'
import { MINUTE } from './limit.js'
import { aboutMail, isName } from './mails.js'
import { timeOf } from './model.js'
import { loadPictures } from './pictures.js'
import { say, whyOf } from './words.js'

const KEEP_MS = 10 * MINUTE
const KEEP = 5
/** agentloft keeps a blob for an hour. */
const FRESH_MS = 50 * MINUTE
/** One that no look finds is read again by itself when this has passed: nothing else says that it changed, or is gone. */
const ALONE_MS = 2 * MINUTE
/** agentloft waits 10 s for what an agent gets. */
const TEXT_MS = 7_000
/** One that could not be read is tried again by itself no sooner. */
const AGAIN_MS = MINUTE

const GONE = { why: 'gone', title: 'This issue is no longer in Jira', text: 'It was deleted, or you may no longer see it.' }
const NOT_IN = {
  signedOut: { why: 'signedOut', title: 'Jira is not set up', text: 'Its address, your email or the API token is missing in Settings › Plugins › Jira. Save it there, then open this issue from Inbox once more.' },
  other: { why: 'other', title: 'This issue is from another Jira', text: 'The address or the email in Settings › Plugins › Jira is another one since. Close this, and open the issue from Inbox again.' },
}
const UNSEEN = 'Something new came that is not on this page yet. It comes by itself. Then press Mark read once more.'
const NONE = { busy: false, failed: 0, later: false, rest: 0 }

const KEY = /^([0-9a-f]{32})\/(?:(\d{1,19})|([A-Z][A-Z0-9_]{0,49}-[1-9]\d{0,9}))$/
/** What an issue of an account is called here and as the `key` of its view; null for what is none. `called`: its number, or see names.js. */
export function keyOf(owner, called) {
  const key = `${owner}/${called}`
  return isKey(key) ? key : null
}
export const isKey = (key) => typeof key === 'string' && KEY.test(key)

export class Issues {
  /** By key. */
  #open = new Map()
  /** The pages there are, by instance: { key, page, version, shows }. `version`: the one it has drawn, and `shows`: what happened by then. */
  #pages = new Map()
  /** Never the same again, also after a stop: a page from before may still have the texts of another one. */
  #version
  #sweeping
  #o

  /**
   * @param {{ account: import('./account.js').Account, source: () => import('./source.js').Source, time: import('./limit.js').Time,
   *   put: (bytes: Uint8Array, type: string) => Promise<any>, label: (placement: any, state: { read: boolean, busy: boolean, off: boolean, gone: boolean }) => void,
   *   numberOf: (name: string) => string | undefined, numbered: (key: string, issue: { id: string, key: string, title: string }) => void,
   *   mail: (placement: any, key: string) => { source: string, id: string, time: string, read?: boolean | null, n: number } | null }} o
   *   `numberOf`: of one called by its key, when it is known; `numbered`: Jira has said which one that is; `mail`: which one a view was opened for
   */
  constructor(o) {
    this.#o = o
    this.#version = o.time.now()
  }

  /** The person opens one from the list: read anew, unless it is being read. */
  open(key) {
    const e = this.#entry(key)
    if (!e.loading) void this.#load(e)
  }

  /** A page is there, for the issue its view was opened with. Answers what it shows. */
  hello(page, key) {
    this.#pages.set(page.instance, { key, page })
    const e = this.#entry(key)
    if (e.doc ? this.#isOld(e) : !e.trouble) void this.#load(e)
    this.#label(e)
    return this.#head(e, page)
  }

  /** Which issue a page shows: only what it was greeted with counts, not what it says. */
  shownBy(instance) {
    return this.#pages.get(instance)?.key ?? null
  }

  /** A page has drawn all of a version: what is in that the person can have seen. */
  drawn(instance, version) {
    const p = this.#pages.get(instance)
    const e = p && this.#open.get(p.key)
    if (!e?.doc || version !== e.version || version === p.version) return
    Object.assign(p, { version, shows: e.doc.shows })
    e.unmarked = null
    this.#label(e)
    this.#tell(e)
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
    let giveUp
    const late = new Promise((go) => (giveUp = this.#o.time.after(TEXT_MS, () => go(true))))
    const old = (await Promise.race([this.#load(e), late])) || e.trouble
    giveUp()
    if (!e.doc || this.#notIn(e)) throw new Error(this.#notIn(e)?.title ?? e.trouble?.title ?? 'The issue could not be read.')
    const why = e.trouble === GONE ? 'This issue is no longer in Jira, or the person may no longer see it' : 'Jira could not be asked just now'
    return (old ? `(${why}. This is what it said at ${plainTime(e.readTime)}.)\n\n` : '') + itemText(e.doc, this.#base())
  }

  /**
   * Marks it the other way, for a press at a window's page; as read only when that page has drawn the newest news. Answers what it is now, or
   * null when it could not be done, which its page then says. The mail its view was opened for is main.ts's to mark.
   */
  async mark(key, { placement, client }) {
    const e = this.#open.get(key)
    const item = e && this.#item(e)
    const at = e && this.#pagesOf(e).find((p) => p.page.placement === placement && p.page.from.client === client)
    const mail = this.#o.mail(placement, key)
    if (!e?.doc || !isMarkable(item, mail) || e.marking || !at?.shows) return null
    const read = !isRead(item, mail)
    // Only the mail is not so yet.
    if (!item || item.read === read) return read
    e.marking = true
    e.unmarked = null
    this.#label(e)
    let refused
    try {
      refused = read && !at.shows.has(item.rev) ? UNSEEN : (await this.#o.source().setRead({ ids: [e.id], read })).refused[0]?.text
    } catch (err) {
      refused = err?.message ?? 'agentloft could not do it.'
    }
    e.marking = false
    if (refused) e.unmarked = { why: 'unmarked', title: `It is not marked ${read ? 'read' : 'unread'}`, text: refused }
    this.#anew(e)
    return refused ? null : read
  }

  /** A view was opened for another mail or for none, or its mail is marked by now. `refused`: why that did not happen, in a line. */
  mailChanged(key, { read, refused } = {}) {
    const e = this.#open.get(key)
    if (!e) return
    if (refused) e.unmarked = { why: 'unmarked', title: `The mail is not marked ${read ? 'read' : 'unread'}`, text: refused }
    this.#label(e)
    this.#tell(e)
  }

  /** The key and the number of what a page shows, for the mail's source: { key, id? }; null while the key is not known. */
  nameOf(key) {
    const e = this.#open.get(key)
    const name = e && this.#nameOf(e)
    return isName(name) ? { key: name, ...(this.#item(e) ? { id: e.id } : {}) } : null
  }

  /** Its page in the browser; null when it is not here. */
  address(key) {
    const e = this.#open.get(key)
    const base = this.#base()
    const name = e && !this.#notIn(e) ? this.#nameOf(e) : null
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
        // Its pages show nothing of it now.
        for (const p of this.#pagesOf(e)) Object.assign(p, { version: undefined, shows: undefined })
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

  /** The issue's key, as far as it is known. Not another Jira's. */
  #nameOf(e) {
    const not = this.#notIn(e)
    if (not && not.why !== 'waiting') return undefined
    return e.doc?.key ?? this.#item(e)?.key ?? e.name
  }

  #base() {
    const { site } = this.#o.account
    return site ? `https://${site}` : undefined
  }

  /** What the list says of it; undefined when it is not in it, or the list is another account's. */
  #item(e) {
    return !e.id || this.#notIn(e) ? undefined : this.#o.source().item(e.id)
  }

  /** Whether what was read of it may no longer be all there is. */
  #isOld(e) {
    if (!e.doc) return false
    const updated = this.#o.source().updated(e.id)
    return updated === undefined ? e.trouble !== GONE && this.#o.time.steady() - e.readAt >= ALONE_MS : updated > e.updated
  }

  #entry(key) {
    let e = this.#open.get(key)
    if (!e) {
      const [, owner, number, name = null] = KEY.exec(key)
      e = { key, id: number ?? null, name, owner, whole: null, doc: null, version: 0, updated: 0, readAt: 0, readTime: '', seen: null, trouble: null, failedAt: 0, loading: null, marking: false, unmarked: null, got: new Map(), gotAt: this.#o.time.steady(), tried: new Set(), shown: { ...NONE }, over: new AbortController() }
      this.#open.set(key, e)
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
      e.id ??= this.#o.numberOf(e.name) ?? null
      const id = e.id ?? (await this.#o.source().numberOf(e.name, { signal }))
      if (signal.aborted) return
      e.id = id
      const whole = await this.#o.source().whole(id, { signal })
      if (signal.aborted) return
      Object.assign(e, { whole, readAt: this.#o.time.steady(), readTime: new Date(this.#o.time.now()).toISOString() })
      e.trouble = null
      this.#draw(e)
      if (e.name || !this.#item(e)) this.#o.numbered(e.key, { id, key: e.doc.key, title: e.doc.title })
    } catch (err) {
      if (signal.aborted) return
      e.failedAt = this.#o.time.steady()
      e.trouble = err?.kind === 'notFound' ? GONE : wordsFor(whyOf(err) ?? 'odd')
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
    const item = this.#item(e)
    e.seen = item?.seen ?? null
    e.doc = documentOf(e.whole, { me: this.#o.account.me, base: this.#base(), seen: e.seen ?? Infinity, last: item?.last })
    e.version = ++this.#version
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

  /** What a page draws around the texts, which it asks for one by one, and over it the switch to the mail it was opened for. */
  #head(e, page) {
    const mail = this.#o.mail(page.placement, e.key)
    const head = this.#headOf(e)
    if (!mail) return head
    const about = head.state === 'ready' && e.whole ? aboutMail(e.whole, mail.time, this.#o.account.me ?? '') : null
    return { ...head, mail: { n: mail.n, time: mail.time, name: this.#nameOf(e) ?? '', about } }
  }

  #headOf(e) {
    const not = this.#notIn(e)
    if (not) return { state: not.why === 'waiting' && !not.title ? 'loading' : 'none', notice: not.title ? { title: not.title, text: not.text, again: false } : null }
    const { state, problem } = this.#o.account.status()
    // What was read stays, but nothing new comes: said on the issue too.
    const out = state === 'failed' && problem?.state === 'signedOut' ? wordsFor(problem.why) : null
    const notice = e.trouble ?? e.unmarked ?? out
    if (!e.doc) return { state: e.loading || !e.trouble ? 'loading' : 'none', notice }
    const { description: _, shows: _s, comments, ...doc } = e.doc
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
    for (const { page } of this.#pagesOf(e)) page.post({ head: this.#head(e, page) }).catch(() => {})
  }

  #label(e) {
    const item = this.#item(e)
    const pages = this.#pagesOf(e)
    for (const { page } of pages) {
      const drawn = pages.some((p) => p.page.placement === page.placement && p.shows)
      const mail = this.#o.mail(page.placement, e.key)
      this.#o.label(page.placement, { read: isRead(item, mail), busy: e.marking, off: !isMarkable(item, mail) || !e.doc || !drawn, gone: !this.address(e.key) })
    }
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

/** Whether both are read, the issue and the mail its view was opened for. While that of the mail is
 * not known, as after a stop, they are not: the button may say Mark read once too often, but never turns a read issue back. */
const isRead = (item, mail) => (!item || item.read) && (!mail || mail.read === null || mail.read === true)
/** Whether there is anything to mark. `null`: a mail without read marks. */
const isMarkable = (item, mail) => Boolean(item || (mail && mail.read !== null))

/** As the settings page says it, with where that page is. */
function wordsFor(why) {
  const { title, text, state } = say(why)
  return { why, title, text: state === 'signedOut' ? `${text} That is in Settings › Plugins › Jira.` : text, again: state === 'error' }
}
