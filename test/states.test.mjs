// The settings page in every state: each says who, what is wrong and what to do, and no text asks for what is not there.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { say, WHYS } from '../backend/words.js'
import { shown } from '../views/settings/shown.js'

test('signed in, not asked yet, not set up, asking', () => {
  assert.deepEqual([shown({ state: 'signedIn', name: 'Sam Wells', problem: null }).who, shown({ state: 'unknown', problem: null }).who], ['Signed in as Sam Wells', 'Not asked yet'])
  const off = shown({ state: 'off', problem: say('empty') })
  assert.deepEqual([off.who, off.test, off.problem.title], ['Not signed in', false, 'Jira is not set up yet'])
  const asking = shown({ state: 'failed', problem: say('auth') }, { testing: true })
  assert.deepEqual([asking.who, asking.problem, asking.test], ['Asking Jira…', null, false])
})

test('every problem is shown whole, with when it is tried again', () => {
  const now = new Date('2026-12-28T12:00:00Z')
  for (const why of WHYS) {
    const s = shown({ state: 'failed', problem: { ...say(why), until: '2026-12-28T12:30:00Z' } }, { now })
    assert.ok(s.problem.title && s.problem.text.startsWith(say(why).text) && /next try is at/.test(s.problem.text), why)
    assert.ok(s.test)
  }
  assert.doesNotMatch(shown({ state: 'failed', problem: { ...say('wait'), until: '2026-12-28T11:00:00Z' } }, { now }).problem.text, /next try/)
})
