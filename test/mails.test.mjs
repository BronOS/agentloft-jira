// Jira's mails about its issues: which of the issue's events a mail is about, what is taken from a reader, and what is kept.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { aboutMail, agentOf, feedTime, isName, mailOf, Mails, marking } from '../backend/mails.js'
import { Names } from '../backend/names.js'
import { mailSays } from '../views/issue/words.js'
import { change, comment, issue, LENA, MAREK, SAM, stamp } from '../testkit/jira/issues.js'
import { MINUTE, START, Store } from './world.mjs'

const c = (...a) => comment(START, ...a)
const h = (...a) => change(START, ...a)
const whole = ({ comments = [], changes = [], ...o }, { left = 0, total = changes.length } = {}) => ({ issue: { ...issue(START, 1, { comments, changes, ...o }), changelog: { histories: changes, total } }, comments, left })
/** A mail that came so many minutes before now. */
const about = (o, ago, more) => aboutMail(whole(o, more), new Date(START - ago * MINUTE).toISOString(), SAM.accountId)

test('the one event near the mail is what it is about: a comment, a change, the making', () => {
  const one = c(MAREK, 31, 'x')
  const comments = [c(LENA, 300, 'old'), one]
  assert.deepEqual(about({ comments }, 30), { by: 'Marek Novak', mine: false, act: 'commented', time: new Date(START - 31 * MINUTE).toISOString(), comment: one.id })
  // Jira sends some minutes late, and never before; two clocks may differ a little.
  assert.equal(about({ comments }, 17)?.comment, one.id)
  assert.equal(about({ comments }, 31.5)?.comment, one.id)
  assert.equal(about({ comments }, 10), null)
  assert.equal(about({ comments }, 60), null)
  assert.match(about({ changes: [h(LENA, 31, { status: ['To do', 'Done'] })] }, 30).act, /changed the status to Done/)
  assert.equal(about({ created: 31, assignee: null }, 30).act, 'created it')
  // What is no news in the list.
  assert.deepEqual([about({ changes: [h(LENA, 31, { labels: ['a', 'b'] })] }, 30)].map((a) => [a.by, a.act]), [['Lena Fischer', 'changed it']])
  assert.equal(about({ comments: [c(SAM, 31, 'mine')] }, 30).mine, true)
})

test('nothing is said when it may have been another one: two events, or one that is not here', () => {
  assert.equal(about({ comments: [c(MAREK, 31, 'x'), c(LENA, 34, 'y')] }, 30), null)
  assert.equal(about({ comments: [c(MAREK, 31, 'x'), c(MAREK, 34, 'y')] }, 30), null)
  assert.equal(about({}, 30), null)
  const comments = [c(MAREK, 31, 'x')]
  assert.equal(about({ comments }, 30, { left: 3 }), null)
  assert.ok(about({ comments: [c(LENA, 90, 'x'), ...comments] }, 30, { left: 3 }))
  assert.equal(about({ comments, changes: [h(LENA, 32, { status: ['To do', 'Done'] })] }, 30, { total: 200 }), null)
  assert.equal(aboutMail(whole({ comments }), 'yesterday', SAM.accountId), null)
})

test('one act that is two events is one; an edit is one of its own', () => {
  const said = c(MAREK, 31, 'Done with it')
  assert.deepEqual(about({ comments: [said], changes: [h(MAREK, 31, { status: ['To do', 'Done'] })] }, 30).comment, said.id)
  const edited = c(MAREK, 300, 'x', { updated: stamp(START - 31 * MINUTE) })
  assert.deepEqual((({ act, comment }) => [act, comment])(about({ comments: [edited] }, 30)), ['edited a comment', edited.id])
})

test('people are told apart by their account, and two comments are two acts', () => {
  const alex = (id) => ({ accountId: id, displayName: 'Alex' })
  const at = 31
  assert.equal(about({ comments: [c(alex('a'), at, 'x'), c(alex('b'), at - 1 / 30, 'y')] }, 30), null)
  assert.equal(about({ comments: [c(alex('a'), at, 'x')], changes: [h(alex('b'), at, { status: ['To do', 'Done'] })] }, 30), null)
  assert.equal(about({ comments: [c(alex('a'), at, 'x'), c(alex('a'), at - 1 / 30, 'y')] }, 30), null)
  assert.ok(about({ comments: [c(alex('a'), at, 'x')], changes: [h(alex('a'), at, { status: ['To do', 'Done'] })] }, 30).comment)
  // Without an account nobody knows whether they are one.
  assert.equal(about({ comments: [c({ displayName: 'Alex' }, at, 'x')], changes: [h({ displayName: 'Alex' }, at, { status: ['To do', 'Done'] })] }, 30), null)
})

test('marks that are on their way: the last press wins, and a refusal goes back to what was taken last', () => {
  const mail = { read: false }
  const [one, two, three] = [marking(mail, true), marking(mail, false), marking(mail, true)]
  assert.deepEqual([one(false), mail.read], [false, true])
  assert.deepEqual([two(true), mail.read], [false, true])
  assert.deepEqual([three(true), mail.read], [true, true])
  // The last one is refused before the one ahead of it is taken.
  const [four, five] = [marking(mail, false), marking(mail, true)]
  assert.deepEqual([five(false), mail.read], [true, true])
  assert.deepEqual([four(true), mail.read], [false, false])
  const unknown = { read: undefined }
  marking(unknown, true)(false)
  assert.equal(unknown.read, undefined)
})

