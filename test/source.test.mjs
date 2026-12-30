// The list over the stand-in Jira, as a reader of the feed sees it: what is in it, what is unread, what is asked of Jira and how often,
// and what is said when it does not answer.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Jira } from '../testkit/jira/jira.js'
import { change, comment, doc, issue, LENA, MAREK, mention, p, SAM } from '../testkit/jira/issues.js'
import { DAY, gate, MINUTE, START, world } from './world.mjs'

const c = (...a) => comment(START, ...a)
const i = (n, o) => issue(START, n, o)
const HOUR = 60
/** One with a comment of Marek's `ago` minutes before. */
const said = (n, ago = 30, o = {}) => i(n, { ...o, comments: [c(MAREK, ago, `Comment on ${n}`)] })
const begin = (issues, o = {}) => world({ ...o, jira: new Jira({ issues, ...o.jira }) }).begin()
/** Somebody comments now. */
const say = (w, n, words = 'New', by = MAREK) => {
  const at = w.jira.issues.find((x) => x.key === `HARB-${n}`)
  const made = comment(w.clock.now(), by, 0, words)
  at.comments.push(made)
  at.fields.updated = made.created
  return made
}
const keys = (w) => w.list().map((x) => x.from.name).sort()
const unread = (w) => w.list().filter((x) => !x.read).map((x) => x.from.name).sort()

test('the issues with news from others: assigned, reported, watched and mentioned; nothing else', async () => {
  const w = await begin([
    said(1),
    said(2, 30, { assignee: MAREK, reporter: SAM }),
    said(3, 30, { assignee: null, watched: true }),
    i(4, { assignee: MAREK, comments: [c(LENA, 30, doc(p(mention(SAM), ' look')))] }),
    said(5, 30, { assignee: MAREK }),
    i(6, { comments: [c(SAM, 10, 'mine')] }),
    said(7, 20 * 1440),
  ])
  assert.deepEqual(keys(w), ['HARB-1', 'HARB-2', 'HARB-3', 'HARB-4'])
  assert.equal(w.item('10004').mentionsMe, true)
  assert.equal(w.item('10001').mentionsMe, undefined)
  assert.equal(w.state().state, 'ok')
  assert.ok(w.asked.every((a) => a.auth))
  assert.deepEqual(w.reader.broken, [])
})

test('the first look is no flood: what is older than a day counts as seen, and that day stands over a restart', async () => {
  const w = await begin([said(1, 2 * HOUR), said(2, 23 * HOUR), said(3, 25 * HOUR), said(4, 9 * 1440)])
  assert.deepEqual([keys(w).length, unread(w)], [4, ['HARB-1', 'HARB-2']])
  await w.pass(DAY)
  const next = await w.again().begin()
  assert.deepEqual(unread(next), ['HARB-1', 'HARB-2'], 'what was unread stays so')
})

test('what somebody else does makes it unread again with another rev; the person’s own act does not, and counts as seen', async () => {
  const w = await begin([said(1)])
  const { rev } = w.item('10001')
  assert.deepEqual(await w.source.setRead({ ids: ['10001'], read: true }), { done: ['10001'], refused: [] })
  await w.settle()
  assert.equal(w.item('10001').read, true)
  await w.pass(MINUTE)
  say(w, 1, 'And another')
  await w.pass(3 * MINUTE)
  assert.deepEqual([w.item('10001').read, w.item('10001').rev === rev, w.item('10001').preview], [false, false, 'Marek Novak commented: And another'])
  const { rev: second } = w.item('10001')
  say(w, 1, 'My answer', SAM)
  await w.pass(3 * MINUTE)
  assert.deepEqual([w.item('10001').read, w.item('10001').rev], [true, second])
})

