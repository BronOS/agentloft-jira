// What counts as news in an issue, in which words, and when the person has seen it.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { broughtUp, isKept, itemOf, keptOf, seenOf, timeOf } from '../backend/model.js'
import { change, comment, doc, issue, LENA, MAREK, mention, node, p, SAM, text } from '../testkit/jira/issues.js'
import { DAY, MINUTE, START } from './world.mjs'

const of = (o, more = {}) => {
  const i = issue(START, 212, o)
  return keptOf({ ...i, changelog: { histories: i.changes } }, i.comments, { me: SAM.accountId, from: START - 14 * DAY, mentioned: false, ...more })
}
const news = (o, more) => of(o, more).news?.text
const c = (...a) => comment(START, ...a)
const h = (...a) => change(START, ...a)

test('Jira’s times', () => {
  assert.equal(timeOf('2026-12-28T10:15:00.000+0100'), Date.parse('2026-12-28T09:15:00Z'))
  assert.equal(timeOf('2026-12-28T10:15:00.000-0330'), Date.parse('2026-12-28T13:45:00Z'))
  for (const no of [undefined, null, '', 'x', 7, {}]) assert.equal(timeOf(no), 0)
})

test('what somebody else did, in words', () => {
  assert.equal(news({ comments: [c(MAREK, 5, 'I can reproduce it.')] }), 'Marek Novak commented: I can reproduce it.')
  assert.equal(news({ comments: [c(MAREK, 5, doc(p(mention(SAM), ' can you look?')))] }), 'Marek Novak mentioned you: can you look?')
  const files = doc(p('Logs'), node('mediaSingle', [node('media', undefined, { type: 'file', id: 'x', alt: 'a.png' })]), node('taskList', [node('taskItem', [text('Look')], { state: 'DONE' })]))
  assert.equal(news({ comments: [c(MAREK, 5, files)] }), 'Marek Novak commented: Logs - Look')
  assert.equal(news({ comments: [c(MAREK, 5, null)] }), 'Marek Novak commented: a picture or a file')
  assert.equal(news({ changes: [h(LENA, 5, { status: ['To do', 'Done'] })] }), 'Lena Fischer changed the status to Done')
  assert.equal(news({ changes: [h(LENA, 5, { assignee: [MAREK, SAM], status: ['To do', 'Done'] })] }), 'Lena Fischer assigned it to you')
  assert.equal(news({ changes: [h(LENA, 5, { assignee: [SAM, MAREK] })] }), 'Lena Fischer assigned it to Marek Novak')
  assert.equal(news({ changes: [h(LENA, 5, { assignee: [SAM, null] })] }), 'Lena Fischer took the assignee away')
  assert.equal(news({ changes: [h(LENA, 5, { priority: ['Low', 'High'] })] }), 'Lena Fischer changed the priority to High')
  assert.equal(news({ changes: [h(LENA, 5, { description: ['a', 'a [~accountid:5b10ac8d-sam]'] })] }), 'Lena Fischer mentioned you in the description')
  assert.equal(news({ created: 10 }), 'Lena Fischer created it and assigned it to you')
  assert.equal(news({ created: 10, assignee: null, description: doc(p(mention(SAM))) }), 'Lena Fischer mentioned you in the description')
})

test('what is no news: the person’s own acts, other fields, an issue of somebody else’s, and what is long past', () => {
  assert.equal(news({ comments: [c(SAM, 5, 'mine')], changes: [h(SAM, 4, { status: ['To do', 'Done'] })] }), undefined)
  assert.equal(news({ changes: [h(LENA, 5, { labels: ['a', 'b'] })] }), undefined)
  assert.equal(news({ changes: [h(LENA, 5, { description: ['[~accountid:5b10ac8d-sam]', '[~accountid:5b10ac8d-sam] x'] })] }), undefined)
  assert.equal(news({ created: 10, assignee: MAREK }), undefined)
  assert.equal(news({ comments: [c(MAREK, 15 * 1440, 'old')] }), undefined)
  // Of one that is not the person's only a mention counts.
  const other = { assignee: MAREK, reporter: LENA, comments: [c(MAREK, 9, doc(p(mention(SAM)))), c(LENA, 5, 'later')] }
  assert.match(news(other, { mentioned: true }), /mentioned you/)
  assert.match(news(other), /Lena Fischer commented: later/)
})

