// The whole source on this computer: the plugin's account, list, opened issues and feed as they are, over the stand-in Jira
// (testkit/jira/jira.js), with a clock the test moves and a reader that follows as Inbox does (agentloft's testkit/inbox-feed/reader.js).
import { load } from '../testkit/agentloft.mjs'
import { Jira, responseOf } from '../testkit/jira/jira.js'
import { Account } from '../backend/account.js'
import { Issues, keyOf } from '../backend/issues.js'
import { Source } from '../backend/source.js'

const { Reader } = await load('testkit/inbox-feed/reader.js')

export const START = Date.parse('2026-12-28T12:00:00Z')
export const MINUTE = 60_000
export const DAY = 86_400_000

/** A clock that stands still until a test moves it. */
export class Clock {
  wall = START
  run = 0
  timers = new Set()
  now = () => this.wall
  steady = () => this.run
  after(ms, then) {
    const timer = { at: this.run + ms, then }
    this.timers.add(timer)
    return () => this.timers.delete(timer)
  }
  /** Goes to the next timer, but no further than `end`. Answers whether there was one. */
  next(end) {
    const timer = [...this.timers].filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0]
    const to = timer?.at ?? end
    this.wall += Math.max(to - this.run, 0)
    this.run = Math.max(to, this.run)
    if (timer) this.timers.delete(timer)
    timer?.then()
    return Boolean(timer)
  }
}

/** `ctx.storage.app`, in memory: copies in and out, 1 MiB a value. `fail(op, key)` throws where a test wants it. */
export class Store {
  data = new Map()
  did = []
  fail = () => {}
  async #do(op, key, work) {
    this.did.push(`${op} ${key}`)
    this.fail(op, key)
    return work()
  }
  get = (k) => this.#do('get', k, () => (this.data.has(k) ? { value: JSON.parse(this.data.get(k)), revision: 1 } : null))
  set = (k, v) =>
    this.#do('set', k, () => {
      const json = JSON.stringify(v)
      if (new TextEncoder().encode(json).length > 1_048_576) throw new Error('tooLarge')
      this.data.set(k, json)
    })
  delete = (k) => this.#do('delete', k, () => void this.data.delete(k))
  list = ({ prefix = '' } = {}) => this.#do('list', prefix, () => ({ keys: [...this.data.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }))
}

/** By host and by cloud id, so what an earlier test left running stays in its own. */
const worlds = new Map()
globalThis.fetch = (url, init) => {
  const u = new URL(url)
  const w = worlds.get(u.host) ?? worlds.get(u.pathname.split('/')[3])
  if (!w) throw new TypeError(`nobody at ${u.host}`)
  return w(url, init)
}

