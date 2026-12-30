// The opened issues, over the stand-in Jira: what pages are told, pictures, marks, and what is gone when the sign-in is.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LIMIT, loadPictures, pictureOf } from '../backend/pictures.js'
import { Jira } from '../testkit/jira/jira.js'
import { comment, doc, file, issue, MAREK, p, picture, SAM, stamp } from '../testkit/jira/issues.js'
import { gate, MINUTE, START, world } from './world.mjs'

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const png = (w = 1, h = 1) => {
  const b = Buffer.from(PNG, 'base64')
  b.writeUInt32BE(w, 16)
  b.writeUInt32BE(h, 20)
  return new Uint8Array(b)
}
const c = (...a) => comment(START, ...a)
const open = async (o = {}, jira = {}) => {
  const w = await world({ jira: new Jira({ issues: [issue(START, 1, { description: 'Why', comments: [c(SAM, 90, 'mine'), c(MAREK, 30, 'Hello')], ...o })], ...jira }) }).begin()
  w.issues.open(w.key('10001'))
  const page = w.page('10001')
  await w.settle()
  return { w, page }
}

test('it is read once however many windows show it, and each text is asked for', async () => {
  const { w, page } = await open()
  const from = w.count('issue')
  const second = w.page('10001')
  assert.equal(second.first.state, 'ready')
  assert.equal(w.count('issue'), from)
  const head = page.head()
  assert.deepEqual([head.key, head.comments.map((x) => [x.who, x.isNew])], ['HARB-1', [['Sam Wells', false], ['Marek Novak', true]]])
  assert.ok(!JSON.stringify(head).includes('Hello'))
  assert.deepEqual(w.issues.body(w.key('10001'), head.comments[1].id).tree, [{ t: 'p', c: ['Hello'] }])
  assert.deepEqual(w.issues.body(w.key('10001'), 'description').tree, [{ t: 'p', c: ['Why'] }])
  for (const no of ['x', undefined, '1', null]) assert.equal(w.issues.body(w.key('10001'), no), null)
  assert.deepEqual(w.labels.get(page.placement), { read: false, busy: false, off: false, gone: false })
  assert.equal(w.issues.address(w.key('10001')), `https://${w.jira.host}/browse/HARB-1`)
})

test('marked read: the button turns, nothing is marked new, and Jira is asked nothing', async () => {
  const { w, page } = await open()
  const from = w.asked.length
  assert.equal(await page.mark(), true)
  await w.settle()
  assert.deepEqual([w.labels.get(page.placement).read, page.head().comments[1].isNew, w.item('10001').read, w.asked.length], [true, false, true, from])
  assert.equal(await page.mark(), false)
  assert.deepEqual([page.head().comments[1].isNew, page.head().comments[0].isNew], [true, false])
  w.store.fail = (op, key) => {
    if (op === 'set' && key === 'marks') throw new Error('full')
  }
  assert.equal(await page.mark(), null)
  assert.match(page.head().notice.title, /It is not marked read/)
  assert.equal(w.labels.get(page.placement).read, false)
})

test('since when it is new: the time it was marked read, also after a stop; not after Mark unread, nor before the first mark', async () => {
  const { w, page } = await open({ comments: [c(MAREK, 30, 'Hello')] })
  assert.deepEqual([page.head().comments[0].isNew, page.head().since], [true, null])
  await w.pass(5 * MINUTE)
  const read = new Date(w.clock.now()).toISOString()
  assert.equal(await page.mark(), true)
  await w.pass(5 * MINUTE)
  const made = comment(w.clock.now(), MAREK, 0, 'And this')
  w.jira.issues[0].comments.push(made)
  w.jira.issues[0].fields.updated = made.created
  await w.pass(5 * MINUTE)
  assert.deepEqual([page.head().comments.map((x) => x.isNew), page.head().since], [[false, true], read])
  const next = await w.again().begin()
  assert.equal(new Date(next.source.item('10001').last).toISOString(), read)
  await page.mark()
  await page.mark()
  assert.deepEqual([page.head().comments.map((x) => x.isNew), page.head().since], [[false, true], null])
})

