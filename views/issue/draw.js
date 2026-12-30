// A text's tree (backend/adf.js) as elements, made one by one. The tree is clean when it comes. This looks at it once more and takes only
// what is listed here, so that a slip there is not a hole here: no other element, no attribute as it was sent, no style, no address in the
// page, and never a text as HTML.

const TAGS = new Set('p h3 h4 h5 h6 ul ol li pre code blockquote hr br div details table tr th td strong em s u sub sup a span'.split(' '))
const KINDS = new Set(['me', 'mention', 'status', 'date', 'file', 'panel', 'columns', 'column', 'tasks', 'caption'])
const COLOURS = new Set(['neutral', 'purple', 'blue', 'red', 'yellow', 'green'])
const PANELS = { info: 'Info', note: 'Note', warning: 'Warning', error: 'Error', success: 'Success' }
const MOST_DEEP = 200

const count = (v, max) => (Number.isInteger(v) && v > 0 && v <= max ? v : undefined)

/**
 * @param {any[]} nodes
 * @param {{ link: (el: HTMLElement, href: string) => void, picture: (el: HTMLElement, id: string) => void }} on
 *   `link` gives an element that leads somewhere its keys; `picture` keeps the place of a picture that may come
 * @returns {DocumentFragment}
 */
export function draw(nodes, on, doc = document) {
  // Its headings start below the page's own and leave no level out, whichever the writer took for their size.
  const levels = [...levelsOf(nodes)].sort()
  const tagOf = (t) => (levels.includes(t) ? `h${3 + levels.indexOf(t)}` : t)
  const into = (parent, list, depth) => {
    for (const n of Array.isArray(list) ? list : []) {
      if (typeof n === 'string') parent.append(n)
      else if (n?.t === 'img') parent.append(place(n.a ?? {}, on, doc))
      else if (TAGS.has(n?.t) && depth < MOST_DEEP) parent.append(one(n, depth))
    }
    return parent
  }
  const one = (n, depth) => {
    const a = n.a ?? {}
    const el = doc.createElement(tagOf(n.t))
    if (KINDS.has(a.kind)) el.dataset.kind = a.kind
    if (a.kind === 'status') el.dataset.colour = COLOURS.has(a.colour) ? a.colour : 'neutral'
    if (a.kind === 'panel' && Object.hasOwn(PANELS, a.panel)) {
      el.dataset.panel = a.panel
      el.setAttribute('role', 'note')
      el.setAttribute('aria-label', PANELS[a.panel])
    }
    if (n.t === 'ol' && count(a.start, 1e6)) el.start = a.start
    if (n.t === 'li' && typeof a.done === 'boolean') {
      const box = doc.createElement('span')
      box.className = 'box'
      box.setAttribute('role', 'img')
      box.setAttribute('aria-label', a.done ? 'Done' : 'Not done')
      if (a.done) el.dataset.done = ''
      el.append(box)
    }
    if (n.t === 'td' || n.t === 'th') {
      if (count(a.colspan, 100)) el.colSpan = a.colspan
      if (count(a.rowspan, 100)) el.rowSpan = a.rowspan
    }
    if (n.t === 'details') el.append(Object.assign(doc.createElement('summary'), { textContent: typeof a.title === 'string' ? a.title : 'Details' }))
    if (n.t === 'a' && typeof a.href === 'string' && /^(https?|mailto):/.test(a.href)) {
      // Without `href` a browser can neither look it up beforehand, nor follow it by itself, nor drag it out.
      el.setAttribute('role', 'link')
      el.tabIndex = 0
      if (typeof a.goes === 'string') el.dataset.goes = a.goes
      on.link(el, a.href)
    }
    into(el, n.c, depth + 1)
    if (n.t !== 'table') return el
    // One that is wider than the page scrolls by itself, by the keys too.
    const wide = doc.createElement('div')
    wide.className = 'wide'
    wide.tabIndex = 0
    wide.setAttribute('role', 'region')
    wide.setAttribute('aria-label', 'Table')
    wide.append(el)
    return wide
  }
  return into(doc.createDocumentFragment(), nodes, 0)
}

function levelsOf(nodes, found = new Set(), depth = 0) {
  if (depth < MOST_DEEP) {
    for (const n of Array.isArray(nodes) ? nodes : []) {
      if (/^h[3-6]$/.test(n?.t)) found.add(n.t)
      if (n?.c) levelsOf(n.c, found, depth + 1)
    }
  }
  return found
}

/** Where a picture is, or would be: its name in a box. */
export function place(a, on, doc = document) {
  const name = typeof a.alt === 'string' && a.alt ? a.alt : 'Picture'
  const el = doc.createElement('span')
  el.className = 'pic'
  el.setAttribute('role', 'img')
  el.setAttribute('aria-label', name)
  // Drawn by the style sheet, so that it is no text of the issue that a note could be on.
  el.dataset.alt = name
  if (typeof a.p === 'string') on.picture(el, a.p)
  return el
}

/** The picture in its place, no larger than it is. */
export function fill(el, url, { width, height }, doc = document) {
  const img = doc.createElement('img')
  img.alt = img.title = el.getAttribute('aria-label')
  img.decoding = 'async'
  img.draggable = false
  img.width = width
  img.height = height
  img.src = url
  el.replaceWith(img)
}
