// Signing in with a token: both kinds, every way it can be wrong, and that the token goes to the person's own Jira alone.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Jira } from '../testkit/jira/jira.js'
import { comment, issue, MAREK } from '../testkit/jira/issues.js'
import { WHYS, say } from '../backend/words.js'
import { gate, MINUTE, START, world } from './world.mjs'

const one = () => [issue(START, 1, { comments: [comment(START, MAREK, 30, 'Hello')] })]
const make = (o = {}, jira = {}) => world({ jira: new Jira({ issues: one(), ...jira }), ...o })
const why = (w) => w.account.status().problem?.why ?? null

test('a token without scopes is used at the site', async () => {
  const w = await make().begin()
  assert.deepEqual([w.account.status().state, w.account.status().name, w.list().length], ['signedIn', 'Sam Wells', 1])
  assert.ok(w.asked.every((a) => a.host === w.jira.host))
})

test('a token with scopes is refused at the site and used at the gateway, below the site’s cloud id', async () => {
  const w = await make({ token: 'ATATT-SCOPED' }).begin()
  assert.deepEqual([w.account.status().name, w.list().length], ['Sam Wells', 1])
  assert.deepEqual(w.asked.slice(0, 3).map((a) => [a.name, a.host, a.auth]), [['myself', w.jira.host, true], ['tenant_info', w.jira.host, false], ['myself', 'api.atlassian.com', true]])
  assert.ok(w.asked.slice(3).every((a) => a.host === 'api.atlassian.com' && a.auth))
  await w.pass(3 * MINUTE)
  assert.equal(w.count('tenant_info'), 1)
})

test('a scope that is missing is said, whichever it is', async () => {
  for (const scopes of [['read:jira-work'], ['read:jira-user'], []]) {
    const w = await make({ token: 'ATATT-SCOPED' }, { scoped: { token: 'ATATT-SCOPED', scopes } }).begin()
    await w.pass(1_000)
    assert.deepEqual([why(w), w.state().state], ['scope', 'signedOut'], scopes.join())
  }
})

test('a wrong token, a wrong email, a wrong site', async () => {
  for (const [o, want] of [[{ token: 'nonsense' }, 'auth'], [{ values: { email: 'other@harbor.example' } }, 'auth'], [{ values: { site: 'no-such-team.atlassian.net' } }, null]]) {
    const w = make(o)
    if (want === null) continue
    await w.begin()
    assert.deepEqual([why(w), w.state().state, w.list().length], [want, 'signedOut', 0])
  }
  const w = make()
  w.before = async () => ({ status: 404, headers: {}, body: '<title>unavailable</title>' })
  await w.begin()
  assert.equal(why(w), 'wrongSite')
})

test('what is missing or cannot be right is said without a request', async () => {
  const cases = [
    [{ values: { site: undefined, email: undefined }, token: null }, 'empty'],
    [{ values: { site: undefined } }, 'noSite'],
    [{ values: { email: '' } }, 'noEmail'],
    [{ token: null }, 'noToken'],
    [{ token: '  ' }, 'noToken'],
    [{ values: { site: 'jira.harbor.example' } }, 'badSite'],
    [{ values: { site: 'harbor.atlassian.net.evil.example' } }, 'badSite'],
    [{ values: { email: 'sam' } }, 'badEmail'],
  ]
  for (const [o, want] of cases) {
    const w = await make(o).begin()
    await w.pass(60 * MINUTE)
    assert.deepEqual([why(w), w.state().state, w.asked.length], [want, 'signedOut', 0])
  }
})

test('the token expires: said, nothing more is asked but now and then, the list stays, and a new one goes on with the same marks', async () => {
  const w = await make().begin()
  await w.source.setRead({ ids: ['10001'], read: true })
  w.jira.classic = 'ATATT-NEW'
  await w.pass(3 * MINUTE)
  assert.deepEqual([why(w), w.state().state, w.list().length], ['auth', 'signedOut', 1])
  const asked = w.asked.length
  await w.pass(25 * MINUTE)
  assert.equal(w.asked.length, asked)
  const next = await w.again().begin()
  assert.deepEqual([why(next), next.list().length], ['auth', 1])
  await next.set({}, 'ATATT-NEW')
  await next.pass(1_000)
  assert.deepEqual([why(next), next.state().state, next.item('10001').read], [null, 'ok', true])
})