test('marks: unread stands also after the person’s own answer, over a restart, and Jira hears of none', async () => {
  const w = await begin([i(1, { comments: [c(MAREK, 60, 'one'), c(SAM, 30, 'mine')] }), said(2)])
  assert.deepEqual(unread(w), ['HARB-2'])
  const asked = w.asked.length
  await w.source.setRead({ ids: ['10001'], read: false })
  await w.source.setRead({ ids: ['10002'], read: true })
  await w.settle()
  assert.deepEqual([unread(w), w.asked.length], [['HARB-1'], asked])
  const next = await w.again().begin()
  assert.deepEqual(unread(next), ['HARB-1'])
})

test('a mark is shown before it is kept, and goes back when it cannot be', async () => {
  const w = await begin([said(1)])
  const hold = gate()
  const { set } = w.store
  w.store.set = async (k, v) => (k === 'marks' ? (await hold, Promise.reject(new Error('full'))) : set(k, v))
  const marking = w.source.setRead({ ids: ['10001', '999', 'x'], read: true })
  await w.settle()
  assert.equal(w.item('10001').read, true)
  hold.open()
  const { done, refused } = await marking
  await w.settle()
  assert.deepEqual([done, refused.map((r) => [r.id, r.reason]).sort()], [[], [['10001', 'refused'], ['999', 'notFound'], ['x', 'notFound']]])
  assert.equal(w.item('10001').read, false)
  for (const bad of [{}, { ids: [], read: true }, { ids: ['1'] }, { ids: 'x', read: true }, { ids: Array(101).fill('1'), read: true }, null]) await assert.rejects(w.source.setRead(bad), { code: 'badParams' })
})

test('only what changed is read again, and a search that lags costs nothing', async () => {
  const w = await begin([said(1), said(2), said(3)])
  assert.equal(w.count('issue'), 3)
  await w.pass(30 * MINUTE)
  assert.deepEqual([w.count('issue'), w.count('search'), w.count('myself')], [3, 22, 11])
  const was = w.jira.issues[1].fields.updated
  say(w, 2)
  w.jira.lag = { 10002: was }
  await w.pass(3 * MINUTE)
  assert.equal(w.count('issue'), 3)
  w.jira.lag = {}
  await w.pass(3 * MINUTE)
  assert.deepEqual([w.count('issue'), w.item('10002').preview], [4, 'Marek Novak commented: New'])
  const next = await w.again().begin()
  assert.deepEqual([next.count('issue'), keys(next).length], [0, 3], 'nor after a restart')
})

test('an issue with many comments is read by its newest ones', async () => {
  const w = await begin([i(1, { comments: [...Array.from({ length: 150 }, (_, n) => c(LENA, 5_000 - n, `old ${n}`)), c(MAREK, 5, 'the newest')] })])
  assert.equal(w.item('10001').preview, 'Marek Novak commented: the newest')
  assert.deepEqual([w.count('issue'), w.count('comments')], [1, 1])
})

test('at most four requests at once, 120 a minute, and the list grows while it is read', async () => {
  const w = world({ jira: new Jira({ issues: Array.from({ length: 200 }, (_, n) => said(n + 1, n + 1)) }) })
  let [now, most] = [0, 0]
  w.before = async () => {
    most = Math.max(most, ++now)
    await new Promise(setImmediate)
    now--
  }
  await w.begin()
  assert.ok(w.list().length > 80 && w.list().length < 120, String(w.list().length))
  assert.match(w.state().text, /first time/)
  await w.pass(2 * MINUTE)
  assert.equal(w.list().length, 200)
  assert.equal(most, 4)
  for (const { at } of w.asked) assert.ok(w.asked.filter((a) => a.at >= at && a.at < at + MINUTE).length <= 120)
})

