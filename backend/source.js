// The list: which issues have news for the person, and when Jira is asked. What it answers is the feed of agentloft's Inbox
// (docs/plugins/inbox-feed.md there).
//
// A look is one question whose the token is, one search for the person's issues, and one for issues that changed in the same projects, where
// they may be mentioned. The search says when each issue changed last, and only one that changed since it was read is read again, a few at
// a time. When Jira says to wait, nothing is asked until then, and the look goes on by itself.

import { background, Latch, MINUTE } from './limit.js'
import { Feed } from './feed.js'
import { isId, JiraError } from './http.js'
import { Keep } from './keep.js'
import { feedTime } from './mails.js'
import { Marks } from './marks.js'
import { broughtUp, isKept, itemOf, keptOf, lastReadOf, seenOf, timeOf } from './model.js'
import { partsOf } from './document.js'
import { say, whyOf } from './words.js'

const DAY = 86_400_000
/** The person's issues, and those looked through for mentions; the newest of each. */
const MOST_OWN = 300
const MOST_OTHERS = 100
/** Pages of the search for others, of which some are the person's own. */
const PAGES_OTHERS = 3
const PROJECTS = 50
/** Mentions elsewhere are looked for no further back. One found stays longer: so many at most, each looked at again now and then. */
const DAYS_OTHERS = 7
const MOST_OLD = 100
const OLD_MS = 60 * MINUTE
/** The newest comments of an issue that are read. */
export const MOST_COMMENTS = 300
/** Issues read at once, and for how long a look goes on with more of them: the next one begins with the rest. */
const AT_ONCE = 4
const READING_MS = 2 * MINUTE
/** What is read shows after this, with what else came by then. */
const SOON_MS = 250
/** One that could not be read is tried again after this, then twice as long each time. */
const AGAIN_MS = MINUTE
const AGAIN_MAX_MS = 60 * MINUTE
/** A sign-in that is not taken is tried again by itself, in case it was Jira's fault. */
const REFUSED_MS = 30 * MINUTE
const MOST_IDS = 100
/** Why Jira cannot be asked for a while: it still can show an issue after that. */
const A_WHILE = ['network', 'wait', 'odd']
const TEXTS_A_MINUTE = 20
/** While one text is fetched another caller may come back after this. */
const TEXT_AGAIN_MS = 2_000

const OWN = '(assignee = currentUser() OR reporter = currentUser() OR watcher = currentUser())'
const NEWEST = 'ORDER BY updated DESC'

export function settingsOf(values) {
  const days = ['7', '14', '30'].includes(values?.days) ? Number(values.days) : 14
  const minutes = Number.isInteger(values?.minutes) ? Math.min(Math.max(values.minutes, 2), 60) : 3
  return { days, minutes, mentions: values?.mentions !== false, fullText: values?.fullText !== false }
}

export class Source {
  #settings = settingsOf()
  /** By id: what is kept of each issue, also of those without news, so that they are not read again. */
  #box = new Map()
  /** Those that could not be read: { updated, tries, due }. */
  #bad = new Map()
  /** Whose list and marks are here; `undefined`: nobody's yet. */
  #owner = undefined
  /** When Jira last said that the list is right. */
  #at = null
  /** Why the last look failed, and when the next one is. */
  #why = null
  #until = null
  #failed = 0
  /** What of the list is left out, in words. */
  #cut = ''
  /** Old mentions no search finds any more: when each was read last. */
  #old = new Map()
  /** Ends the look there is. */
  #looking = new AbortController()
  /** Those the last look had no time for: their place in the line of the next one. */
  #left = new Map()
  /** The last read of each issue that is being read. */
  #reading = new Map()
  #soon = null
  #texts = []
  /** What `describe` said last of the mails. */
  #tracked = null
  #texting = false
  /** A look is under way. */
  #busy = false
  /** Who waits for the end of a look: each is told whether it went well. */
  #asked = []
  #latch
  #feed
  #keep
  #marks
  #aside = background()
  #over = false
  #o

  /**
   * @param {{ account: import('./account.js').Account, storage: object, time: import('./limit.js').Time, emit: (project: string, event: string, data: object) => Promise<void>,
   *   warn: (what: string) => void, changed: () => void, shown: () => void, refusal: (code: string, message: string, more?: object) => Error }} o
   *   `changed`: how it stands is another; `shown`: the list is
   */
  constructor(o) {
    this.#o = o
    this.#latch = new Latch(o.time)
    this.#keep = new Keep({ store: o.storage, time: o.time, warn: o.warn })
    this.#marks = new Marks({ store: o.storage, time: o.time })
    this.#feed = new Feed({ emit: o.emit, time: o.time, state: this.#state() })
  }