test('cleared, or another person: the list and the marks are gone at once, from the storage too', async () => {
  for (const change of [[{}, null], [{ email: 'lena@harbor.example' }]]) {
    const w = await make().begin()
    assert.equal(w.list().length, 1)
    await w.set(...change)
    await w.pass(1_000)
    assert.deepEqual([w.list().length, w.state().state], [0, 'signedOut'])
    assert.doesNotMatch([...w.store.data].flat().join(), /Hello/)
  }
})

test('a change of the settings while a question is on its way: its answer is nobody’s', async () => {
  const w = await make().begin()
  let go
  w.before = ({ name }) => (name === 'search' ? new Promise((yes) => (go = yes)) : undefined)
  await w.pass(3 * MINUTE)
  await w.set({}, null)
  go()
  await w.pass(1_000)
  assert.deepEqual([w.list().length, why(w)], [0, 'noToken'])
})

test('the secret store is locked: said, the list is not taken away, and it goes on when it opens', async () => {
  const w = await make().begin()
  const next = w.again()
  next.locked = true
  await next.begin()
  assert.deepEqual([why(next), next.state().state], ['locked', 'error'])
  assert.match([...next.store.data].flat().join(), /Hello/)
  next.locked = false
  await next.pass(2 * MINUTE)
  assert.deepEqual([why(next), next.list().length], [null, 1])
})

test('the store locks after the sign-in: the list stays, and it goes on by itself when it opens', async () => {
  const w = await make().begin()
  w.locked = true
  await w.set({ days: '7' })
  await w.pass(5 * MINUTE)
  assert.deepEqual([why(w), w.state().why, w.list().length], ['locked', 'locked', 1])
  w.locked = false
  await w.pass(2 * MINUTE)
  assert.deepEqual([why(w), w.state().state], [null, 'ok'])
})

test('Jira says to wait when it is asked for the cloud id: that is no wrong token, and it goes on after the wait', async () => {
  const w = make({ token: 'ATATT-SCOPED' })
  w.before = async ({ name }) => (name === 'tenant_info' ? { status: 429, headers: { 'retry-after': '60' }, body: '{}' } : undefined)
  await w.begin()
  assert.deepEqual([why(w), w.state().state], ['wait', 'error'])
  w.before = async () => {}
  await w.pass(2 * MINUTE)
  assert.deepEqual([why(w), w.list().length], [null, 1])
})

test('another sign-in comes all at once: nothing is asked with it for the list of the last one', async () => {
  const w = await make().begin()
  const { digest } = crypto.subtle
  const hold = gate()
  crypto.subtle.digest = async (...a) => (await hold, digest.apply(crypto.subtle, a))
  try {
    const others = []
    w.before = async (_, init) => {
      if (init.headers.authorization?.includes(btoa('lena@h').slice(0, 8))) others.push(w.account.owner)
    }
    const was = w.account.owner
    const saved = w.set({ email: 'lena@harbor.example' })
    await w.settle()
    await w.source.content({ id: '10001', rev: w.item('10001').rev }).catch(() => {})
    assert.deepEqual(others, [])
    hold.open()
    await saved
    await w.pass(1_000)
    assert.ok(others.length && !others.includes(was))
  } finally {
    crypto.subtle.digest = digest
  }
})

test('Test asks anew, also while another question about it is on its way', async () => {
  const w = await make().begin()
  const from = w.count('myself')
  await Promise.all([w.account.meet({ anew: true }), w.account.meet({ anew: true })])
  assert.equal(w.count('myself'), from + 1)
  w.jira.classic = 'other'
  await w.account.meet({ anew: true }).catch(() => {})
  assert.equal(why(w), 'auth')
})

test('the words: each says what to do, fits the feed, and names no address, person or token', () => {
  for (const x of WHYS) {
    const { title, text, short, state } = say(x)
    assert.ok(title && text && short && short.length <= 200, x)
    assert.ok(['signedOut', 'error'].includes(state))
    // Inbox takes the text of an error as its title when it names the source.
    if (state === 'error') assert.match(short, /Jira/)
    assert.doesNotMatch(title + text + short, /\b(API v|HTTP|40\d|JQL|null|undefined)\b/)
  }
  assert.equal(say(null), null)
  assert.equal(say('nothing known').title, say('odd').title)
})