test('Jira says to wait: nothing is asked until then, the list stays, and it goes on by itself', async () => {
  const w = await begin([said(1)])
  say(w, 1)
  w.jira.limit = { status: 429, headers: { 'retry-after': '600' } }
  await w.pass(3 * MINUTE)
  const asked = w.asked.length
  const state = w.state()
  assert.deepEqual([state.state, state.why, w.list().length], ['error', 'wait', 1])
  assert.ok(Date.parse(state.until) - w.clock.now() > 9 * MINUTE)
  // Neither a press nor an opened issue asks sooner.
  w.source.again()
  await assert.rejects(w.source.content({ id: '10001', rev: w.item('10001').rev }), { code: 'unavailable', reason: 'busy' })
  await w.pass(9 * MINUTE)
  assert.equal(w.asked.length, asked)
  w.jira.limit = null
  await w.pass(3 * MINUTE)
  assert.deepEqual([w.state().state, w.item('10001').preview], ['ok', 'Marek Novak commented: New'])
})

test('a limit in the middle of the first look: what is read stays, and the rest comes after the wait', async () => {
  const w = world({ jira: new Jira({ issues: Array.from({ length: 40 }, (_, n) => said(n + 1, n + 1)) }) })
  w.before = async ({ name }) => {
    if (name === 'issue' && w.count('issue') === 15) return { status: 429, headers: { 'retry-after': '120' }, body: '{}' }
  }
  await w.begin()
  assert.ok(w.list().length >= 11 && w.list().length < 20, String(w.list().length))
  assert.ok(w.count('issue') < 20)
  await w.pass(3 * MINUTE)
  assert.equal(w.list().length, 40)
  assert.ok(w.count('issue') < 60, 'none is read twice')
})

test('no time is said: the waits grow', async () => {
  const w = await begin([said(1)])
  w.jira.limit = { status: 429, headers: {} }
  await w.pass(3 * MINUTE)
  const from = w.asked.length
  await w.pass(30 * MINUTE)
  assert.ok(w.asked.length - from <= 7, String(w.asked.length - from))
})

test('out of reach: said, the list stays also over a restart, and it is tried again', async () => {
  const w = await begin([said(1)])
  w.before = async () => { throw new TypeError('x') }
  await w.pass(3 * MINUTE)
  assert.deepEqual([w.state().state, w.state().why, keys(w)], ['error', 'network', ['HARB-1']])
  const next = w.again()
  next.before = w.before
  await next.begin()
  assert.deepEqual([next.state().why, keys(next)], ['network', ['HARB-1']])
  assert.ok(next.state().at)
  next.before = async () => {}
  await next.pass(5 * MINUTE)
  assert.equal(next.state().state, 'ok')
})

test('one issue that cannot be read costs that one alone, and is not asked for all the time', async () => {
  const w = await begin([said(1), said(2), said(3)], { jira: { broken: { 10002: 500, 10003: 404 } } })
  assert.deepEqual([keys(w), w.state().state], [['HARB-1'], 'ok'])
  const from = w.count('issue')
  await w.pass(60 * MINUTE)
  assert.ok(w.count('issue') - from <= 12, String(w.count('issue') - from))
  w.jira.broken = {}
  await w.pass(70 * MINUTE)
  assert.equal(keys(w).length, 3)
})

test('one that is no longer the person’s leaves the list', async () => {
  const w = await begin([said(1), said(2)])
  Object.assign(w.jira.issues[0].fields, { assignee: MAREK })
  await w.pass(3 * MINUTE)
  assert.deepEqual(keys(w), ['HARB-2'])
})

test('mentions elsewhere are only looked for when the person wants it', async () => {
  const w = await begin([said(1), i(4, { assignee: MAREK, comments: [c(LENA, 30, doc(p(mention(SAM))))] })], { values: { mentions: false } })
  assert.deepEqual([keys(w), w.count('search')], [['HARB-1'], 1])
  await w.set({ mentions: true })
  await w.pass(MINUTE)
  assert.deepEqual(keys(w), ['HARB-1', 'HARB-4'])
  assert.match(w.source.describe().scope, /mentioned, last 14 days/)
})

