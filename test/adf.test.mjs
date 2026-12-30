// Jira's document format as a tree of allowed elements, and as text.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mentions, textOf, treeOf } from '../backend/adf.js'
import { doc, LENA, link, mention, node, p, picture, SAM, text } from '../testkit/jira/issues.js'

const tree = (d, o) => treeOf(d, { me: SAM.accountId, base: 'https://harbor.atlassian.net', ...o }).tree
const words = (d, o) => textOf(tree(d, o))
const li = (...c) => node('listItem', c)

test('headings, lists, code, quotes, rules and marks', () => {
  assert.deepEqual(tree(doc(node('heading', [text('Steps')], { level: 1 }), node('heading', [text('x')], { level: 6 }))), [{ t: 'h3', c: ['Steps'] }, { t: 'h6', c: ['x'] }])
  assert.deepEqual(tree(doc(node('bulletList', [li(p('one')), li(p('two'), node('bulletList', [li(p('in it'))]))]))), [
    { t: 'ul', c: [{ t: 'li', c: ['one'] }, { t: 'li', c: [{ t: 'p', c: ['two'] }, { t: 'ul', c: [{ t: 'li', c: ['in it'] }] }] }] },
  ])
  assert.deepEqual(tree(doc(node('orderedList', [li(p('c'))], { order: 3 })))[0], { t: 'ol', a: { start: 3 }, c: [{ t: 'li', c: ['c'] }] })
  assert.deepEqual(tree(doc(node('codeBlock', [text('a <b>\n  c\n')], { language: 'js' }))), [{ t: 'pre', c: [{ t: 'code', c: ['a <b>\n  c'] }] }])
  assert.deepEqual(tree(doc(p(text('a', 'strong', 'em'), text('b', 'strike'), text('c', { type: 'subsup', attrs: { type: 'sup' } }), text('d', { type: 'textColor', attrs: { color: 'url(x)' } })))), [
    { t: 'p', c: [{ t: 'em', c: [{ t: 'strong', c: ['a'] }] }, { t: 's', c: ['b'] }, { t: 'sup', c: ['c'] }, 'd'] },
  ])
  assert.equal(words(doc(node('blockquote', [p('said')]), node('rule'), node('orderedList', [li(p('x')), li(p('y'))], { order: 4 }), node('codeBlock', [text('if a:\n    b')]))), 'said\n\n---\n\n4. x\n5. y\n\nif a:\n    b')
})

test('panels, expands, tasks, decisions, statuses, mentions, dates, emoji and columns', () => {
  const d = doc(
    node('panel', [p('Careful')], { panelType: 'warning' }),
    node('expand', [p('inside')], { title: 'The log' }),
    node('taskList', [node('taskItem', [text('done')], { state: 'DONE' }), node('taskItem', [text('open')], { state: 'TODO' }), node('taskList', [node('taskItem', [text('deeper')], { state: 'TODO' })])]),
    node('decisionList', [node('decisionItem', [text('we wait')], { state: 'DECIDED' })]),
    p(node('status', undefined, { text: 'BLOCKED', color: 'red' }), ' ', mention(SAM), ' ', mention(LENA), ' ', node('date', undefined, { timestamp: '1798416000000' }), node('emoji', undefined, { shortName: ':smile:', text: '😄' })),
    node('layoutSection', [node('layoutColumn', [p('left')], { width: 50 }), node('layoutColumn', [p('right')], { width: 50 })]),
  )
  const t = tree(d)
  assert.deepEqual(t[0], { t: 'div', a: { kind: 'panel', panel: 'warning' }, c: [{ t: 'p', c: ['Careful'] }] })
  assert.deepEqual(t[1], { t: 'details', a: { title: 'The log' }, c: [{ t: 'p', c: ['inside'] }] })
  assert.deepEqual(t[4].c.filter((c) => typeof c === 'object').map((c) => c.a), [{ kind: 'status', colour: 'red' }, { kind: 'me' }, { kind: 'mention' }, { kind: 'date' }])
  assert.equal(
    textOf(t),
    '[Warning:]\n\nCareful\n\n[Folded on the page: The log]\n\ninside\n\n[End of the folded part.]\n\n[x] done\n[ ] open\n- [ ] deeper\n\n- Decision: we wait\n\nBLOCKED @Sam Wells @Lena Fischer 2026-12-28😄\n\nleft\n\nright',
  )
})

