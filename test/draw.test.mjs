// The page's drawing: only the listed elements and attributes, whatever the tree says. With the least of a document it needs.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { draw } from '../views/issue/draw.js'

class El {
  constructor(tag) {
    Object.assign(this, { tag, kids: [], attrs: {}, dataset: {} })
  }
  append(...kids) {
    this.kids.push(...kids)
  }
  setAttribute(name, value) {
    this.attrs[name] = value
  }
}
const doc = { createElement: (tag) => new El(tag), createDocumentFragment: () => new El('#') }
const links = []
const pictures = []
const drawn = (nodes) => draw(nodes, { link: (_, href) => links.push(href), picture: (_, id) => pictures.push(id) }, doc).kids
const tags = (kids) => kids.map((k) => (typeof k === 'string' ? k : [k.tag, ...tags(k.kids)]))

test('no other element, and no attribute as it was sent', () => {
  const bad = ['script', 'iframe', 'img onerror', 'style', 'object', 'form', 'svg', 'constructor', '__proto__', undefined, 7]
  assert.deepEqual(drawn([...bad.map((t) => ({ t, c: ['x'] })), null, 7, {}]), [])
  const [p] = drawn([{ t: 'p', a: { onclick: 'x', style: 'x', class: 'comment', id: 'title', kind: 'evil' }, c: ['<b>x</b>'] }])
  assert.deepEqual([p.attrs, p.dataset, p.kids, p.className, p.id], [{}, {}, ['<b>x</b>'], undefined, undefined])
  const [a, b] = drawn([{ t: 'a', a: { href: 'javascript:alert(1)' }, c: ['x'] }, { t: 'a', a: { href: 'https://x.example/', goes: 'x.example' }, c: ['x'] }])
  assert.deepEqual([a.attrs, b.attrs.href, b.dataset, links], [{}, undefined, { goes: 'x.example' }, ['https://x.example/']])
  const [status, panel] = drawn([{ t: 'span', a: { kind: 'status', colour: 'url(x)' } }, { t: 'div', a: { kind: 'panel', panel: 'constructor' } }])
  assert.deepEqual([status.dataset, panel.dataset], [{ kind: 'status', colour: 'neutral' }, { kind: 'panel' }])
})

test('headings leave no level out; a wide table can be reached by the keys; a picture waits in its place', () => {
  assert.deepEqual(tags(drawn([{ t: 'h4', c: ['a'] }, { t: 'h6', c: ['b'] }, { t: 'h4', c: ['c'] }])), [['h3', 'a'], ['h4', 'b'], ['h3', 'c']])
  const [wide] = drawn([{ t: 'table', c: [{ t: 'tr', c: [{ t: 'td', a: { colspan: 1e9, rowspan: 2 }, c: ['x'] }] }] }])
  assert.deepEqual([wide.className, wide.tabIndex, wide.attrs.role], ['wide', 0, 'region'])
  const td = wide.kids[0].kids[0].kids[0]
  assert.deepEqual([td.colSpan, td.rowSpan], [undefined, 2])
  const [pic] = drawn([{ t: 'img', a: { p: '77', alt: 'log.png', src: 'https://x.example/a' } }])
  assert.deepEqual([pic.tag, pic.attrs, pictures], ['span', { role: 'img', 'aria-label': 'log.png' }, ['77']])
})

test('a tree without an end is not followed', () => {
  let n = { t: 'p', c: ['x'] }
  for (let i = 0; i < 5_000; i++) n = { t: 'div', c: [n] }
  assert.equal(drawn([n]).length, 1)
})