test('further back: the older news comes, as seen; less far, it goes at once', async () => {
  const w = await begin([said(1), said(2, 20 * 1440)])
  assert.deepEqual(keys(w), ['HARB-1'])
  await w.set({ days: '30' })
  await w.pass(MINUTE)
  assert.deepEqual([keys(w), unread(w)], [['HARB-1', 'HARB-2'], ['HARB-1']])
  await w.set({ days: '7' })
  assert.deepEqual(keys(w), ['HARB-1'])
})

test('whole texts: what the person sees, for the rev they are of, at most 20 a minute, and only when it is allowed', async () => {
  const w = await begin([i(1, { description: 'The checkout answers twice.', comments: [c(SAM, 60, 'mine'), c(MAREK, 30, 'Logs attached.')] })])
  const { rev } = w.item('10001')
  const got = await w.source.content({ id: '10001', rev })
  assert.deepEqual([got.rev, got.parts.map((x) => [x.from, x.mine, x.text])], [rev, [['Lena Fischer', false, 'The checkout answers twice.'], ['Sam Wells', true, 'mine'], ['Marek Novak', false, 'Logs attached.']]])
  assert.equal(await w.source.content({ id: '10001', rev: 'c1' }), null)
  assert.equal(await w.source.content({ id: '9', rev }), null)
  await assert.rejects(w.source.content({ id: '10001' }), { code: 'badParams' })
  // Something new came: the text is another one's.
  say(w, 1)
  assert.equal(await w.source.content({ id: '10001', rev }), null)
  await w.settle()
  const now = w.item('10001').rev
  for (let n = 0; n < 18; n++) assert.ok(await w.source.content({ id: '10001', rev: now }))
  await assert.rejects(w.source.content({ id: '10001', rev: now }), (e) => e.code === 'limited' && e.retryMs > 0)
  await w.set({ fullText: false })
  assert.equal(await w.source.content({ id: '10001', rev: now }), null)
  assert.deepEqual(w.source.describe().can, ['open', 'setRead'])
})

test('nothing of an issue is kept but its item: no other text, no address, no token', async () => {
  const w = await begin([i(1, { description: 'SECRET PLAN', comments: [c(LENA, 60, 'OLDER WORDS'), c(MAREK, 30, 'the newest')] })])
  await w.pass(MINUTE)
  const all = [...w.store.data].flat().join('\n')
  assert.match(all, /the newest/)
  for (const no of ['SECRET PLAN', 'OLDER WORDS', w.jira.email, w.jira.host, w.jira.classic]) assert.ok(!all.includes(no), no)
  assert.deepEqual(w.warned, [])
})

test('over 300 issues: the newest, and it says so', async () => {
  const w = await begin(Array.from({ length: 330 }, (_, n) => said(n + 1, n + 1)))
  await w.pass(5 * MINUTE)
  assert.deepEqual([w.list().length, w.state()], [300, { ...w.state(), state: 'ok', text: 'Only the 300 issues that changed last are looked at.' }])
})

test('the marks cannot be read at the start: nothing is shown as new or written over, and it goes on when they can', async () => {
  const w = await begin([said(1)])
  await w.source.setRead({ ids: ['10001'], read: true })
  await w.settle()
  const next = w.again()
  let broken = true
  next.store.fail = (op, key) => {
    if (broken && op === 'get' && key === 'marks') throw new Error('busy')
  }
  await next.begin()
  assert.deepEqual(unread(next), [])
  broken = false
  await next.pass(MINUTE)
  assert.deepEqual([keys(next), unread(next)], [['HARB-1'], []])
})

test('a change by nobody known, and an answer that is no list', async () => {
  const w = await begin([i(1, { changes: [change(START, undefined, 5, { status: ['To do', 'Done'] })] })])
  assert.equal(w.item('10001').preview, 'Somebody changed the status to Done')
  w.before = async ({ name }) => (name === 'search' ? { status: 200, headers: {}, body: '{"issues":7}' } : undefined)
  await w.pass(3 * MINUTE)
  assert.deepEqual([w.state().why, w.list().length], ['odd', 1])
})