  start() {
    void this.#feed.run()
    void this.#run()
  }

  /** What is kept is kept as it changes, so there is nothing to finish. */
  stop() {
    this.#over = true
    this.#answer(false)
    this.#latch.wake()
  }

  settings(values) {
    const was = this.#settings
    this.#settings = settingsOf(values)
    if (JSON.stringify(was) === JSON.stringify(this.#settings)) return
    const { days, mentions } = this.#settings
    // A look for something else is over.
    if (days !== was.days || mentions !== was.mentions) this.#looking.abort()
    // Older news was not looked for: all are read again.
    if (days > was.days) this.#forgetTimes()
    if (!mentions) for (const k of this.#box.values()) if (k.mentioned) this.#box.delete(k.id)
    this.#publish()
    // `describe` may answer something else.
    this.#feed.sync()
    this.#latch.wake()
  }

  /** The account says something else. `settings`: it is another Jira, another token, or none. */
  accountChanged({ settings }) {
    if (!settings) return this.#stands()
    const { owner } = this.#o.account
    if (owner !== undefined && owner !== this.#owner) {
      this.#box.clear()
      this.#bad.clear()
      this.#at = null
      this.#publish()
    }
    this.#why = null
    this.#failed = 0
    this.#stands()
    this.#latch.wake()
  }

  projects(ids) {
    this.#feed.on(ids)
  }

  /** The person asks for a look. */
  again() {
    this.#latch.wake()
  }

  /**
   * The person asks for what is new: a look as the clock would make it, now. Answers once it is over, `looked` says whether it went well. One
   * that is under way counts, and while Jira asks to wait there is none.
   */
  refresh() {
    const { account } = this.#o
    if (this.#over || !account.owner || account.locked || account.pace.held()) return Promise.resolve({ looked: false })
    if (!this.#busy) {
      // The person's press is no reason to wait longer after the next failure.
      this.#failed = 0
      this.#latch.wake()
    }
    return new Promise((go) => this.#asked.push(go))
  }

  #answer(looked) {
    for (const go of this.#asked.splice(0)) go({ looked })
  }

  /** What is wrong, for the settings page: the account's own problem comes first. */
  get problem() {
    const words = this.#o.account.status().problem ?? say(this.#why)
    return words && { ...words, ...(words.state === 'error' && this.#until ? { until: this.#until } : {}) }
  }

  // The feed's methods

  /** The address Jira sends this site's mails from, for as long as an issue can be opened for one; null when not. */
  get mailsFrom() {
    const { site, owner } = this.#o.account
    const { problem } = this
    return site && owner && (!problem || A_WHILE.includes(problem.why)) ? `jira@${site}` : null
  }

  describe() {
    const { mailsFrom } = this
    const { days, mentions, fullText } = this.#settings
    return {
      name: 'Jira',
      scope: `Issues you are assigned to, reported or watch${mentions ? ', and where you are mentioned' : ''}, last ${days} days`,
      gives: 'items',
      can: ['open', 'setRead', 'refresh', ...(fullText ? ['content'] : []), ...(mailsFrom ? ['openFor'] : [])],
      ...(mailsFrom ? { mailsFrom: [mailsFrom] } : {}),
    }
  }

  snapshot(args) {
    const after = args?.after
    if (after !== undefined && after !== null && typeof after !== 'string') throw this.#o.refusal('badParams', 'after is what a page gave as next')
    return this.#feed.page(after)
  }

  async setRead(args) {
    const { ids, read, until } = args ?? {}
    if (!Array.isArray(ids) || !ids.length || ids.length > MOST_IDS || !ids.every((i) => typeof i === 'string')) {
      throw this.#o.refusal('badParams', `ids are 1 to ${MOST_IDS} ids of items`)
    }
    if (typeof read !== 'boolean') throw this.#o.refusal('badParams', 'read is true or false')
    const end = until === undefined || until === null ? Infinity : feedTime(until)
    if (end === null) throw this.#o.refusal('badParams', 'until is a time in UTC')
    const refused = []
    const marks = new Map()
    for (const id of new Set(ids)) {
      const news = this.#box.get(id)?.news
      if (news?.at > end) refused.push({ id, reason: 'news', text: 'Something newer happened in it.' })
      else if (news) marks.set(id, read ? { at: news.at, when: this.#o.time.now() } : { at: news.at - 1, unread: true })
      else refused.push({ id, reason: 'notFound', text: 'It is not in the list any more.' })
    }
    if (!marks.size) return { done: [], refused }
    const kept = this.#marks.put(marks)
    // Shown before they are kept.
    this.#publish()
    try {
      await kept
      return { done: [...marks.keys()], refused }
    } catch {
      this.#publish()
      return { done: [], refused: [...refused, ...[...marks.keys()].map((id) => ({ id, reason: 'refused', text: 'agentloft could not keep the mark. Try once more.' }))] }
    }
  }

  /** What an issue says, for a program that sorts; `null` when it is not there, is another by now, or may not be given. */
  async content(args) {
    const { id, rev } = args ?? {}
    if (typeof id !== 'string' || typeof rev !== 'string') throw this.#o.refusal('badParams', 'id and rev are an item’s')
    const there = () => this.#settings.fullText && this.#box.get(id)?.news?.id === rev
    if (!there()) return null
    const now = this.#o.time.steady()
    this.#texts = this.#texts.filter((at) => now - at < MINUTE)
    if (this.#texts.length >= TEXTS_A_MINUTE) {
      throw this.#o.refusal('limited', `At most ${TEXTS_A_MINUTE} texts a minute.`, { retryMs: Math.ceil(this.#texts[0] + MINUTE - now) })
    }
    // One at a time, and nobody waits in line: a caller may be gone when its turn comes.
    if (this.#texting) throw this.#o.refusal('limited', 'One text is fetched at a time.', { retryMs: TEXT_AGAIN_MS })
    this.#texting = true
    this.#texts.push(now)
    let whole
    try {
      whole = await this.whole(id)
    } catch (e) {
      if (e?.kind === 'notFound' || e?.kind === 'cancelled') return null
      const reason = { auth: 'signedOut', scope: 'signedOut', busy: 'busy', network: 'offline' }[e?.kind] ?? 'refused'
      throw this.#o.refusal('unavailable', say(whyOf(e) ?? 'odd').short, { reason, ...(e?.retryMs ? { retryMs: e.retryMs } : {}) })
    } finally {
      this.#texting = false
    }
    // Switched off, or something new meanwhile.
    return there() ? { rev, ...partsOf(whole, { me: this.#o.account.me, base: this.#base(), news: this.#box.get(id).news }) } : null
  }

  // For an opened issue (issues.js)

  /** When what is known of an issue was last changed; undefined for one that is not among them. */
  updated(id) {
    return this.#box.get(id)?.updated
  }

  /** What the list says of an issue: { key, title, rev, read, seen, last }; undefined when it is not in it. `seen`: up to when; `last`: when
   *  the person read it, 0 when that is not known. */
  item(id) {
    const kept = this.#box.get(id)
    const item = kept && this.#itemOf(kept)
    const mark = this.#marks.of(id)
    return item ? { key: kept.key, title: kept.title, rev: item.rev, read: item.read, seen: seenOf(kept, mark, this.#marks.since), last: lastReadOf(kept, mark) } : undefined
  }

  /** What is known of the issue a key names, with news or without: { id, key, title }; undefined when it is not among those of the list. */
  named(name) {
    const kept = [...this.#box.values()].find((k) => k.key === name)
    return kept && { id: kept.id, key: kept.key, title: kept.title }
  }

  /** The number of the issue a key names: Jira says it, for the key may be one from before it moved. */
  async numberOf(name, { signal } = {}) {
    const known = this.named(name)
    if (known) return known.id
    const issue = await this.#o.account.ask('number', { name }, { kind: 'text', signal })
    if (!isId(issue?.id)) throw new JiraError('bad', 'Jira’s answer is no issue.')
    return issue.id
  }

  /**
   * An issue with its comments, the oldest first: { issue, comments, left }. `left`: how many older ones are not here. The list hears of
   * what is new in it.
   */
  whole(id, { signal } = {}) {
    const { account } = this.#o
    const owner = this.#owner
    const how = { kind: 'text', signal }
    return this.#alone(id, async () => {
      const issue = await account.ask('issue', { issue: id }, how)
      const { comments, total } = await this.#commentsOf(issue, how, MOST_COMMENTS)
      if (owner !== undefined && owner === this.#owner && this.#box.has(id)) {
        this.#take(issue, comments, this.#box.get(id).mentioned)
        this.#publish()
        void this.#save()
      }
      return { issue, comments, left: Math.max(0, total - comments.length) }
    })
  }

  attachment(id, how) {
    return this.#o.account.ask('attachment', { attachment: id }, { kind: 'text', ...how })
  }

  // Inside

  /** One read of an issue at a time, so that what was asked for first never comes last. */
  async #alone(id, read) {
    const mine = Promise.resolve(this.#reading.get(id)).catch(() => {}).then(read)
    this.#reading.set(id, mine)
    try {
      return await mine
    } finally {
      if (this.#reading.get(id) === mine) this.#reading.delete(id)
    }
  }

  #base() {
    const { site } = this.#o.account
    return site ? `https://${site}` : undefined
  }

  #from() {
    return this.#o.time.now() - this.#settings.days * DAY
  }

  #itemOf(kept) {
    return itemOf(kept, seenOf(kept, this.#marks.of(kept.id), this.#marks.since), this.#from())
  }

  /** What is read comes one by one, and the list is made anew for some together. */
  #publishSoon() {
    this.#soon ??= this.#o.time.after(SOON_MS, () => this.#publish())
  }

  #publish() {
    this.#soon?.()
    this.#soon = null
    this.#feed.set([...this.#box.values()].map((k) => this.#itemOf(k)).filter(Boolean))
    this.#o.shown()
  }

  #state() {
    const { problem } = this.#o.account.status()
    const words = problem ?? say(this.#why)
    const at = this.#at === null ? null : new Date(this.#at).toISOString()
    if (words) return { state: words.state, text: words.short, at, why: words.why, ...(words.state === 'error' && this.#until ? { until: this.#until } : {}) }
    if (this.#at === null) return { state: 'ok', text: 'Your issues are being read for the first time.', at }
    return { state: 'ok', text: this.#cut, at }
  }

  #stands() {
    this.#feed.tell(this.#state())
    const { mailsFrom } = this
    if (mailsFrom !== this.#tracked) {
      this.#tracked = mailsFrom
      this.#feed.sync()
    }
    this.#o.changed()
  }

  #forgetTimes() {
    for (const [id, k] of this.#box) this.#box.set(id, { ...k, updated: 0 })
  }

  async #run() {
    while (!this.#over) {
      let ms
      let read = true
      this.#busy = true
      try {
        ms = await this.#turn()
      } catch {
        // Only the storage: the marks could not be read, and without them all would be new.
        ms = 10_000
        read = false
      }
      this.#busy = false
      // One given up has another after it, at once.
      if (ms > 0) this.#answer(read && Boolean(this.#owner) && !this.#o.account.locked && this.#why === null)
      // A wait may end early: who waits looks at the clock.
      for (const end = this.#o.time.steady() + ms; !this.#over; ) {
        const left = end - this.#o.time.steady()
        if (left <= 0 || (await this.#latch.wait(left))) break
      }
    }
  }

  /** One look, or what comes before it. Answers how long until the next. */
  async #turn() {
    // Whatever it was woken for before now, this turn is it.
    this.#latch.rest()
    const { account, time } = this.#o
    const { owner } = account
    if (owner === undefined || account.locked) {
      await account.read()
      return account.owner === undefined || account.locked ? MINUTE : 0
    }
    if (owner !== this.#owner) await this.#prepare(owner)
    if (owner === null || account.owner !== owner) return account.owner === owner ? Infinity : 0
    this.#until = null
    let ms
    try {
      await this.#look(owner)
      if (account.owner !== owner) return 0
      this.#at = time.now()
      this.#why = null
      this.#failed = 0
      ms = this.#left.size ? MINUTE : this.#settings.minutes * MINUTE
    } catch (e) {
      if (account.owner !== owner || e?.kind === 'cancelled') return 0
      this.#why = whyOf(e) ?? 'odd'
      const words = say(this.#why)
      ms = e?.retryMs !== undefined ? e.retryMs + 1_000 : words.state === 'signedOut' || this.#why === 'refused' ? REFUSED_MS : Math.min(AGAIN_MS * 2 ** this.#failed++, 15 * MINUTE)
      this.#until = new Date(time.now() + ms).toISOString()
    }
    this.#publish()
    this.#stands()
    await this.#save()
    return ms
  }

  /** The list and the marks of another owner, or nobody's. */
  async #prepare(owner) {
    const kept = await this.#keep.load(owner)
    if (owner === null) await this.#marks.drop()
    else await this.#marks.load(owner)
    if (this.#o.account.owner !== owner) return
    this.#owner = owner
    this.#box = new Map((kept?.entries ?? []).map(broughtUp).filter((k) => isKept(k) && (this.#settings.mentions || !k.mentioned)).map((k) => [k.id, k]))
    this.#bad.clear()
    this.#old.clear()
    if (kept) {
      this.#at = Number.isSafeInteger(kept.head.at) ? kept.head.at : null
      this.#feed.after(kept.head.list)
      if (!(kept.head.days >= this.#settings.days)) this.#forgetTimes()
    }
    this.#publish()
    this.#stands()
  }

  #save() {
    const owner = this.#owner
    if (!owner) return Promise.resolve()
    const head = { owner, at: this.#at, list: this.#feed.list, days: this.#settings.days }
    return this.#aside(() => this.#keep.save(head, [...this.#box.values()], () => this.#owner === owner && this.#o.account.owner === owner))
  }

  async #look(owner) {
    const { account, time } = this.#o
    const { days, mentions } = this.#settings
    this.#looking = new AbortController()
    const { signal } = this.#looking
    /** After each wait: a look that is over, or of another account, changes nothing any more. */
    const still = () => {
      if (signal.aborted || account.owner !== owner || this.#owner !== owner) throw new JiraError('cancelled', 'The look is over.')
    }
    await account.meet({ anew: true })
    const own = await this.#search(`${OWN} AND updated >= -${days}d ${NEWEST}`, { most: MOST_OWN, signal })
    /** By id: { updated, mentioned }. */
    const there = new Map(own.found.map((i) => [i.id, { updated: i.updated, mentioned: false }]))
    let cut = own.cut ? `Only the ${MOST_OWN} issues that changed last are looked at.` : ''
    const projects = [...new Set(own.found.map((i) => i.project).filter(isId))].slice(0, PROJECTS)
    const old = new Set()
    if (mentions && projects.length) {
      const jql = `project in (${projects.join(', ')}) AND updated >= -${Math.min(days, DAYS_OTHERS)}d ${NEWEST}`
      const { found } = await this.#search(jql, { most: PAGES_OTHERS * 100, signal })
      for (const i of found.filter((x) => !there.has(x.id)).slice(0, MOST_OTHERS)) there.set(i.id, { updated: i.updated, mentioned: true })
      // One with a mention stays for as long as others do, also when it is older than what is looked through.
      const more = [...this.#box.values()].filter((k) => k.mentioned && k.news?.at >= this.#from() && !there.has(k.id)).sort((a, b) => b.news.at - a.news.at)
      // One over that is let go for good, also when one of the others turns out to be gone.
      if (more.length >= MOST_OLD) cut ||= `Of older issues where you are mentioned, only the newest ${MOST_OLD} are here.`
      const known = new Map(found.map((i) => [i.id, i.updated]))
      for (const { id, updated } of more.slice(0, MOST_OLD)) {
        there.set(id, { updated: known.get(id) ?? updated, mentioned: true })
        if (!known.has(id)) old.add(id)
      }
    }
    still()
    this.#cut = cut
    for (const map of [this.#box, this.#bad]) for (const id of map.keys()) if (!there.has(id)) map.delete(id)
    for (const id of this.#old.keys()) if (!old.has(id)) this.#old.delete(id)
    this.#publish()

    const now = time.steady()
    const wanted = [...there].filter(([id, { updated, mentioned }]) => {
      const [kept, bad] = [this.#box.get(id), this.#bad.get(id)]
      if (bad && bad.updated === updated && bad.due > now) return false
      // One no search finds may be deleted, or no longer the person's to see: that only reading it tells.
      if (old.has(id) && !(now - this.#old.get(id) < OLD_MS)) return true
      return !kept || kept.updated < updated || kept.mentioned !== mentioned || bad !== undefined
    })
    const later = (id, updated) => {
      const tries = (this.#bad.get(id)?.tries ?? 0) + 1
      this.#bad.set(id, { updated, tries, due: time.steady() + Math.min(AGAIN_MS * 2 ** tries, AGAIN_MAX_MS) })
    }
    /** How many could be read, and why the last of the others could not. */
    let good = 0
    let fault
    const read = async ([id, { updated, mentioned }]) => {
      const had = this.#box.get(id)
      try {
        await this.#alone(id, async () => {
          still()
          // The person opened it, and what came for them is here.
          if (this.#box.get(id) !== had) return
          const issue = await account.ask('issue', { issue: id }, { signal })
          const { comments } = await this.#commentsOf(issue, { signal }, 100)
          still()
          this.#take(issue, comments, mentioned)
        })
        good++
        // An answer may be older than what the search knows.
        if ((this.#box.get(id)?.updated ?? 0) < updated) later(id, updated)
        else this.#bad.delete(id)
        if (old.has(id)) this.#old.set(id, time.steady())
        this.#publishSoon()
      } catch (e) {
        const its = e instanceof JiraError && e.retryMs === undefined && (e.late || !['auth', 'scope', 'network', 'locked', 'cancelled', 'unsafe'].includes(e.kind))
        if (!its) throw e
        still()
        fault = e
        later(id, updated)
        if (e.kind === 'notFound' && this.#box.delete(id)) this.#publishSoon()
      }
    }
    const place = ([id]) => this.#left.get(id) ?? this.#left.size
    wanted.sort((a, b) => place(a) - place(b))
    // The first failure that is about all requests ends the look, and what is on its way. What is read by then stays.
    let end
    const over = now + READING_MS
    const work = async () => {
      while (!end && wanted.length && time.steady() < over) {
        await read(wanted.shift()).catch((e) => {
          end ??= e
          this.#looking.abort()
        })
      }
    }
    await Promise.all(Array.from({ length: AT_ONCE }, work))
    this.#left = new Map(wanted.map(([id], n) => [id, n]))
    if (end) throw end
    // All that time and nothing came: that is no fault of the issues.
    if (wanted.length && !good) throw fault
  }

  /** The issues a JQL finds, the newest first: { found: [{ id, updated, project }], cut }. */
  async #search(jql, { most, signal }) {
    const found = new Map()
    let page
    // Each page has at least one more issue, or it is the last: a search that never ends is ended.
    for (let n = 0; n < 20; n++) {
      const answer = await this.#o.account.ask('search', { jql, page }, { signal })
      const issues = Array.isArray(answer?.issues) ? answer.issues : null
      if (!issues) throw new JiraError('bad', 'Jira’s answer has no issues.')
      for (const i of issues) if (isId(i?.id)) found.set(i.id, { id: i.id, updated: timeOf(i.fields?.updated), project: i.fields?.project?.id })
      page = typeof answer.nextPageToken === 'string' && answer.nextPageToken ? answer.nextPageToken : undefined
      if (!page || found.size >= most) break
    }
    return { found: [...found.values()].slice(0, most), cut: found.size > most || page !== undefined }
  }

  /** The newest comments, the oldest first. An issue comes with some of its first ones, and with all of them when they are few. */
  async #commentsOf(issue, how, most) {
    const field = issue?.fields?.comment
    const first = Array.isArray(field?.comments) ? field.comments : []
    const total = Number.isInteger(field?.total) ? field.total : first.length
    let comments = first
    if (total > first.length) {
      const got = new Map()
      for (let from = 0; from < Math.min(total, most); from += 100) {
        const page = (await this.#o.account.ask('comments', { issue: issue.id, from }, how))?.comments
        if (!Array.isArray(page) || !page.length) break
        // One that comes meanwhile moves the others: none is here twice.
        for (const c of page) if (typeof c?.id === 'string') got.set(c.id, c)
      }
      comments = [...got.values()]
    }
    const sorted = comments.filter((c) => typeof c === 'object' && c !== null).sort((a, b) => timeOf(a.created) - timeOf(b.created))
    return { comments: sorted, total }
  }

  /** Keeps what was read of an issue, unless a later state of it is here: not all of Jira's servers know of a change at once. */
  #take(issue, comments, mentioned) {
    const kept = keptOf(issue, comments, { me: this.#o.account.me ?? '', from: this.#from(), mentioned })
    if (!kept) throw new JiraError('bad', 'Jira’s answer is no issue.')
    const had = this.#box.get(kept.id)
    if (!(had?.updated > kept.updated)) this.#box.set(kept.id, kept)
  }
}