test('tables, with cells over several columns; a row is a line for an agent', () => {
  const cell = (type, words, attrs) => node(type, [p(words)], attrs)
  const d = doc(node('table', [node('tableRow', [cell('tableHeader', 'Card'), cell('tableHeader', 'Result', { colspan: 2, rowspan: 900 })]), node('tableRow', [cell('tableCell', 'Visa'), cell('tableCell', 'ok'), node('tableCell', [])])]))
  assert.deepEqual(tree(d)[0].c[0].c[1], { t: 'th', a: { colspan: 2 }, c: ['Result'] })
  assert.equal(words(d), '| Card | Result |\n| Visa | ok | |')
})

test('a link goes only where a browser may go, and says so when its words name another place', () => {
  const href = (h, w = 'x') => tree(doc(p(link(w, h))))[0].c[0]
  assert.deepEqual(href('https://docs.harbor.example/a'), { t: 'a', a: { href: 'https://docs.harbor.example/a' }, c: ['x'] })
  assert.equal(href('/browse/HARB-1').a.href, 'https://harbor.atlassian.net/browse/HARB-1')
  assert.equal(href('mailto:mira@harbor.example').a.href, 'mailto:mira@harbor.example')
  for (const no of ['javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', '//evil.example/x', 'https://a:b@evil.example/', 'vbscript:x', '', null, { a: 1 }, `https://x.example/${'a'.repeat(3_000)}`]) assert.equal(href(no), 'x', String(no))
  assert.equal(href('https://evil.example/', 'harbor.example/pay').a.goes, 'evil.example')
  assert.equal(words(doc(p(link('the docs', 'https://docs.harbor.example/a')))), 'the docs <https://docs.harbor.example/a>')
  // A name below another one's may be anybody's, as at a host for pages.
  assert.equal(href('https://sam.pages.example/', 'pages.example').a.goes, 'sam.pages.example')
  assert.equal(href('https://pages.example/', 'sam.pages.example').a.goes, 'pages.example')
  assert.equal(href('https://www.harbor.example/a', 'harbor.example/a').a.goes, undefined)
  const said = (w, h) => words(doc(p(link(w, h))))
  assert.equal(said('https://harbor.example/guide', 'http://harbor.example/guide'), 'https://harbor.example/guide <http://harbor.example/guide>')
  assert.equal(said('harbor.example/guide', 'https://www.harbor.example/guide'), 'harbor.example/guide <https://www.harbor.example/guide>')
  for (const [w, h] of [['https://harbor.example/guide', 'https://harbor.example/guide'], ['https://harbor.example', 'https://harbor.example/'], ['mira@harbor.example', 'mailto:mira@harbor.example']]) assert.equal(said(w, h), w)
  assert.deepEqual(tree(doc(node('blockCard', undefined, { url: 'https://docs.harbor.example/a' }))), [{ t: 'p', c: [{ t: 'a', a: { href: 'https://docs.harbor.example/a' }, c: ['https://docs.harbor.example/a'] }] }])
})

test('a picture is one of the attachments, by its name; any other is its name alone, and one on the web is a link', () => {
  const o = { picture: (name) => (name === 'log.png' ? { p: '77' } : null) }
  assert.deepEqual(tree(doc(picture('log.png')), o), [{ t: 'p', c: [{ t: 'img', a: { p: '77', alt: 'log.png' } }] }])
  assert.deepEqual(tree(doc(picture('other.png')), o), [{ t: 'p', c: [{ t: 'span', a: { kind: 'file' }, c: ['other.png'] }] }])
  assert.equal(words(doc(picture('log.png'), picture('other.pdf')), o), '[picture: log.png]\n\n[file: other.pdf]')
  const web = doc(node('mediaSingle', [node('media', undefined, { type: 'external', url: 'https://evil.example/pixel.png' })]))
  assert.equal(JSON.stringify(tree(web, o)).includes('"img"'), false)
})

test('a node nobody knows shows its text, and what is no document shows what it can', () => {
  assert.equal(words(doc(node('newThing', [p('inside'), node('newer', undefined, { text: 'said' })]), p(node('newInline', [text('deep')])))), 'inside\n\nsaid\n\ndeep')
  assert.equal(words('a plain\ntext\n\nand more'), 'a plain\ntext\n\nand more')
  for (const no of [null, undefined, 7, [], {}, { type: 'doc' }, { type: 'doc', content: 'x' }, doc(null, 7, 'x', {}), doc({ type: 'paragraph', content: [{ type: 'text' }, { type: 'text', text: 9 }] }), doc({ type: 'table', content: [{ type: 'tableRow' }] })]) {
    assert.ok(Array.isArray(tree(no)))
  }
})

