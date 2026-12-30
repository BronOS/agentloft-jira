// What the page says and where: which comment is new, which is folded away, names, times and the due date.
process.env.TZ = 'Europe/Kyiv'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { due, initials, isUrgent, newSince, placesOf, when } from '../views/issue/words.js'

const list = (marks) => [...marks].map((m, n) => ({ id: String(n), isNew: m === 'n' }))
const at = (marks, open) => {
  const { earlier, recent, fresh } = placesOf(list(marks), open && new Set(open))
  return [earlier, recent, fresh].map((l) => l.map((c) => c.id).join(''))
}

test('the last two that were read stay open above what is new, those before are folded', () => {
  assert.deepEqual(at('oooonn'), ['01', '23', '45'])
  assert.deepEqual(at('ooonn'), ['0', '12', '34'])
  assert.deepEqual(at('oon'), ['', '01', '2'])
  assert.deepEqual(at('nn'), ['', '', '01'])
  assert.deepEqual(at('oooo'), ['01', '23', ''], 'nothing new')
  assert.deepEqual(at(''), ['', '', ''])
  assert.deepEqual(at('ooonon'), ['0', '12', '345'], 'an answer between two new ones stays there')
})

test('what stood open does not fold away under the person', () => {
  assert.deepEqual(at('oooooo', ['2', '3', '4', '5']), ['01', '2345', ''], 'it was marked read')
  assert.deepEqual(at('oooooo', ['5']), ['0123', '45', ''])
  assert.deepEqual(at('oooooo', ['gone']), ['0123', '45', ''])
})

test('initials', () => {
  assert.deepEqual(['Marek Novak', 'Anna Maria de Vries', 'lena', '(QA) Tom', 'Ірина Шевчук', '🦊', '', '山田 太郎', '<b> x'].map(initials), ['MN', 'AV', 'L', 'QT', 'ІШ', '', '', '山太', 'BX'])
})

test('times: today and yesterday by the calendar of the person; since when only when it is known', () => {
  const now = new Date(2026, 11, 30, 10, 0)
  assert.match(when(new Date(2026, 11, 30, 0, 5), now), /^Today, /)
  assert.match(when(new Date(2026, 11, 29, 23, 55), now), /^Yesterday, /)
  assert.doesNotMatch(when(new Date(2026, 11, 28, 23, 55), now), /day|2026/)
  assert.match(when(new Date(2025, 11, 30, 9, 0), now), /2025/)
  assert.match(newSince(new Date(2026, 11, 29, 17, 10).toISOString(), now), /^New since yesterday, /)
  assert.equal(newSince(null, now), 'New')
})

test('the due date is that day everywhere; over when it has passed and the issue is not done', () => {
  const now = new Date(2026, 11, 30, 23, 0)
  assert.match(due('2026-12-30', false, now).text, /30/)
  assert.deepEqual([due('2026-12-30', false, now).over, due('2026-12-29', false, now).over, due('2026-12-29', true, now).over], [false, true, false])
  assert.match(due('2027-01-09', false, now).text, /2027/)
})

test('only Jira’s names above the normal priority count as such', () => {
  assert.deepEqual(['Highest', 'high', 'Blocker', 'Medium', 'Major', 'Low', 'Hoch', '', 'Not high'].filter(isUrgent), ['Highest', 'high', 'Blocker'])
})