test('the item: the key first, what Jira says about it, and another rev only for what somebody else did', () => {
  const o = { summary: 'Checkout retries answer twice', status: 'In review', priority: 'High', type: 'Bug', comments: [c(MAREK, 60, 'one')] }
  const kept = of(o)
  const item = itemOf(kept, 0, 0)
  assert.deepEqual(item, {
    id: '10212',
    rev: kept.news.id,
    title: 'Checkout retries answer twice',
    time: new Date(START - 60 * MINUTE).toISOString(),
    read: false,
    preview: 'Marek Novak commented: one',
    from: { name: 'HARB-212' },
    key: 'HARB-212',
    place: 'Harbor shop',
    labels: ['Assigned to you', 'In review', 'High', 'Bug'],
  })
  assert.equal(itemOf(of({ ...o, comments: [...o.comments, c(SAM, 5, 'mine')] }), 0, 0).rev, item.rev)
  assert.notEqual(itemOf(of({ ...o, comments: [...o.comments, c(LENA, 5, 'new')] }), 0, 0).rev, item.rev)
  assert.equal(itemOf(of({ comments: [c(MAREK, 5, doc(p(mention(SAM))))] }), 0, 0).mentionsMe, true)
  assert.equal(itemOf(kept, 0, START), null, 'older than the list goes back')
  assert.ok(isKept(JSON.parse(JSON.stringify(kept))))
  assert.deepEqual(itemOf(of({ ...o, assignee: MAREK, reporter: SAM }), 0, 0).labels, ['In review', 'High', 'Bug'], 'reported, not assigned')
  assert.deepEqual(itemOf(of({ ...o, assignee: null }), 0, 0).labels, ['In review', 'High', 'Bug'])
  // Kept by 1.1: still in the list, and older than anything Jira says, so that it is read again.
  const { assigned: _, ...old } = kept
  assert.equal(isKept(old), false)
  assert.deepEqual([isKept(broughtUp(old)), broughtUp(old).updated, itemOf(broughtUp(old), 0, 0).rev, broughtUp(kept)], [true, 0, item.rev, kept])
})

test('seen: by a mark, by the person’s own act in Jira, or by the day the plugin came; a mark of unread stands', () => {
  const at = START - 60 * MINUTE
  const kept = of({ comments: [c(MAREK, 60, 'one')] })
  const read = (k, mark, since = 0) => itemOf(k, seenOf(k, mark, since), 0).read
  assert.equal(read(kept), false)
  assert.equal(read(kept, { at }), true)
  assert.equal(read(kept, { at: at - 1 }), false)
  assert.equal(read(kept, undefined, START), true)
  const answered = of({ comments: [c(MAREK, 60, 'one'), c(SAM, 30, 'mine')] })
  assert.equal(read(answered), true)
  assert.equal(read(answered, { at: at - 1, unread: true }, START), false)
  assert.equal(read(of({ comments: [c(SAM, 90, 'mine'), c(MAREK, 60, 'one')] })), false)
  assert.equal(read(of({ comments: [c(MAREK, 60, 'one')], changes: [h(SAM, 30, { labels: ['', 'x'] })] })), true)
})

test('an issue that is broken anywhere is left out or shown without that part', () => {
  const o = { me: SAM.accountId, from: 0, mentioned: false }
  for (const no of [null, {}, { id: 'x', fields: {} }, { id: '1' }, { id: '1', fields: 'x' }]) assert.equal(keptOf(no, [], o), null)
  const bare = keptOf({ id: '1', fields: {}, changelog: { histories: [null, { id: '3', created: 'x' }, { id: '4', created: '2026-12-28T10:00:00.000+0000', items: 'x' }, { id: '5', created: '2026-12-28T10:00:00.000+0000', items: [{ field: 'status' }] }] } }, [{ id: '9', created: '2026-12-28T10:00:00.000+0000' }], o)
  assert.deepEqual([bare.title, bare.news.text, isKept(bare)], ['No summary', 'Somebody commented: a picture or a file', true])
  const long = of({ summary: `a\u0000${'x'.repeat(900)}\ud800`, comments: [c({ accountId: 'z', displayName: 'y'.repeat(500) }, 5, 'w'.repeat(5_000))] })
  assert.ok(long.title.length <= 300 && long.news.text.length <= 400)
})