let count = 0
/** @param {{ jira?: Jira, values?: object, token?: string | null, store?: Store, clock?: Clock }} [o] */
export function world({ jira = new Jira(), values = {}, token, store = new Store(), clock = new Clock() } = {}) {
  if (jira.host === 'harbor.atlassian.net') Object.assign(jira, { host: `harbor-${++count}.atlassian.net`, cloud: `cloud-${count}` })
  jira.now = clock.now
  const w = {
    jira,
    store,
    clock,
    /** Requests that went out: { name, id, auth, at, url }. */
    asked: [],
    /** Before Jira answers: a test waits there, throws, or answers itself. */
    before: async () => {},
    events: [],
    warned: [],
    labels: new Map(),
    /** What main.ts knows: numbers by key, what was told of them, and the mail of a view by its placement. */
    numbers: new Map(),
    numbered: [],
    mails: new Map(),
    values: { site: jira.host, email: jira.email, days: '14', minutes: 3, mentions: true, fullText: true, ...values },
    token: token === undefined ? jira.classic : token,
    locked: false,
  }
  const answer = async (url, init) => {
    const u = new URL(url)
    const [, name, id, more] = /\/(tenant_info|myself|search\/jql|issue|content|file)(?:\/f?(\d+|[A-Z][A-Z0-9_]*-\d+))?(\/comment)?/.exec(u.pathname) ?? []
    const call = { name: more ? 'comments' : name === 'issue' && /\D/.test(id) ? 'number' : name.replace('/jql', ''), id, auth: Boolean(init.headers.authorization), at: clock.run, url, host: u.host, jql: u.searchParams.get('jql') }
    w.asked.push(call)
    // A request that is given up is over at once, whatever a test still holds.
    const over = new Promise((_, no) => init.signal?.addEventListener('abort', () => no(init.signal.reason), { once: true }))
    const instead = await Promise.race([w.before(call, init), over])
    init.signal?.throwIfAborted()
    return responseOf(instead ?? jira.answer(url, init))
  }
  worlds.set(jira.host, answer)
  worlds.set(jira.cloud, answer)
  worlds.set('api.media.atlassian.com', answer)

  w.account = new Account({
    settings: {
      get: async () => w.values,
      secret: async () => {
        if (w.locked) throw Object.assign(new Error('locked'), { reason: 'locked' })
        return w.token
      },
    },
    time: clock,
    changed: (what) => {
      w.source.accountChanged(what)
      if (what.settings) w.issues.accountChanged()
      else w.issues.problemChanged()
    },
  })
  w.issues = new Issues({
    account: w.account,
    source: () => w.source,
    time: clock,
    put: async (bytes, type) => ({ $blob: `${type}/${bytes.length}` }),
    label: (placement, state) => void w.labels.set(placement, state),
    numberOf: (name) => w.numbers.get(name),
    numbered: (key, issue) => void w.numbered.push([key, issue]),
    mail: (placement) => w.mails.get(placement) ?? null,
  })
  w.source = new Source({
    account: w.account,
    storage: store,
    emit: async (project, event, data) => {
      const copy = JSON.parse(JSON.stringify(data))
      w.events.push({ project, event, data: copy })
      w.reader.event(event, copy)
    },
    time: clock,
    warn: (what) => w.warned.push(what),
    changed: () => {},
    shown: () => w.issues.shown(),
    refusal: (code, message, more = {}) => Object.assign(new Error(message), { code, ...more }),
  })
  w.reader = new Reader(async (_, args) => JSON.parse(JSON.stringify(w.source.snapshot(args))))
  /** Until nothing moves any more without the clock. */
  w.settle = async () => {
    for (let still = 0, was = ''; still < 5; ) {
      for (let n = 0; n < 5; n++) await new Promise(setImmediate)
      const now = [w.asked.length, store.did.length, w.events.length, clock.timers.size].join()
      still = now === was ? still + 1 : 0
      was = now
    }
  }
  w.pass = async (ms) => {
    const end = clock.run + ms
    await w.settle()
    while (clock.next(end)) await w.settle()
    await w.settle()
  }
  /** The person saves something in the settings. */
  w.set = async (more, secret) => {
    Object.assign(w.values, more)
    if (secret !== undefined) w.token = secret
    w.source.settings(w.values)
    await w.account.read()
    await w.settle()
  }
  w.begin = async () => {
    w.source.settings(w.values)
    await w.account.read()
    w.source.start()
    w.source.projects(['p1'])
    await w.settle()
    // The first answer may wait for its second.
    await w.pass(1_000)
    return w
  }
  /** The same computer after a stop. */
  w.again = () => {
    w.source.stop()
    const next = new Clock()
    next.wall = clock.wall
    return world({ jira, store, values: w.values, token: w.token, clock: next })
  }
  /** A window that shows an issue, with what it was told. It draws at once what it is told, unless it is `slow`. */
  w.page = (id, { instance = `i${++count}`, placement = instance, slow = false } = {}) => {
    const page = { instance, placement, slow, from: { client: 7 }, told: [], key: w.key(id) }
    page.draw = (head = page.head()) => head.state === 'ready' && w.issues.drawn(instance, head.version)
    page.post = async (m) => {
      page.told.push(JSON.parse(JSON.stringify(m)))
      if (m.head && !page.slow) page.draw()
    }
    page.mark = () => w.issues.mark(page.key, { placement, client: 7 })
    page.first = JSON.parse(JSON.stringify(w.issues.hello(page, page.key)))
    if (!slow) page.draw(page.first)
    page.head = () => page.told.findLast((m) => m.head)?.head ?? page.first
    return page
  }
  /** What its views, pages and buttons call an issue of the account there is now. */
  w.key = (id) => keyOf(w.account.owner, id)
  w.names = () => w.asked.map((a) => a.name)
  w.count = (name) => w.asked.filter((a) => a.name === name).length
  w.item = (id) => w.reader.items.get(id)
  w.list = () => [...w.reader.items.values()]
  w.state = () => w.source.snapshot({}).state
  return w
}

/** A gate: `await gate` waits until `gate.open()`. */
export function gate() {
  let open
  const g = new Promise((go) => (open = go))
  return Object.assign(g, { open })
}
