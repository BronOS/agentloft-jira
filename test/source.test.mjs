// The list over the stand-in Jira, as a reader of the feed sees it: what is in it, what is unread, what is asked of Jira and how often,
// and what is said when it does not answer.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { JiraError } from '../backend/http.js'
import { Jira } from '../testkit/jira/jira.js'
import { change, comment, doc, issue, LENA, MAREK, mention, p, SAM, stamp } from '../testkit/jira/issues.js'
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

test('a list that 1.1 kept is there at once, and is read again to know whose the issues are', async () => {
  const w = await begin([said(1), said(2)])
  for (const [k, v] of w.store.data) {
    // As 1.1 wrote it: the same, without `assigned`.
    const text = typeof v === 'string' ? v : JSON.stringify(v)
    const old = text.replace(/\\?"assigned\\?":(true|false),/g, '')
    w.store.data.set(k, typeof v === 'string' ? old : JSON.parse(old))
  }
  assert.ok(![...w.store.data].flat().some((v) => /assigned\\?":/.test(typeof v === 'string' ? v : JSON.stringify(v))))
  const next = await w.again().begin()
  assert.deepEqual(keys(next), keys(w))
  assert.ok(next.list().every((x) => x.labels.includes('Assigned to you')))
  assert.equal(next.count('issue'), 2)
  assert.equal((await next.again().begin()).count('issue'), 0, 'once')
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
  assert.deepEqual([got.rev, got.parts.map((x) => [x.from, x.mine, x.text])], [rev, [[undefined, undefined, 'The checkout answers twice.'], ['Sam Wells', true, 'mine'], ['Marek Novak', false, 'Logs attached.']]])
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
  assert.deepEqual(w.source.describe().can, ['open', 'setRead', 'refresh', 'openFor'])
})

test('the address of its mails: while an issue can be opened for one, and readers hear when that changes', async () => {
  const w = await begin([said(1)])
  const tracks = () => (({ can, mailsFrom }) => [can.includes('openFor'), mailsFrom])(w.source.describe())
  const yes = [true, [`jira@${w.jira.host}`]]
  assert.deepEqual([tracks(), w.source.snapshot({}).items[0].key], [yes, 'HARB-1'])
  // Away for a while: an issue still opens, and comes by itself.
  w.before = async () => {
    throw new TypeError('x')
  }
  await w.pass(3 * MINUTE)
  assert.deepEqual([w.source.snapshot({}).state.state, tracks()], ['error', yes])
  w.before = async () => {}
  for (const [secret, want] of [['WRONG', [false, undefined]], [w.jira.classic, yes], [null, [false, undefined]]]) {
    const from = w.events.length
    await w.set({}, secret)
    await w.pass(1_000)
    assert.deepEqual(tracks(), want, String(secret))
    assert.ok(w.events.slice(from).some((e) => e.event === 'sync'))
  }
})

test('a mark up to a time: what is newer than the mail stays as it is, both ways', async () => {
  const w = await begin([said(1, 30)])
  const mark = (read, ago) => w.source.setRead({ ids: ['10001'], read, until: new Date(START - ago * MINUTE).toISOString() })
  const news = [{ id: '10001', reason: 'news', text: 'Something newer happened in it.' }]
  assert.deepEqual([await mark(true, 40), w.item('10001').read], [{ done: [], refused: news }, false])
  assert.deepEqual((await mark(true, 30)).done, ['10001'])
  assert.equal(w.item('10001').read, true)
  assert.deepEqual([(await mark(false, 40)).refused, w.item('10001').read], [news, true])
  assert.deepEqual((await mark(false, 20)).done, ['10001'])
  assert.equal(w.item('10001').read, false)
  for (const until of ['x', 7, '2026-12-30']) await assert.rejects(w.source.setRead({ ids: ['10001'], read: true, until }), { code: 'badParams' })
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

test('two marks on one issue that both cannot be kept leave what was there', async () => {
  const w = await begin([said(1)])
  const hold = gate()
  w.store.set = async () => (await hold, Promise.reject(new Error('full')))
  const marks = [w.source.setRead({ ids: ['10001'], read: true }), w.source.setRead({ ids: ['10001'], read: false })]
  await w.settle()
  hold.open()
  assert.deepEqual((await Promise.all(marks)).map((r) => r.refused.length), [1, 1])
  await w.settle()
  assert.equal(w.item('10001').read, false)
  await w.source.setRead({ ids: ['10001'], read: true })
  assert.equal(w.source.item('10001').read, false, 'nor does the third')
})

test('a mark that could not be kept is not kept along with the next one', async () => {
  const w = await begin([said(1), said(2)])
  const [first, second] = [gate(), gate()]
  const { set } = w.store
  let n = 0
  w.store.set = async (k, v) => {
    if (k !== 'marks') return set(k, v)
    if (++n === 1) return await first, Promise.reject(new Error('full'))
    const copy = structuredClone(v)
    await second
    return set(k, copy)
  }
  const [x, y] = ['10001', '10002'].map((id) => w.source.setRead({ ids: [id], read: true }))
  await w.settle()
  first.open()
  assert.equal((await x).refused.length, 1)
  second.open()
  assert.deepEqual((await y).done, ['10002'])
  w.store.set = set
  assert.deepEqual(unread(await w.again().begin()), ['HARB-1'])
})

test('of more marks than there is room for, the one just made is kept', async () => {
  const w = await begin([said(1)])
  const { value } = await w.store.get('marks')
  const by = { 10001: [START - DAY], ...Object.fromEntries(Array.from({ length: 3_000 }, (_, n) => [20_000 + n, [START]])) }
  await w.store.set('marks', { ...value, by })
  const next = await w.again().begin()
  assert.deepEqual((await next.source.setRead({ ids: ['10001'], read: true })).done, ['10001'])
  assert.deepEqual(unread(await next.again().begin()), [])
})

/** What Jira says of an issue now, for a later answer. */
const answerOf = (w, id) => {
  const { url } = w.asked.findLast((a) => a.name === 'issue' && a.id === id)
  return w.jira.answer(url, { headers: { authorization: `Basic ${btoa(`${w.jira.email}:${w.jira.classic}`)}` } })
}

test('a look that is slow puts no older state over what was read meanwhile', async () => {
  const w = await begin([said(1)])
  const old = answerOf(w, '10001')
  await w.pass(MINUTE)
  say(w, 1, 'The newer one')
  const hold = gate()
  let first = true
  w.before = async ({ name }) => {
    if (name !== 'issue' || !first) return
    first = false
    await hold
    return old
  }
  await w.pass(3 * MINUTE)
  const whole = w.source.whole('10001')
  await w.settle()
  hold.open()
  await whole
  await w.pass(MINUTE)
  assert.equal(w.item('10001').preview, 'Marek Novak commented: The newer one')
})

test('one read of an issue at a time: the comments that were asked for first do not come last', async () => {
  const w = await begin([i(1, { comments: [c(LENA, 50, 'one'), c(LENA, 40, 'two')] })], { jira: { embed: 1 } })
  await w.pass(MINUTE)
  say(w, 1, 'The newer one')
  const { url } = w.asked.findLast((a) => a.name === 'comments')
  const old = w.jira.answer(url, { headers: { authorization: `Basic ${btoa(`${w.jira.email}:${w.jira.classic}`)}` } })
  const hold = gate()
  let first = true
  w.before = async ({ name }) => {
    if (name !== 'comments' || !first) return
    first = false
    await hold
    return old
  }
  await w.pass(3 * MINUTE)
  // In the same moment, so the issue's own time says nothing.
  w.jira.issues[0].comments.push(comment(w.clock.now(), MAREK, 0, 'The newest one'))
  const whole = w.source.whole('10001')
  await w.settle()
  hold.open()
  await whole
  await w.pass(1_000)
  assert.equal(w.item('10001').preview, 'Marek Novak commented: The newest one')
})

test('a look takes what an opened issue brings, and does not ask for it again', async () => {
  const w = await begin([said(1)])
  await w.pass(MINUTE)
  say(w, 1, 'The newer one')
  const hold = gate()
  w.before = async ({ name }) => (name === 'issue' ? hold : undefined)
  const from = w.count('issue')
  const whole = w.source.whole('10001')
  await w.pass(3 * MINUTE)
  hold.open()
  await whole
  await w.pass(MINUTE)
  assert.deepEqual([w.count('issue') - from, w.item('10001').preview], [1, 'Marek Novak commented: The newer one'])
})

test('an issue whose answer is older than the search is read once more', async () => {
  const w = await begin([said(1)])
  const old = answerOf(w, '10001')
  await w.pass(MINUTE)
  say(w, 1, 'The newer one')
  let times = 0
  w.before = async ({ name }) => (name === 'issue' && ++times === 1 ? old : undefined)
  await w.pass(9 * MINUTE)
  assert.deepEqual([times, w.item('10001').preview], [2, 'Marek Novak commented: The newer one'])
})

/** Somebody else's issue where the person is named, `ago` minutes before now. */
const named = (w, n, ago) => issue(w.clock.now(), n, { assignee: MAREK, comments: [comment(w.clock.now(), LENA, ago, doc(p(mention(SAM), ` look at ${n}`)))] })
const ALMOST = 7 * 1440 - HOUR

test('an old mention stays for as long as the issue can be read, and that is asked once an hour', async () => {
  const w = await begin([said(1)])
  w.jira.issues.push(named(w, 2, ALMOST), named(w, 3, 30))
  await w.pass(3 * MINUTE)
  assert.deepEqual(keys(w), ['HARB-1', 'HARB-2', 'HARB-3'])
  // A new one that is deleted goes with the next look.
  w.jira.issues.pop()
  await w.pass(3 * MINUTE)
  assert.deepEqual(keys(w), ['HARB-1', 'HARB-2'])
  const from = w.count('issue')
  await w.pass(4 * HOUR * MINUTE)
  assert.deepEqual(keys(w), ['HARB-1', 'HARB-2'])
  assert.ok(w.count('issue') - from <= 5, String(w.count('issue') - from))
  w.jira.issues.pop()
  await w.pass(63 * MINUTE)
  assert.deepEqual(keys(w), ['HARB-1'])
})

test('a mention in an issue that is no longer the person’s to see goes, while all else is there', async () => {
  const w = await begin([said(1), i(4, { assignee: MAREK, comments: [c(LENA, 30, doc(p(mention(SAM))))] })])
  assert.deepEqual(keys(w), ['HARB-1', 'HARB-4'])
  w.jira.issues[1].fields.project = { id: '99', key: 'SHUT', name: 'Shut' }
  w.jira.broken = { 10004: 403 }
  await w.pass(3 * MINUTE)
  assert.deepEqual([keys(w), w.state().state], [['HARB-1'], 'ok'])
})

test('old mentions are a hundred at most, and it says so', async () => {
  const w = await begin([said(1)])
  for (const from of [100, 200]) {
    for (let n = 0; n < 70; n++) w.jira.issues.push(named(w, from + n, ALMOST))
    await w.pass(2 * HOUR * MINUTE)
  }
  assert.equal(w.list().length, 101)
  assert.match(w.state().text, /mentioned/)
})

test('mentions are switched off: gone at once, also when a look for them is on its way and Jira cannot be reached after', async () => {
  const w = await begin([said(1), i(4, { assignee: MAREK, comments: [c(LENA, 30, doc(p(mention(SAM))))] })])
  assert.deepEqual(keys(w), ['HARB-1', 'HARB-4'])
  w.jira.issues.push(named(w, 5, 1))
  const hold = gate()
  w.before = async ({ name, jql }) => (name === 'search' && jql.startsWith('project') ? hold : undefined)
  await w.pass(3 * MINUTE)
  w.before = async ({ name }) => {
    if (name !== 'issue') throw new TypeError('x')
  }
  await w.set({ mentions: false })
  assert.deepEqual(keys(w), ['HARB-1'])
  hold.open()
  await w.pass(MINUTE)
  assert.deepEqual([keys(w), w.state().why], [['HARB-1'], 'network'])
})

const LATE = () => new JiraError('network', 'Jira did not answer in time.', { late: true })

test('Jira cannot be reached in the middle of a look: the look ends at once, with what was on its way', async () => {
  const w = world({ jira: new Jira({ issues: Array.from({ length: 60 }, (_, n) => said(n + 1, n + 1)) }) })
  w.before = async ({ name }, { signal }) => {
    if (name !== 'issue') return
    if (w.count('issue') === 1) throw new TypeError('x')
    await new Promise((_, no) => signal.addEventListener('abort', () => no(signal.reason)))
  }
  await w.begin()
  assert.deepEqual([w.count('issue'), w.state().why], [4, 'network'])
})

test('one issue that takes too long costs that one alone', async () => {
  const w = world({ jira: new Jira({ issues: Array.from({ length: 60 }, (_, n) => said(n + 1, n + 1)) }) })
  w.before = async ({ name, id }) => {
    if (name === 'issue' && id === '10001') throw LATE()
  }
  await w.begin()
  assert.deepEqual([w.list().length, w.state().state], [59, 'ok'])
})

/** Answers after 19 s that something is wrong. */
const slowly = async (w) => {
  await new Promise((go) => w.clock.after(19_000, go))
  return { status: 504, headers: {}, body: '' }
}

test('reading the issues ends after two minutes, and when none could be read it says so', async () => {
  const w = world({ jira: new Jira({ issues: Array.from({ length: 300 }, (_, n) => said(n + 1, n + 1)) }) })
  w.before = async ({ name }) => (name === 'issue' ? slowly(w) : undefined)
  await w.begin()
  await w.pass(3 * MINUTE)
  assert.ok(w.count('issue') <= 40, String(w.count('issue')))
  assert.equal(w.state().state, 'error')
})

test('what a look had no time for comes first in the next one, whatever changed since', async () => {
  const w = world({ jira: new Jira({ issues: [...Array.from({ length: 60 }, (_, n) => said(n + 2, n + 1)), said(1, 200)] }) })
  w.before = async ({ name, id }) => {
    if (name !== 'issue' || id === '10001') return
    await slowly(w)
    throw LATE()
  }
  await w.begin()
  for (let n = 0; n < 12 && !w.list().length; n++) {
    await w.pass(MINUTE)
    // The others change all the time.
    for (const x of w.jira.issues) if (x.id !== '10001') x.fields.updated = stamp(w.clock.now())
  }
  assert.deepEqual(keys(w), ['HARB-1'])
})

test('texts for programs come one at a time: another one is asked to come back', async () => {
  const w = await begin([said(1), said(2)])
  const hold = gate()
  w.before = async ({ name }) => (name === 'issue' ? hold : undefined)
  const text = (id) => w.source.content({ id, rev: w.item(id).rev })
  const first = text('10001')
  await assert.rejects(text('10002'), (e) => e.code === 'limited' && e.retryMs > 0)
  hold.open()
  assert.equal((await first).parts.length, 1)
  assert.equal((await text('10002')).parts.length, 1)
})

test('another Jira while a text is on its way: nobody gets the text of the one for the other', async () => {
  const w = await begin([said(1)])
  const { rev } = w.item('10001')
  const hold = gate()
  w.before = async ({ name }) => (name === 'issue' ? hold : undefined)
  const text = w.source.content({ id: '10001', rev })
  await w.settle()
  // The other one has an issue with the same numbers.
  w.before = async () => {}
  w.jira.email = 'lena@harbor.example'
  await w.set({ email: 'lena@harbor.example' })
  await w.pass(1_000)
  assert.equal(w.item('10001').rev, rev)
  hold.open()
  assert.equal(await text, null)
  assert.ok((await w.source.content({ id: '10001', rev })).parts.length)
})

test('the list is made anew a few times for a first look, and once for many marks', async () => {
  const w = world({ jira: new Jira({ issues: Array.from({ length: 100 }, (_, n) => said(n + 1, n + 1)) }) })
  let made = 0
  w.issues.shown = () => void made++
  await w.begin()
  assert.equal(w.list().length, 100)
  assert.ok(made <= 12, String(made))
  made = 0
  const { done } = await w.source.setRead({ ids: w.list().map((x) => x.id), read: true })
  await w.settle()
  assert.deepEqual([done.length, unread(w), made], [100, [], 1])
})

/** What a press on refresh comes to, or `waits` while it is not answered. */
const pressed = (w) => {
  const r = { said: 'waits' }
  void w.source.refresh().then((v) => (r.said = v.looked))
  return r
}

test('the person asks for a look: it is made now, many presses are one, and it is answered once it is over', async () => {
  const w = await begin([said(1)])
  say(w, 1)
  const held = gate()
  w.before = async () => void (await held)
  const asked = w.asked.length
  const all = [pressed(w), pressed(w), pressed(w)]
  await w.settle()
  assert.deepEqual([all.map((p) => p.said), w.asked.length - asked], [['waits', 'waits', 'waits'], 1])
  held.open()
  w.before = async () => {}
  await w.pass(1_000)
  assert.deepEqual([all.map((p) => p.said), w.item('10001').preview], [[true, true, true], 'Marek Novak commented: New'])
  // The presses while it looked bring no second look.
  const then = w.asked.length
  await w.pass(MINUTE)
  assert.equal(w.asked.length, then)
})

test('a look asked for while Jira is out of reach is tried at once and says no; while Jira asks to wait there is none', async () => {
  const w = await begin([said(1)])
  w.before = async () => { throw new TypeError('x') }
  await w.pass(30 * MINUTE)
  let asked = w.asked.length
  const no = pressed(w)
  await w.pass(1_000)
  assert.deepEqual([no.said, w.asked.length > asked, w.state().state], [false, true, 'error'])
  w.before = async () => {}
  const yes = pressed(w)
  await w.pass(1_000)
  assert.deepEqual([yes.said, w.state().state], [true, 'ok'])
  w.jira.limit = { status: 429, headers: { 'retry-after': '600' } }
  await w.pass(4 * MINUTE)
  asked = w.asked.length
  const held = pressed(w)
  await w.settle()
  assert.deepEqual([held.said, w.asked.length - asked], [false, 0])
  // Stopped, nobody waits for it any more.
  w.jira.limit = null
  await w.pass(15 * MINUTE)
  w.before = () => new Promise(() => {})
  const last = pressed(w)
  await w.settle()
  assert.equal(last.said, 'waits')
  w.source.stop()
  await w.settle()
  assert.equal(last.said, false)
})

test('a new time between looks counts at once, not after the old one', async () => {
  const w = await begin([said(1)], { values: { minutes: 60 } })
  await w.pass(MINUTE)
  await w.set({ minutes: 2 })
  await w.pass(1_000)
  say(w, 1)
  await w.pass(3 * MINUTE)
  assert.equal(w.item('10001').preview, 'Marek Novak commented: New')
})
