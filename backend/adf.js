// Jira's document format (ADF) as a tree of allowed elements, and that tree as text. The page draws the tree (views/issue/draw.js) and an
// agent gets the text of it, so they say the same.
//
// The format: https://developer.atlassian.com/cloud/jira/platform/apis/document/structure/. Whoever wrote an issue chose what is in it:
// nothing of it is taken but what is listed here, each text as text and each address through `safeHref`. A node that is not known shows
// its text.
//
// A tree is a list of strings and { t, a?, c? }: an element, what is said of it, and what is in it.

import { clean, visible } from './clean.js'
import { elsewhere, safeHref } from './hosts.js'

const MAX_DEPTH = 40
/** Of one document. */
const MAX_NODES = 20_000
const MAX_TEXT = 400_000

const PANELS = { info: 'info', note: 'note', warning: 'warning', error: 'error', success: 'success', tip: 'success', custom: 'info' }
const PANEL_WORDS = { info: 'Info', note: 'Note', warning: 'Warning', error: 'Error', success: 'Success' }
const COLOURS = new Set(['neutral', 'purple', 'blue', 'red', 'yellow', 'green'])
const MARKS = { strong: 'strong', em: 'em', strike: 's', underline: 'u', code: 'code' }
const INLINE = new Set(['text', 'hardBreak', 'mention', 'emoji', 'inlineCard', 'status', 'date', 'placeholder', 'mediaInline', 'inlineExtension'])

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)
const listOf = (v) => (Array.isArray(v) ? v.filter(isObject) : [])
const attrsOf = (n) => (isObject(n.attrs) ? n.attrs : {})

/**
 * @param {any} doc an ADF document, or a plain text
 * @param {{ me?: string, base?: string, picture?: (name: string) => { p: string, w?: number, h?: number } | null }} [o]
 *   `me`: the person's account id; `base`: the site, for relative links; `picture`: the attachment a media node shows, by its file name
 * @returns {{ tree: any[], cut: boolean }}
 */
