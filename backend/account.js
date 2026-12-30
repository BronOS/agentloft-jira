// Whose Jira it is: the address, the email and the token from the settings, which way the token is taken, and every request with it. No
// token is ever in what this says.
//
// There are two kinds of API tokens (testkit/jira answers as both). One without scopes is taken at the person's site. One with scopes is
// refused there with 401 and taken at Atlassian's gateway, below the site's cloud id. Which one it is nobody has to say: the first
// question goes to the site, and after a 401 to the gateway.

import { basic, call, isSite, JiraError } from './http.js'
import { clean } from './clean.js'
import { CEILING, lanes, Pace } from './limit.js'
import { say, whyOf } from './words.js'

const AT_ONCE = 4
const EMAIL = /^[^\s@\p{Cc}]{1,64}@[^\s@\p{Cc}]{1,190}$/u
/** When Jira says to wait and not how long: this, then twice as long each time. */
const HOLD_MS = 30_000
const HOLD_MAX_MS = 15 * 60_000

/** By site and email, so that a new token is still the same person, and nobody reads an address in the storage. */
async function ownerOf(site, email) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${site}\n${email.toLowerCase()}`)))
  return Array.from(bytes.subarray(0, 16), (b) => b.toString(16).padStart(2, '0')).join('')
}

export class Account {
  /** `undefined`: not known yet; `null`: not set up. */
  owner = undefined
  /** Which Jira: { host, email, auth }, or null. */
  #jira = null
  /** { id, name } of the person, once Jira has said it; and the cloud id of a token with scopes. */
  #who = null
  #cloud = null
  /** Why it cannot be used as it is set up. */
  #why = null
  /** What Jira said last about the token. */
  #failed = null
  #meeting = null
  #over = new AbortController()
  #lane = lanes(AT_ONCE)
  #tries = 0
  #line = Promise.resolve()
  #o

  /** @param {{ settings: { get: () => Promise<any>, secret: (key: string) => Promise<string | null> }, time: import('./limit.js').Time, changed: (what: { settings: boolean }) => void }} o `settings`: it is another sign-in */
  constructor(o) {
    this.#o = o
    this.pace = new Pace(o.time)
  }

  get site() {
    return this.#jira?.host ?? null
  }

  get me() {
    return this.#who?.id ?? null
  }

  /** The secret store could not be read, and nobody says when it opens. */
  get locked() {
    return this.#why === 'locked'
  }

  /** What the settings page shows. */
  status() {
    const why = this.#why ?? this.#failed
    return { state: this.#why ? 'off' : this.#who && !this.#failed ? 'signedIn' : this.#failed ? 'failed' : 'unknown', name: this.#who?.name ?? null, problem: say(why) }
  }

  /** Reads the settings again. Another site, email or token: what was known of the last one is gone. */
  read() {
    const done = this.#line.then(() => this.#read())
    this.#line = done.catch(() => {})
    return done
  }

  async #read() {
    let site, email, token
    let why = null
    try {
      const values = (await this.#o.settings.get()) ?? {}
      site = typeof values.site === 'string' ? values.site.trim().toLowerCase() : ''
      email = typeof values.email === 'string' ? values.email.trim() : ''
      token = ((await this.#o.settings.secret('token')) ?? '').trim()
    } catch {
      why = 'locked'
    }
    if (!why) {
      if (!site && !email && !token) why = 'empty'
      else if (!site) why = 'noSite'
      else if (!isSite(site)) why = 'badSite'
      else if (!email) why = 'noEmail'
      else if (!EMAIL.test(email)) why = 'badEmail'
      else if (!token) why = 'noToken'
    }
    const jira = why ? null : { host: site, email, auth: basic(email, token) }
    const same = jira ? JSON.stringify(jira) === JSON.stringify(this.#jira) : !this.#jira
    if (same && why === this.#why && (this.owner !== undefined || why === 'locked')) return
    if (!same) {
      this.#over.abort()
      this.#over = new AbortController()
      this.#who = this.#cloud = this.#failed = this.#meeting = null
      this.#tries = 0
    }
    this.#jira = jira
    this.#why = why
    // With the store locked nobody knows whose it is, and the list there is stays.
    if (why !== 'locked') this.owner = site && email && isSite(site) && EMAIL.test(email) && token ? await ownerOf(site, email) : null
    else if (this.owner === null) this.owner = undefined
    this.#o.changed({ settings: true })
  }

  /**
   * Asks Jira whose the token is, and so which way it is taken. Once for a sign-in; `anew` asks again. Rejects with a JiraError.
   * @returns {Promise<{ id: string, name: string }>}
   */
  meet({ anew = false } = {}) {
    if (this.#who && !this.#failed && !anew) return Promise.resolve(this.#who)
    if (this.#meeting) return this.#meeting
    const meeting = this.#meet().finally(() => {
      if (this.#meeting === meeting) this.#meeting = null
    })
    return (this.#meeting = meeting)
  }

  async #meet() {
    const { signal } = this.#over
    let me
    try {
      me = await this.#first(signal)
    } catch (e) {
      if (!signal.aborted && e?.kind !== 'cancelled') {
        this.#failed = whyOf(e)
        this.#o.changed({ settings: false })
      }
      throw e
    }
    if (signal.aborted) throw new JiraError('cancelled', 'The settings are others by now.')
    const known = this.#who && !this.#failed
    this.#who = me
    // A scope cannot be given to a token later: that stands until there is another one.
    if (this.#failed !== 'scope') this.#failed = null
    if (!known) this.#o.changed({ settings: false })
    return me
  }

  async #first(signal) {
    const who = (me) => {
      if (typeof me?.accountId !== 'string' || !me.accountId || me.accountId.length > 200) throw new JiraError('bad', 'Jira did not say whose token it is.')
      return { id: me.accountId, name: clean(me.displayName, 120) || 'your account' }
    }
    if (this.#cloud) return who(await this.#send('myself', {}, { signal, cloud: this.#cloud }))
    try {
      return who(await this.#send('myself', {}, { signal, cloud: null }))
    } catch (e) {
      if (e?.kind !== 'auth') throw e
      let cloud
      try {
        cloud = (await this.#send('tenant', {}, { signal, cloud: null }))?.cloudId
      } catch (other) {
        // The site has said no: that is the answer, unless there is no site or no answer yet.
        throw ['noSite', 'network', 'busy', 'cancelled'].includes(other?.kind) ? other : e
      }
      if (typeof cloud !== 'string' || !/^[A-Za-z0-9-]{1,64}$/.test(cloud)) throw e
      const me = who(await this.#send('myself', {}, { signal, cloud }))
      this.#cloud = cloud
      return me
    }
  }

  /**
   * One question to Jira with the person's token, at the pace of its kind.
   * @param {string} name @param {object} args @param {{ kind?: 'list' | 'text', signal?: AbortSignal, maxBytes?: number, timeoutMs?: number }} [o]
   */
  async ask(name, args, { kind = 'list', signal, ...more } = {}) {
    const over = this.#over.signal
    await this.meet()
    if (over.aborted) throw new JiraError('cancelled', 'The settings are others by now.')
    try {
      return await this.#send(name, args, { ...more, kind, signal: signal ? AbortSignal.any([signal, over]) : over, cloud: this.#cloud })
    } catch (e) {
      if (!over.aborted && (e?.kind === 'auth' || e?.kind === 'scope')) {
        this.#failed = whyOf(e)
        this.#o.changed({ settings: false })
      }
      throw e
    }
  }

  async #send(name, args, { kind = 'text', signal, cloud, ...more }) {
    if (!this.#jira) throw new JiraError(this.#why === 'locked' ? 'locked' : 'auth', 'Jira is not set up.')
    const { host, auth } = this.#jira
    const held = () => {
      const retryMs = this.pace.held()
      if (retryMs) throw new JiraError('busy', 'Jira asks to wait.', { retryMs })
    }
    held()
    try {
      await this.pace.room(1, CEILING[kind], signal)
    } catch {
      throw new JiraError('cancelled', 'The request was given up.')
    }
    return await this.#lane(async () => {
      held()
      try {
        const answer = await call(name, args, { host, auth, cloud, signal, ...more })
        this.#tries = 0
        return answer
      } catch (e) {
        // A limit is about all requests; a fault of Jira's may be about this one.
        if (e?.kind === 'busy' && (e.status === 429 || e.retryMs !== undefined)) {
          const ms = Math.max(e.retryMs ?? Math.min(HOLD_MS * 2 ** this.#tries++, HOLD_MAX_MS), 1_000)
          e.retryMs = ms
          this.pace.hold(ms)
        }
        throw e
      }
    })
  }
}