test('what a reader gives is checked, and nothing else of a mail is taken', () => {
  const good = { source: 'bronos.gmail', id: '18f0a1', time: '2026-12-30T09:48:00.000Z', read: false }
  assert.deepEqual(mailOf({ ...good, title: 'Secret' }), good)
  assert.deepEqual(mailOf({ ...good, read: null }).read, null)
  for (const bad of [null, 'x', {}, { ...good, source: 'gmail' }, { ...good, source: 'A.b' }, { ...good, id: '' }, { ...good, id: 'a b' }, { ...good, id: 'x'.repeat(201) }, { ...good, time: 'now' }, { ...good, time: '2026-13-30T09:48:00.000Z' }, { ...good, read: undefined }, { ...good, read: 1 }]) assert.equal(mailOf(bad), null, JSON.stringify(bad))
  for (const no of ['harb-1', 'HARB-0', 'HARB-01', 'HARB', '1-1', 'HARB-1/x', 'HARB-12345678901', '', null, 7]) assert.equal(isName(no), false, String(no))
  assert.ok(isName('HARB_2-1234567890'))
  assert.deepEqual(['claude', '', 'a b', 'x'.repeat(129), 7, null, undefined].map(agentOf), ['claude', null, null, null, null, null, null])
  assert.equal(feedTime('2026-12-30T09:48:00Z'), Date.parse('2026-12-30T09:48:00Z'))
})

test('the strip: who did what and when, else when the mail came', () => {
  const now = new Date(2026, 11, 30, 10, 0)
  const at = (h, m, d = 30) => new Date(2026, 11, d, h, m).toISOString()
  const says = (mail) => (({ text, time }) => `${text} ${time}`)(mailSays({ time: at(9, 48), ...mail }, now))
  assert.match(says({ about: { by: 'Marek Novak', mine: false, act: 'commented', time: at(9, 47) } }), /^Marek Novak commented, 0?9[:.]47/)
  assert.match(says({ about: { by: 'Sam Wells', mine: true, act: 'commented', time: at(9, 47, 29) } }), /^You commented, Yesterday, /)
  assert.match(says({ about: null }), /^Mail from 0?9[:.]48/)
})

const [A, B] = ['a'.repeat(32), 'b'.repeat(32)]
const mail = { source: 'bronos.gmail', id: 'm1', time: '2026-12-30T09:48:00.000Z', read: false }

test('after a stop a view has its mail again: only source, id and time are kept, and only for a view that is there', async () => {
  const store = new Store()
  const mails = new Mails(store)
  mails.for(A)
  mails.put(1, `${A}/HARB-1`, mail, 'claude')
  mails.put(2, `${A}/7`, { ...mail, id: 'm2' })
  mails.put(3, `${A}/8`, { ...mail, id: 'm3' })
  // Opened again from its own row.
  mails.put(3, `${A}/8`, null)
  await new Promise(setImmediate)
  assert.deepEqual(JSON.parse(store.data.get('mails'))[0], [1, `${A}/HARB-1`, 'bronos.gmail', 'm1', mail.time, 1, 'claude', false])
  assert.equal(mails.of(1, `${A}/7`), null)
  const next = new Mails(store)
  await next.load([{ placement: 1, key: `${A}/HARB-1` }, { placement: 2, key: `${A}/9` }])
  assert.deepEqual([next.of(1, `${A}/HARB-1`)?.id, next.of(1, `${A}/HARB-1`)?.read, next.of(1, `${A}/HARB-1`)?.agent, next.of(2, `${A}/7`)], ['m1', undefined, 'claude', null])
  assert.equal(mails.of(2, `${A}/7`).agent, null)
  // Another Jira: the switch stays, and nothing of the last one is kept.
  next.for(B)
  await new Promise(setImmediate)
  assert.deepEqual([next.of(1, `${A}/HARB-1`)?.id, store.data.has('mails')], ['m1', false])
  store.data.set('mails', '{"x":1}')
  await new Mails(store).load([])
  // Nothing of it in memory: it goes all the same.
  store.data.set('mails', JSON.stringify([[9, `${A}/1`, 'bronos.gmail', 'm9', mail.time, 1, null, true]]))
  const last = new Mails(store)
  await last.load(null)
  assert.equal(last.of(9, `${A}/1`).read, null)
  const empty = new Mails(store)
  await empty.load([])
  empty.for(null)
  await new Promise(setImmediate)
  assert.equal(store.data.has('mails'), false)
})

test('an issue has one name for its views, whichever way it was opened first, also after it moved and after a stop', async () => {
  const store = new Store()
  const names = new Names(store)
  names.for(A)
  assert.deepEqual([names.called('7'), names.number('HARB-7')], ['7', undefined])
  // A mail first.
  names.put('7', 'HARB-7', 'HARB-7')
  names.put('7', 'HARB-7', 'SHOP-2')
  // Its row first.
  names.put('8', '8', 'HARB-8')
  names.put('8', 'HARB-8', 'HARB-8')
  await new Promise(setImmediate)
  const next = new Names(store)
  await next.load()
  next.for(undefined)
  next.for(A)
  for (const n of [names, next]) assert.deepEqual([n.called('7'), n.number('HARB-7'), n.number('SHOP-2'), n.called('8'), n.number('HARB-8')], ['HARB-7', '7', '7', '8', '8'])
  next.for(B)
  await new Promise(setImmediate)
  assert.deepEqual([next.called('7'), next.number('HARB-7'), store.data.has('opened')], ['7', undefined, false])
})