export function treeOf(doc, o = {}) {
  let nodes = MAX_NODES
  let letters = MAX_TEXT
  let isCut = false

  const text = (value) => {
    let v = typeof value === 'string' ? visible(value.slice(0, letters + 1).toWellFormed()).replace(/(?![\n\t])\p{Cc}/gu, '') : ''
    if (v.length > letters) {
      v = v.slice(0, letters).toWellFormed()
      isCut = true
    }
    letters -= v.length
    return v
  }
  const el = (t, c, a) => ({ t, ...(a ? { a } : {}), ...(c ? { c } : {}) })
  const words = (value, max = 300) => text(clean(value, max))

  const many = (list, depth, each) => {
    const out = []
    for (const n of listOf(list)) {
      if (nodes-- <= 0 || letters <= 0) {
        isCut = true
        break
      }
      out.push(...each(n, depth))
    }
    return out
  }
  const inline = (list, depth) => many(list, depth, oneInline)
  const blocks = (list, depth) => many(list, depth, oneBlock)
  /** What a node holds, whichever it is: lines of text go into a paragraph. */
  const inside = (n, depth) => {
    const kids = listOf(n.content)
    if (!kids.length) return []
    if (!kids.every((k) => INLINE.has(k.type))) return blocks(kids, depth + 1)
    const c = inline(kids, depth + 1)
    return c.length ? [el('p', c)] : []
  }
  /** The same without the paragraph when it is the only one, as in a list or a cell. */
  const tight = (n, depth) => {
    const c = inside(n, depth)
    return c.length === 1 && c[0].t === 'p' ? c[0].c : c
  }

  function link(href, c) {
    const goes = safeHref(absolute(href))
    if (!goes) return c
    const to = elsewhere(goes, textOf(c, { bare: true }))
    return [el('a', c, { href: goes, ...(to ? { goes: to } : {}) })]
  }
  function absolute(href) {
    if (typeof href !== 'string' || !o.base || !/^\/(?!\/)/.test(href.trim())) return href
    return o.base + href.trim()
  }
  const card = (url) => {
    const href = safeHref(absolute(url))
    return href ? [el('a', [text(href)], { href })] : typeof url === 'string' ? [words(url)] : []
  }
  /** A file or a picture in the text: `alt` is its file name, and the only thing that ties it to an attachment. */
  function media(n) {
    const a = attrsOf(n)
    if (a.type === 'external') return typeof a.url === 'string' ? ['Picture on the web: ', ...card(a.url)] : []
    const name = clean(a.alt, 200) || clean(a.name, 200)
    const found = name && o.picture ? o.picture(name) : null
    if (found) return [el('img', null, { p: found.p, alt: text(name) })]
    return [el('span', [text(name || 'A file')], { kind: 'file' })]
  }

  function oneInline(n, depth) {
    const a = attrsOf(n)
    if (depth > MAX_DEPTH) return flat(n)
    switch (n.type) {
      case 'text':
        return marked(n)
      case 'hardBreak':
        return [el('br')]
      case 'mention': {
        const name = words(a.text, 120).replace(/^@?/, '@')
        return [el('span', [name === '@' ? '@someone' : name], { kind: o.me && a.id === o.me ? 'me' : 'mention' })]
      }
      case 'emoji':
        return [words(a.text, 40) || words(a.shortName, 40)].filter(Boolean)
      case 'inlineCard':
        return card(a.url)
      case 'status': {
        const shown = words(a.text, 100)
        return shown ? [el('span', [shown], { kind: 'status', colour: COLOURS.has(a.color) ? a.color : 'neutral' })] : []
      }
      case 'date': {
        const at = new Date(Number(a.timestamp))
        return a.timestamp && !Number.isNaN(at.getTime()) ? [el('span', [at.toISOString().slice(0, 10)], { kind: 'date' })] : []
      }
      case 'placeholder':
        return []
      case 'mediaInline':
        return media(n)
      default:
        if (Array.isArray(n.content)) return inline(n.content, depth + 1)
        return [words(a.text) || words(n.text)].filter(Boolean)
    }
  }

  function marked(n) {
    const shown = text(n.text)
    if (!shown) return []
    let c = [shown]
    let href
    for (const m of listOf(n.marks).slice(0, 10)) {
      if (Object.hasOwn(MARKS, m.type)) c = [el(MARKS[m.type], c)]
      else if (m.type === 'subsup') c = [el(attrsOf(m).type === 'sup' ? 'sup' : 'sub', c)]
      else if (m.type === 'link') href = attrsOf(m).href
    }
    return href === undefined ? c : link(href, c)
  }

  function oneBlock(n, depth) {
    const a = attrsOf(n)
    if (depth > MAX_DEPTH) return flat(n)
    if (INLINE.has(n.type)) {
      const c = oneInline(n, depth)
      return c.length ? [el('p', c)] : []
    }
    const items = (kids, kind) =>
      many(kids, depth + 1, (k, d) => {
        // A list of tasks in another one stands beside its items, not in one.
        if (!/Item$/.test(String(k.type))) return [el('li', oneBlock(k, d))]
        const state = kind === 'task' ? { done: attrsOf(k).state === 'DONE' } : {}
        return [el('li', kind === 'bullet' ? tight(k, d) : [...(kind === 'decision' ? [el('strong', ['Decision: '])] : []), ...tight(k, d)], kind === 'task' ? state : undefined)]
      })
    switch (n.type) {
      case 'paragraph': {
        const c = inline(n.content, depth + 1)
        return c.length ? [el('p', c)] : []
      }
      case 'heading': {
        // The issue's title is the page's h1, its parts are h2.
        const level = Math.min(6, Math.max(1, Math.trunc(Number(a.level)) || 1) + 2)
        const c = inline(n.content, depth + 1)
        return c.length ? [el(`h${level}`, c)] : []
      }
      case 'bulletList':
        return [el('ul', items(n.content, 'bullet'))]
      case 'orderedList': {
        const from = Number(a.order)
        return [el('ol', items(n.content, 'bullet'), Number.isInteger(from) && from > 1 && from < 100_000 ? { start: from } : undefined)]
      }
      case 'taskList':
        return [el('ul', items(n.content, 'task'), { kind: 'tasks' })]
      case 'decisionList':
        return [el('ul', items(n.content, 'decision'))]
      case 'codeBlock': {
        const code = many(n.content, depth + 1, (k) => [text(k.text)]).join('').replace(/\n+$/, '')
        return code ? [el('pre', [el('code', [code])])] : []
      }
      case 'blockquote':
        return [el('blockquote', inside(n, depth))]
      case 'rule':
        return [el('hr')]
      case 'panel':
        return [el('div', inside(n, depth), { kind: 'panel', panel: Object.hasOwn(PANELS, a.panelType) ? PANELS[a.panelType] : 'info' })]
      case 'expand':
      case 'nestedExpand':
        return [el('details', inside(n, depth), { title: words(a.title, 200) || 'Details' })]
      case 'table': {
        const rows = many(n.content, depth + 1, (r, d) => (r.type === 'tableRow' ? [el('tr', many(r.content, d + 1, cell))] : []))
        return rows.length ? [el('table', rows)] : []
      }
      case 'mediaSingle':
      case 'mediaGroup': {
        const c = many(n.content, depth + 1, (k, d) => (k.type === 'caption' ? [el('p', inline(k.content, d + 1), { kind: 'caption' })] : [el('p', oneInline(k.type === 'media' ? { ...k, type: 'mediaInline' } : k, d))]))
        return c.filter((x) => x.c.length)
      }
      case 'media': {
        const c = media(n)
        return c.length ? [el('p', c)] : []
      }
      case 'blockCard':
      case 'embedCard': {
        const c = card(a.url)
        return c.length ? [el('p', c)] : []
      }
      case 'layoutSection':
        return [el('div', many(n.content, depth + 1, (k, d) => [el('div', inside(k, d), { kind: 'column' })]), { kind: 'columns' })]
      default: {
        const c = inside(n, depth)
        if (c.length) return c
        const shown = words(a.text) || words(n.text)
        return shown ? [el('p', [shown])] : []
      }
    }
  }
  function cell(n, depth) {
    const a = attrsOf(n)
    const span = (v) => (Number.isInteger(v) && v > 1 && v <= 100 ? v : undefined)
    const [colspan, rowspan] = [span(a.colspan), span(a.rowspan)]
    return [el(n.type === 'tableHeader' ? 'th' : 'td', tight(n, depth), colspan || rowspan ? { ...(colspan ? { colspan } : {}), ...(rowspan ? { rowspan } : {}) } : undefined)]
  }
  /** Too deep to be drawn: its words. Without recursion, for that is what it is too deep for. */
  function flat(n) {
    const out = []
    const left = [n]
    while (left.length && nodes-- > 0 && letters > 0) {
      const k = left.pop()
      if (typeof k.text === 'string') out.push(text(k.text))
      for (const c of listOf(k.content).reverse()) left.push(c)
    }
    if (left.length) isCut = true
    const shown = out.filter(Boolean).join(' ')
    return shown ? [shown] : []
  }

  let tree = []
  if (typeof doc === 'string') {
    tree = text(doc).split(/\n{2,}/).filter((p) => p.trim()).map((p) => el('p', p.split('\n').flatMap((line, i) => (i ? [el('br'), line] : [line]))))
  } else if (isObject(doc)) tree = Array.isArray(doc.content) ? blocks(doc.content, 0) : blocks([doc], 0)
  // A block that was too deep is a bare text.
  return { tree: tree.map((n) => (typeof n === 'string' ? el('p', [n]) : n)), cut: isCut }
}