const TAGS = new Set('p h3 h4 h5 h6 ul ol li pre code blockquote hr br div details table tr th td strong em s u sub sup a span img'.split(' '))
const KINDS = new Set(['me', 'mention', 'status', 'date', 'file', 'panel', 'columns', 'column', 'tasks', 'caption'])
function check(n) {
  if (typeof n === 'string') return assert.doesNotMatch(n, /(?![\n\t])\p{Cc}/u)
  assert.ok(TAGS.has(n.t), n.t)
  for (const [k, v] of Object.entries(n.a ?? {})) {
    if (k === 'href') assert.match(v, /^(https?|mailto):/)
    else if (k === 'kind') assert.ok(KINDS.has(v))
    else assert.ok(['goes', 'p', 'alt', 'title', 'colour', 'panel', 'colspan', 'rowspan', 'start', 'done'].includes(k), k)
  }
  for (const c of n.c ?? []) check(c)
}

test('random documents of hostile pieces are always clean, and never throw', () => {
  let seed = 7
  const r = (n) => (seed = (seed * 48_271) % 2_147_483_647) % n
  const pick = (list) => list[r(list.length)]
  const types = 'doc paragraph text heading bulletList orderedList listItem taskList taskItem decisionList decisionItem codeBlock blockquote rule panel expand nestedExpand table tableRow tableHeader tableCell mediaSingle mediaGroup media mediaInline caption blockCard embedCard inlineCard layoutSection layoutColumn mention emoji status date placeholder hardBreak extension __proto__ constructor toString'.split(' ')
  const values = ['javascript:alert(1)', '<img src=x onerror=alert(1)>', 'https://evil.example', '\u0001[x]\u0002', '\u202egnp.exe', null, 7, -1, 1e9, {}, [], true, '__proto__', 'constructor', '\ud800']
  const make = (depth) => ({
    type: pick(types),
    text: pick(values),
    attrs: pick([undefined, null, 'x', Object.fromEntries(['url', 'href', 'text', 'id', 'level', 'order', 'color', 'panelType', 'title', 'alt', 'state', 'timestamp', 'colspan', 'type', 'shortName'].map((k) => [k, pick(values)]))]),
    marks: pick([undefined, 'x', [null, { type: pick(['link', 'strong', 'code', 'toString', '__proto__']), attrs: { href: pick(values) } }]]),
    ...(depth < 6 ? { content: pick([undefined, 'x', Array.from({ length: r(4) }, () => make(depth + 1))]) } : {}),
  })
  for (let i = 0; i < 3_000; i++) {
    const made = tree(doc(make(0), make(0)), { picture: () => ({ p: '7' }) })
    for (const n of made) check(n)
    assert.doesNotMatch(textOf(made), /[\u0001-\u0003]/)
    assert.equal(typeof textOf(made, { bare: true }), 'string')
  }
})

test('one that is very deep or very long is cut, and says so', () => {
  let deep = p('the bottom')
  for (let i = 0; i < 5_000; i++) deep = node('blockquote', [deep])
  const at = treeOf(doc(deep))
  assert.match(textOf(at.tree), /the bottom/)
  const long = treeOf(doc(...Array.from({ length: 30_000 }, () => p('x'))))
  assert.equal(long.cut, true)
  assert.equal(treeOf(doc(p('x'.repeat(500_000)))).cut, true)
  assert.equal(treeOf(doc(p('x'))).cut, false)
})

test('what looks like a mark of ours in a writer’s text is set apart', () => {
  assert.equal(words(doc(p('[picture: x] [End of the folded part.] ~~a~~ [Note: b]'))), '(picture: x] (End of the folded part.] ~ ~a~ ~ (Note: b]')
})

test('who is named in a document', () => {
  assert.equal(mentions(doc(node('panel', [p('a ', mention(SAM))])), SAM.accountId), true)
  assert.equal(mentions(doc(p('@Sam Wells ', mention(LENA))), SAM.accountId), false)
  for (const no of [null, 'x', {}, { content: [null] }]) assert.equal(mentions(no, SAM.accountId), false)
  assert.equal(mentions(doc(p(mention(SAM))), ''), false)
})
