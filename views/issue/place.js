// Where the page stands. With room for both, the issue and its comments are two columns that scroll by themselves; without it they are one.
// issue.css says which it is. Here: what is new is in sight when the page opens, the place that is read stays when the one becomes the
// other (as when the notes open beside it), the keys scroll without a press before, and the notes' numbers stand in both columns.

const $ = (id) => document.getElementById(id)
const page = $('issue')
const COLUMNS = [$('about'), $('talk')]
const [, talk] = COLUMNS

let wide = false
/** `focus` below gave the keys to what scrolls. */
let keys = false
/** Until the person moves something, the page may put what is new in sight. */
let opening = true
/** What stands in sight in place of what is new: the comment that a mail is about, or null. */
let target = null
/** What was at the top of a column when the person last moved it: { el, top }. The last one moved is the last in the map. */
const at = new Map()
/** Where this file put a scroller, so that it is not taken for the person's doing. */
const put = new WeakMap()

const topOf = (el) => el.getBoundingClientRect().top
function scroll(el, to) {
  el.scrollTop = to
  put.set(el, el.scrollTop)
}

/** Puts what is new in sight, or the comment the page was opened for: all of it, or its beginning. In one column the page opens at its top. */
function show() {
  const box = target?.isConnected ? target : $('new')
  if (!wide || box.hidden) return
  const [c, b] = [talk.getBoundingClientRect(), box.getBoundingClientRect()]
  const by = Math.min(b.bottom - c.bottom + 16, b.top - c.top - 12)
  if (by > 0 || b.top < c.top) scroll(talk, talk.scrollTop + by)
}

/** From now on it is this one that the page opens at. */
export function aim(el) {
  target = el
  if (el) opening = true
}
/** Something was drawn: above what is new it may have pushed that away. */
export const settle = () => opening && show()
/** All is drawn: from here on nothing moves by itself. */
export const opened = () => (opening = false)
/** The page begins anew, with another text or none. */
export function begin() {
  opening = true
  target = null
  at.clear()
}

for (const type of ['pointerdown', 'keydown', 'wheel', 'touchmove']) addEventListener(type, opened, { capture: true, passive: true })

document.addEventListener('scroll', ({ target }) => {
  if (target !== page && !COLUMNS.includes(target)) return
  if (Math.abs(target.scrollTop - (put.get(target) ?? -9)) < 2) return
  put.delete(target)
  opened()
  const { left, top, width } = target.getBoundingClientRect()
  const el = document.elementFromPoint(left + width / 2, top + 14)?.closest('.body > *, .comment, .news, section, #about > *')
  const column = el && COLUMNS.find((c) => c.contains(el))
  if (!column) return
  at.delete(column)
  at.set(column, { el, top: topOf(el) - top })
}, { capture: true, passive: true })

function back(scroller, place) {
  if (place?.el.isConnected) scroll(scroller, scroller.scrollTop + topOf(place.el) - topOf(scroller) - place.top)
}

let width = 0
function layout() {
  const now = getComputedStyle(page).display === 'grid'
  const flips = now !== wide
  if (flips) {
    wide = now
    // What scrolls can be reached by the keys, and only that.
    for (const el of [page, ...COLUMNS]) el.removeAttribute('tabindex')
    for (const el of wide ? COLUMNS : [page]) el.tabIndex = 0
  }
  // With another width the lines above are more or fewer.
  if (flips || page.clientWidth !== width) {
    width = page.clientWidth
    if (wide) {
      for (const [column, place] of at) back(column, place)
      if (!at.has(talk)) show()
    } else back(page, [...at.values()].at(-1))
    // What is selected is what the person is at.
    const s = getSelection()
    const el = s.isCollapsed ? null : s.getRangeAt(0).startContainer.parentElement
    if (el && page.contains(el)) el.scrollIntoView({ block: flips ? 'center' : 'nearest' })
    if (flips && keys) focus()
  }
  numbers()
}

/** The keys are in the page and on nothing in it: they scroll the issue, as they do in a page that scrolls as a whole. */
function focus() {
  if (!document.hasFocus() || (document.activeElement !== document.body && !keys)) return
  const el = wide ? COLUMNS[0] : page
  keys = true
  // Not a place the person went to: no ring around it.
  el.dataset.still = ''
  el.addEventListener('blur', () => {
    delete el.dataset.still
    keys = false
  }, { once: true })
  el.focus({ preventScroll: true })
}
addEventListener('focus', () => setTimeout(focus))

// ---- the notes' numbers --------------------------------------------------------------------------------------------------------

const LINE = 19
/** By note: the column of its text, and the text. */
const texts = new Map()

/**
 * agentloft puts every number at the left of the one element that takes the notes (`takeTextNotes`), which here is both columns. Those of
 * the comments are moved to the left of theirs. Which text a number is of say the highlights, made in the same order; while one of them
 * stands out it is in a highlight of its own, and what was found before counts. In a browser without highlights they stay at the left.
 */
function numbers() {
  const buttons = [...page.querySelectorAll(':scope > .al-note-numbers > button')]
  if (!buttons.length) return
  const move = (b, x, y) => {
    const [left, top] = [`${x}px`, `${y}px`]
    if (b.style.left !== left) b.style.left = left
    if (b.style.top !== top) b.style.top = top
  }
  const marked = [...(globalThis.CSS?.highlights?.get('al-note') ?? [])]
  if (marked.length === buttons.length) {
    texts.clear()
    for (const [i, b] of buttons.entries()) texts.set(b.dataset.note, marked[i])
  }
  const zero = page.getBoundingClientRect()
  for (const column of COLUMNS) {
    let last = -Infinity
    const own = buttons.flatMap((b) => {
      const range = texts.get(b.dataset.note)
      const y = !b.hidden && range && column.contains(range.startContainer) ? range.getClientRects()[0]?.top : undefined
      return y === undefined ? [] : [{ b, y }]
    })
    for (const { b, y } of own.sort((x, z) => x.y - z.y)) {
      if (!wide) {
        move(b, 0, 0)
        continue
      }
      last = Math.max(y + 2, last + LINE)
      const [x0, y0] = b.style.translate.split(' ').map(parseFloat)
      const x = column.getBoundingClientRect().left - zero.left + (column === talk ? 5 : 10)
      move(b, x - x0, last - zero.top - (y0 || 0))
    }
  }
}

new MutationObserver((list) => {
  if (list.some(({ target, addedNodes }) => target.closest?.('.al-note-numbers') || [...addedNodes].some((n) => n.className === 'al-note-numbers'))) numbers()
}).observe(page, { subtree: true, childList: true, attributes: true, attributeFilter: ['style', 'hidden'] })
const sizes = new ResizeObserver(layout)
for (const el of [page, ...COLUMNS]) sizes.observe(el)