const BLOCK = new Set(['p', 'div', 'ul', 'ol', 'pre', 'blockquote', 'table', 'tr', 'h3', 'h4', 'h5', 'h6', 'details', 'hr'])
/** Around what is ours in the text until it is done. No text of an issue has these: `treeOf` takes them out. */
const OPEN = '\u0001'
const CLOSE = '\u0002'
const STRUCK = '\u0003'
/** The writer's own words where they look like our marks. */
const LIKE_OURS = /[[\uff3b\u3010\u3014\u27e6\u2772](?=\s*(?:folded\s+on|end\s+of\s+the\s+folded|picture\s*:|file\s*:|(?:info|note|warning|error|success)\s*:))/gi

/**
 * A tree as text. What is not a writer's own word is marked: a part the page folds, a picture, the kind of a panel in brackets, the
 * address behind a link after it, a struck out text between `~~`. `bare`: the writer's words alone, for a line in a list.
 */
export function textOf(nodes, { bare = false } = {}) {
  const out = []
  const ours = (words) => (bare ? words : `${OPEN}${words}${CLOSE}`)
  /** `x`: whether line ends are `kept`, whether it is `struck` out already. */
  const walk = (n, x) => {
    if (typeof n === 'string') return void out.push(x.kept ? n.replaceAll(' ', '\u00a0') : n.replace(/\s+/g, ' '))
    const a = n.a ?? {}
    const kids = (o = x) => {
      for (const c of n.c ?? []) walk(c, o)
    }
    if (n.t === 'br') return void out.push('\n')
    if (n.t === 'hr') return void out.push('\n---\n')
    if (bare && (n.t === 'img' || a.kind === 'file')) return
    if (n.t === 'img') return void out.push(ours(`picture: ${a.alt}`))
    if (a.kind === 'file') return void (out.push(OPEN, 'file: '), kids(), out.push(CLOSE))
    if (n.t === 'details') {
      if (bare) return void (out.push(`\n${a.title}\n`), kids())
      out.push(`\n${OPEN}Folded on the page: ${a.title}${CLOSE}\n`)
      kids()
      return void out.push(`\n${OPEN}End of the folded part.${CLOSE}\n`)
    }
    if (n.t === 'td' || n.t === 'th') {
      const from = out.length
      kids()
      // A row is one line.
      return void out.push(`${out.splice(from).join('').replace(/\s+/g, ' ').trim()} | `)
    }
    if (n.t === 'ul' || n.t === 'ol') {
      const from = out.length
      let i = a.start ?? 1
      for (const li of n.c ?? []) {
        const at = out.length
        for (const c of li.c ?? []) walk(c, x)
        const words = out.splice(at).join('').trim().replace(/\n+/g, '\n').replace(/\n/g, '\n\u00a0\u00a0')
        const sign = n.t === 'ol' ? `${i++}.` : a.kind === 'tasks' && li.a && !bare ? `${OPEN}${li.a.done ? 'x' : ' '}${CLOSE}` : '-'
        out.push(`\n${sign} ${words}`)
      }
      return void out.push(`${out.splice(from).join('')}\n\n`)
    }
    const edge = BLOCK.has(n.t) ? (n.t === 'tr' || n.t === 'div' ? '\n' : '\n\n') : ''
    if (n.t !== 'tr') out.push(edge)
    if (a.kind === 'panel') out.push(ours(`${PANEL_WORDS[a.panel]}:`), ' ')
    if (n.t === 'tr') out.push('| ')
    if (n.t === 's' && !bare && !x.struck) {
      out.push(STRUCK)
      kids({ ...x, struck: true })
      out.push(STRUCK)
    } else if (n.t === 'a' && !bare) {
      const from = out.length
      kids()
      const words = out.splice(from).join('')
      const said = words.trim()
      // Only words that are the whole address say where it goes.
      out.push(words, safeHref(said) === a.href || `mailto:${said}` === a.href ? '' : ` <${a.href.length > 300 ? `${a.href.slice(0, 300)}…` : a.href}>`)
    } else kids(n.t === 'pre' ? { ...x, kept: true } : x)
    out.push(edge)
  }
  for (const n of nodes) walk(n, { kept: false, struck: false })
  const text = out
    .join('')
    .replace(/[ \t]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replaceAll('\u00a0', ' ')
    .trim()
  if (bare) return text.replaceAll(OPEN, '').replaceAll(CLOSE, '')
  return text.replace(LIKE_OURS, '(').replace(/~(?=~)/g, '~ ').replaceAll(OPEN, '[').replaceAll(CLOSE, ']').replaceAll(STRUCK, '~~')
}

/** Whether a document names a person, and the first words of it, without making a tree. */
export function mentions(doc, accountId) {
  if (!accountId) return false
  let left = MAX_NODES
  const stack = [doc]
  while (stack.length && left-- > 0) {
    const n = stack.pop()
    if (!isObject(n)) continue
    if (n.type === 'mention' && attrsOf(n).id === accountId) return true
    if (Array.isArray(n.content)) for (const c of n.content) stack.push(c)
  }
  return false
}