test('a new comment while it is open: it is read again, and the page hears of it', async () => {
  const { w, page } = await open()
  const made = comment(w.clock.now(), MAREK, -1, 'And this')
  w.jira.issues[0].comments.push(made)
  w.jira.issues[0].fields.updated = made.created
  await w.pass(3 * MINUTE)
  assert.deepEqual([page.head().comments.length, page.head().version > page.told.find((m) => m.head?.version).head.version], [3, true])
})

test('pictures: those in the text and those attached, by their bytes, from the site or where it sends us, never with the token there', async () => {
  const files = { 77: PNG, 78: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64') }
  const attachment = [file(START, 77, 'log.png'), file(START, 78, 'liar.png'), file(START, 79, 'drawing.svg', { mimeType: 'image/svg+xml' })]
  for (const redirects of [false, true]) {
    const { w, page } = await open({ description: doc(picture('log.png')), attachment }, { files, redirects })
    assert.deepEqual(page.head().got, { 77: { ref: { $blob: 'image/png/70' }, width: 1, height: 1 } })
    assert.deepEqual([page.head().pictures.failed, page.head().pictures.later, page.head().pictures.left], [1, false, 1])
    assert.deepEqual(w.asked.filter((a) => a.name === 'file').map((a) => [a.host, a.auth]), redirects ? [['api.media.atlassian.com', false], ['api.media.atlassian.com', false]] : [])
  }
})

test('it is gone from Jira: said, and what was read stays', async () => {
  const { w, page } = await open()
  w.jira.issues = []
  w.issues.again(w.key('10001'))
  await w.settle()
  assert.match(page.head().notice.title, /no longer in Jira/)
  assert.equal(page.head().state, 'ready')
})

test('Jira cannot be reached: said, and tried again by itself and by the person', async () => {
  const w = await world({ jira: new Jira({ issues: [issue(START, 1, { comments: [c(MAREK, 30, 'Hello')] })] }) }).begin()
  w.before = async ({ name }) => {
    if (name === 'issue') throw new TypeError('x')
  }
  w.issues.open(w.key('10001'))
  const page = w.page('10001')
  await w.settle()
  assert.deepEqual([page.head().state, page.head().notice.again], ['none', true])
  w.before = async () => {}
  w.issues.again(w.key('10001'))
  await w.settle()
  assert.equal(page.head().state, 'ready')
})

test('the token is cleared: nothing of the issue is shown, given to an agent, or answered any more; saved again, it comes back', async () => {
  const { w, page } = await open()
  assert.match(await w.issues.text(page.key), /Hello/)
  await w.set({}, null)
  assert.deepEqual([page.head().state, w.issues.body(page.key, 'description'), w.issues.address(page.key)], ['none', null, null])
  assert.match(page.head().notice.title, /not set up/)
  await assert.rejects(w.issues.text(page.key), /not set up/)
  assert.deepEqual([w.labels.get(page.placement).off, w.labels.get(page.placement).gone], [true, true])
  await w.set({}, w.jira.classic)
  await w.pass(1_000)
  assert.equal(page.head().state, 'ready')
  await w.set({ email: 'lena@harbor.example' })
  assert.match(page.head().notice.title, /another Jira/)
})

test('another Jira with an issue of the same number: the page of the first one gets nothing of it, and nothing is done or sent from there', async () => {
  const { w, page } = await open()
  const old = page.key
  w.jira.email = 'lena@harbor.example'
  Object.assign(w.jira.issues[0].fields, { summary: 'Of the other one', description: doc(p('Of the other one')) })
  await w.set({ email: 'lena@harbor.example' })
  await w.pass(1_000)
  w.issues.open(w.key('10001'))
  const second = w.page('10001')
  await w.settle()
  assert.deepEqual([second.head().state, second.head().title], ['ready', 'Of the other one'])
  assert.deepEqual([page.head().state, page.head().notice.title], ['none', 'This issue is from another Jira'])
  assert.ok(!JSON.stringify(page.told).includes('Of the other one'))
  assert.deepEqual([w.issues.body(old, 'description'), w.issues.address(old), await page.mark()], [null, null, null])
  await assert.rejects(w.issues.text(old), /another Jira/)
  assert.deepEqual([w.labels.get(page.placement).off, w.labels.get(second.placement).off, w.item('10001').read], [true, false, false])
  assert.match(await w.issues.text(second.key), /Of the other one/)
})

test('Mark read is about what the page has drawn: before that there is no mark, and what is not drawn yet stays unread', async () => {
  const { w } = await open()
  const page = w.page('10001', { slow: true })
  assert.equal(w.labels.get(page.placement).off, true)
  assert.equal(await page.mark(), null)
  page.draw(page.first)
  assert.equal(w.labels.get(page.placement).off, false)
  await w.pass(MINUTE)
  const made = comment(w.clock.now(), MAREK, 0, 'And this')
  w.jira.issues[0].comments.push(made)
  w.jira.issues[0].fields.updated = made.created
  await w.pass(3 * MINUTE)
  // All is here but for the page, which still draws.
  assert.deepEqual([w.item('10001').preview, page.head().comments.length], ['Marek Novak commented: And this', 3])
  assert.equal(await page.mark(), null)
  await w.settle()
  assert.deepEqual([w.item('10001').read, w.labels.get(page.placement).read], [false, false])
  assert.match(page.head().notice.text, /not on this page yet/)
  page.draw()
  assert.equal(page.head().notice, null)
  assert.equal(await page.mark(), true)
  await w.settle()
  assert.equal(w.item('10001').read, true)
})

test('its text is edited: the page and an agent get the new one, also where that is no news', async () => {
  const { w, page } = await open()
  const { rev } = w.item('10001')
  await w.pass(MINUTE)
  w.jira.issues[0].fields.description = doc(p('Because'))
  w.jira.issues[0].fields.updated = stamp(w.clock.now())
  await w.pass(3 * MINUTE)
  assert.equal(w.item('10001').rev, rev)
  assert.deepEqual(w.issues.body(page.key, 'description').tree, [{ t: 'p', c: ['Because'] }])
  assert.match(await w.issues.text(page.key), /Because/)
  const from = w.count('issue')
  await w.pass(30 * MINUTE)
  assert.equal(w.count('issue'), from)
})

test('it is deleted while it is open: said by itself, and to an agent; it is not asked for again and again', async () => {
  const { w, page } = await open()
  w.jira.issues = []
  await w.pass(3 * MINUTE)
  assert.match(page.head().notice?.title ?? '', /no longer in Jira/)
  assert.match(await w.issues.text(page.key), /no longer in Jira[^]*Hello/)
  const from = w.count('issue')
  await w.pass(30 * MINUTE)
  assert.equal(w.count('issue'), from)
})

test('one that is in no list any more is looked at all the same, so that its end is seen', async () => {
  const { w, page } = await open()
  Object.assign(w.jira.issues[0].fields, { assignee: MAREK, reporter: MAREK })
  await w.pass(30 * MINUTE)
  assert.deepEqual([w.list().length, page.head().notice], [0, null])
  w.jira.issues = []
  await w.pass(5 * MINUTE)
  assert.match(page.head().notice?.title ?? '', /no longer in Jira/)
})

test('an agent gets the issue as it is now; when Jira does not say, or not in time, when it was read', async () => {
  const { w, page } = await open()
  w.jira.issues[0].fields.description = doc(p('Because'))
  assert.match(await w.issues.text(page.key), /^Issue HARB-1[^]*Because/)
  const from = START + 1_000
  await w.pass(MINUTE)
  const said = new RegExp(`^\\(Jira could not be asked just now[^\\n]*${new Date(from).toISOString().slice(0, 16).replace('T', ' ')} UTC[^]*Because`)
  w.before = async () => {
    throw new TypeError('x')
  }
  assert.match(await w.issues.text(page.key), said)
  w.before = () => new Promise(() => {})
  const text = w.issues.text(page.key)
  await w.pass(9_000)
  assert.match(await Promise.race([text, 'nothing']), said)
})

test('the token runs out while one is open: it stays, with where to go; a new token takes the notice away', async () => {
  const { w, page } = await open()
  w.jira.classic = 'NEW'
  w.issues.again(w.key('10001'))
  await w.settle()
  assert.deepEqual([page.head().state, /Settings › Plugins › Jira/.test(page.head().notice.text), page.head().notice.again], ['ready', true, false])
  await w.set({}, 'NEW')
  await w.pass(1_000)
  assert.equal(page.head().notice, null)
})

test('a wrong token is saved while one is open: said at once, on what stays', async () => {
  const { w, page } = await open()
  await w.set({}, 'WRONG')
  await w.pass(1_000)
  assert.deepEqual([page.head().state, page.head().comments.length], ['ready', 2])
  assert.match(page.head().notice?.title ?? '', /does not accept/)
})

test('the right token is saved while the wrong one is being tried: the issue comes', async () => {
  const { w, page } = await open()
  await w.set({}, null)
  const right = w.jira.classic
  let go
  const held = new Promise((resolve) => (go = resolve))
  w.before = async ({ name }) => {
    if (name === 'myself') await held
  }
  await w.set({}, 'WRONG')
  await w.set({}, right)
  w.before = async () => {}
  go()
  await w.pass(1_000)
  assert.deepEqual([page.head().state, page.head().notice], ['ready', null])
})

test('a page from before a stop is asked to say which issue it shows', async () => {
  const w = await world().begin()
  const told = []
  w.issues.pagesAre([{ instance: 'old', placement: 9, post: async (m) => void told.push(m) }])
  assert.deepEqual(told, [{ hello: true }])
})

test('a picture is known by its bytes, and one that is huge to draw is none', () => {
  assert.deepEqual(pictureOf(png(4, 5)), { type: 'image/png', width: 4, height: 5 })
  for (const no of [Buffer.from('<svg/>              '), new Uint8Array(3), png(0, 5), png(50_000, 2), png(11_000, 11_000)]) assert.equal(pictureOf(new Uint8Array(no)), null)
})

test('so many pictures at a time, none that is too large, and a limit of Jira’s stops them', async () => {
  const run = async (wanted, ask) => {
    const got = []
    const asked = []
    const r = await loadPictures(wanted, { ask: async (id) => (asked.push(id), ask(id)), put: async () => 'ref', got: (id) => got.push(id), signal: new AbortController().signal })
    return { ...r, got, asked }
  }
  const many = Array.from({ length: LIMIT.count + 5 }, (_, n) => ({ id: String(n), size: 10 }))
  assert.deepEqual((({ rest, got, failed }) => [rest, got.length, failed])(await run(many, async () => png())), [5, LIMIT.count, []])
  assert.deepEqual((await run([{ id: 'a', size: LIMIT.each + 1 }], async () => png())).asked, [])
  const stopped = await run(many, async () => Promise.reject(Object.assign(new Error('x'), { kind: 'busy' })))
  assert.ok(stopped.asked.length <= LIMIT.atOnce && stopped.later)
})

/** A window at an issue that a mail named: `name` is all that is known. */
const byName = async (name, o = {}, mail = {}) => {
  const w = await world({ jira: new Jira({ issues: [{ ...issue(START, 1, { assignee: MAREK, reporter: MAREK, comments: [c(MAREK, 30, 'Hello')] }), moved: ['OLD-9'], ...o }] }) }).begin()
  w.mails.set('v1', { source: 'bronos.gmail', id: 'm1', time: new Date(START - 29 * MINUTE).toISOString(), read: false, n: 1, ...mail })
  const page = w.page(name, { placement: 'v1' })
  return { w, page }
}

test('an issue by its key, which is in no list: its number is asked for once, and all else goes by that', async () => {
  const { w, page } = await byName('HARB-1')
  assert.deepEqual([page.first.state, page.first.mail.name, page.first.mail.about], ['loading', 'HARB-1', null])
  await w.settle()
  assert.deepEqual([page.head().state, w.asked.filter((a) => a.name === 'number' || a.name === 'issue').map((a) => a.id), w.numbered], ['ready', ['HARB-1', '10001'], [[page.key, { id: '10001', key: 'HARB-1', title: 'Issue 1' }]]])
  const { about, ...mail } = page.head().mail
  assert.deepEqual([about.act, about.comment, mail], ['commented', page.head().comments[0].id, { n: 1, time: new Date(START - 29 * MINUTE).toISOString(), name: 'HARB-1' }])
  // Not in the list, so there is no number for the mail's source.
  assert.deepEqual(w.issues.nameOf(page.key), { key: 'HARB-1' })
  assert.match(await w.issues.text(page.key), /^Issue HARB-1/)
  w.issues.again(page.key)
  await w.settle()
  assert.equal(w.count('number'), 1)
  // Another Jira: neither the text nor the key, and the switch to the mail stays.
  await w.set({ email: 'lena@harbor.example' })
  assert.deepEqual([page.head().state, page.head().mail.name, page.head().mail.about, w.issues.nameOf(page.key)], ['none', '', null, null])
})

test('one that moved is found by its old key and has the new one; one that is gone says so, with the mail at hand', async () => {
  const { w, page } = await byName('OLD-9')
  await w.settle()
  assert.deepEqual([page.head().key, page.head().mail.name], ['HARB-1', 'HARB-1'])
  const none = await byName('HARB-404')
  await none.w.settle()
  assert.deepEqual([none.page.head().state, none.page.head().notice.title, none.page.head().mail.name], ['none', 'This issue is no longer in Jira', 'HARB-404'])
  assert.deepEqual(none.w.issues.nameOf(none.page.key), { key: 'HARB-404' })
})

test('the marks of a view with a mail: unread while either is; alone the mail can still be marked', async () => {
  const { w, page } = await open()
  const mail = { source: 'bronos.gmail', id: 'm1', time: new Date(START).toISOString(), read: false, n: 1 }
  w.mails.set(page.placement, mail)
  assert.equal(await page.mark(), true)
  assert.equal(w.item('10001').read, true)
  assert.equal(w.labels.get(page.placement).read, false)
  // The issue is so already.
  assert.equal(await page.mark(), true)
  mail.read = true
  w.issues.mailChanged(page.key)
  assert.equal(w.labels.get(page.placement).read, true)
  assert.equal(await page.mark(), false)
  assert.equal(w.item('10001').read, false)
  w.issues.mailChanged(page.key, { read: true, refused: 'Gmail asks to wait.' })
  assert.deepEqual([page.head().notice.title, page.head().notice.text], ['The mail is not marked read', 'Gmail asks to wait.'])
  // Not known, as after a stop: never the way back to unread.
  await page.mark()
  mail.read = undefined
  w.issues.mailChanged(page.key)
  assert.deepEqual([w.item('10001').read, w.labels.get(page.placement).read, await page.mark(), w.item('10001').read], [true, false, true, true])
  // One without marks is no matter.
  mail.read = null
  assert.equal(await page.mark(), false)
  // Nothing of the issue is shown any more, so nothing is marked.
  await w.set({}, null)
  assert.deepEqual([w.labels.get(page.placement).off, await page.mark()], [true, null])
  const alone = await byName('HARB-1')
  await alone.w.settle()
  assert.deepEqual([alone.w.labels.get('v1').off, await alone.page.mark()], [false, true])
})
