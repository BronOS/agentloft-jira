// One issue: its facts, its description, its files and its comments, the oldest first. The backend (issues.js) says what there is; the page
// draws a text once and keeps it, so that the scroll place and the person's notes stay when something new comes.

import { takeTextNotes, view } from '/sdk/1/view.js'
import { draw, fill, place } from './draw.js'
import { link } from './links.js'

const $ = (id) => document.getElementById(id)
const el = (tag, className = '', text = '') => Object.assign(document.createElement(tag), { className, textContent: text })
const button = (text, press) => {
  const b = el('button', 'al-small', text)
  b.type = 'button'
  b.addEventListener('click', press)
  return b
}
const plural = (n, one, many) => (n === 1 ? one : many.replace('#', String(n)))
const sizeText = (n) => (n === null ? '' : n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`)

await view.ready
const send = (message) => view.post(message).catch(() => {})

/** The texts, by `description` or a comment's id: { body, says, version }. */
const texts = new Map()
/** The comments' boxes, by id. */
const boxes = new Map()
/** Where a picture goes, by attachment, and those that came. */
const places = new Map()
const got = new Map()
let version = 0
let first = true
let reading = false
let again = false
let order = []

// ---- what the backend says -------------------------------------------------------------------------------------------------

function show(head) {
  // Read anew, as after the backend was started again: what is here stays until it is there.
  if (head.state === 'loading' && texts.size) return
  tell(head)
  $('issue').hidden = head.state !== 'ready'
  if (head.state !== 'ready') return clear()
  version = head.version
  $('title').textContent !== head.title && ($('title').textContent = head.title)
  facts(head)
  changes(head.changes)
  for (const [id, p] of Object.entries(head.got)) picture(id, p)
  files(head)
  comments(head)
  void read()
}

/** Not to be shown any more, or not there yet. */
function clear() {
  for (const id of ['title', 'facts', 'changes', 'description', 'files', 'comments', 'news']) $(id).replaceChildren()
  for (const map of [texts, boxes, places, got]) map.clear()
  order = []
  first = true
}

let slow
function tell({ state, notice }) {
  $('notice').hidden = !notice
  if (notice) {
    $('notice').dataset.tone = 'warn'
    $('notice-title').textContent = notice.title
    $('notice-text').textContent = notice.text
    $('notice-actions').hidden = !notice.again
  }
  $('waiting').hidden = state !== 'loading'
  clearTimeout(slow)
  if (state !== 'loading') return
  $('waiting').textContent = 'Reading the issue from Jira…'
  slow = setTimeout(() => ($('waiting').textContent = 'Reading the issue from Jira… It takes longer than usual. The issue comes by itself.'), 6_000)
}
$('again').addEventListener('click', () => send({ do: 'again' }))

// ---- around the texts ----------------------------------------------------------------------------------------------------------

let factsSay = ''
function facts(h) {
  const says = JSON.stringify([h.key, h.type, h.project, h.status, h.colour, h.assignee, h.priority, h.reporter])
  if (says === factsSay && $('facts').childElementCount) return
  factsSay = says
  const status = el('span', '', h.status)
  status.dataset.kind = 'status'
  status.dataset.colour = h.colour
  const who = (p, none) => (p ? (p.me ? 'You' : p.name) : none)
  const rows = [
    ['Issue', [h.key, h.type && `, ${h.type.toLowerCase()}`, h.project && ` in ${h.project}`].filter(Boolean).join('')],
    ['Status', h.status && status],
    ['Assigned to', who(h.assignee, 'Nobody')],
    ['Priority', h.priority],
    ['Reported by', who(h.reporter, '')],
  ]
  $('facts').replaceChildren(
    ...rows.flatMap(([name, value]) => {
      if (!value) return []
      const dd = el('dd')
      dd.append(value)
      const row = el('div')
      row.append(el('dt', '', name), dd)
      return [row]
    }),
  )
}

function when(time) {
  const at = new Date(time)
  const now = new Date()
  const day = at.toDateString() === now.toDateString() ? {} : { day: 'numeric', month: 'short', ...(at.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) }
  return at.toLocaleString(undefined, { ...day, hour: '2-digit', minute: '2-digit' })
}
function timeOf(iso) {
  const time = el('time', '', when(iso))
  time.dateTime = iso
  time.title = new Date(iso).toLocaleString()
  return time
}
const newMark = () => el('span', 'new', 'New')

/** What somebody did beside commenting since the person last looked. */
function changes(list) {
  $('changes').hidden = !list.length
  $('changes').replaceChildren(
    ...list.map(({ text, time }) => {
      const li = el('li')
      li.append(newMark(), el('span', '', text), ...(time ? [timeOf(time)] : []))
      return li
    }),
  )
}

const on = {
  link,
  picture(at, id) {
    if (got.has(id)) return void queueMicrotask(() => fill(at, view.blobUrl(got.get(id).ref), got.get(id)))
    places.set(id, [...(places.get(id) ?? []), at])
  },
}
function picture(id, p) {
  got.set(id, p)
  for (const at of places.get(id) ?? []) if (at.isConnected) fill(at, view.blobUrl(p.ref), p)
  places.delete(id)
}

let filesSay = ''
function files({ files: list, more, pictures }) {
  $('attached').hidden = !list.length
  const says = JSON.stringify([list, more])
  if (says !== filesSay || !$('files').childElementCount) {
    filesSay = says
    const names = el('ul', 'files')
    for (const f of list) {
      const li = el('li', '', f.name)
      if (f.size !== null) li.append(el('span', '', sizeText(f.size)))
      names.append(li)
    }
    if (more) names.append(el('li', '', `and ${more} more`))
    // Those that the text shows already are not shown twice.
    const loose = list.filter((f) => f.picture && !f.inText).map((f) => {
      const box = el('figure')
      box.append(place({ p: f.id, alt: f.name }, on), el('figcaption', '', f.name))
      return box
    })
    const shown = el('div', 'loose')
    shown.append(...loose)
    const line = el('div', 'line')
    line.id = 'pictures'
    $('files').replaceChildren(names, line, ...(loose.length ? [shown] : []))
  }
  const line = $('pictures')
  const { busy, failed, later, rest, left } = pictures
  const says2 = busy || !left ? [] : failed ? [plural(failed, 'A picture could not be shown. Open in Jira has it.', '# pictures could not be shown. Open in Jira has them.'), later && 'Try again'] : rest ? [plural(rest, 'A picture is not shown yet.', '# pictures are not shown yet.'), 'Show more'] : []
  line.hidden = !says2.length
  if (line.dataset.says === says2.join()) return
  line.dataset.says = says2.join()
  line.replaceChildren(...(says2.length ? [el('span', '', says2[0]), ...(says2[1] ? [button(says2[1], () => send({ do: 'pictures' }))] : [])] : []))
}

function comments({ comments: list, left }) {
  const total = list.length + left
  $('count').textContent = total ? plural(total, '1 comment', '# comments') : 'No comments yet'
  $('left').hidden = !left
  $('left').textContent = left ? `The newest ${list.length} are here. The others are in Jira.` : ''
  const there = new Set(list.map((c) => c.id))
  for (const [id, box] of boxes) {
    if (there.has(id)) continue
    box.remove()
    boxes.delete(id)
    texts.delete(id)
  }
  const came = []
  let before = null
  for (const c of list.toReversed()) {
    let box = boxes.get(c.id)
    if (!box) {
      box = el('article', 'comment')
      box.append(el('header'), el('div', 'body'))
      boxes.set(c.id, box)
      if (!first && !c.mine) came.push(c)
    }
    head(box, c)
    if (box.nextElementSibling !== before || !box.isConnected) $('comments').insertBefore(box, before)
    before = box
  }
  order = list.map((c) => c.id)
  if (came.length) news(came[0])
}

function head(box, c) {
  const says = JSON.stringify([c.who, c.mine, c.time, c.edited, c.tag, c.isNew])
  if (box.dataset.says === says) return
  box.dataset.says = says
  const who = c.mine ? 'You' : c.who
  box.toggleAttribute('data-new', c.isNew)
  box.setAttribute('aria-label', `${who}${c.time ? `, ${when(c.time)}` : ''}${c.isNew ? ', new' : ''}`)
  const small = [c.edited && 'edited', c.tag].filter(Boolean)
  box.firstElementChild.replaceChildren(el('h3', '', who), ...(c.time ? [timeOf(c.time)] : []), ...small.map((s) => el('small', '', s)), ...(c.isNew ? [newMark()] : []))
}

/** One came while the page is open. Nothing moves by itself. */
function news(c) {
  const go = button('Show it', () => {
    boxes.get(c.id)?.scrollIntoView({ block: 'start' })
    $('news').replaceChildren()
  })
  const hide = button('Dismiss', () => $('news').replaceChildren())
  hide.className = 'al-small al-ghost'
  $('news').replaceChildren(el('span', '', `A new comment from ${c.who}`), go, hide)
}

// ---- the texts -----------------------------------------------------------------------------------------------------------------

/** One after another: the description, then the newest comments first. */
async function read() {
  if (reading) return void (again = true)
  reading = true
  do {
    again = false
    for (const part of ['description', ...order.toReversed()]) {
      if (texts.get(part)?.version === version) continue
      const said = await view.request({ do: 'body', part }).catch(() => null)
      if (said) write(part, said)
    }
  } while (again)
  reading = false
  // Only what is here the person can have seen.
  if (['description', ...order].every((part) => texts.get(part)?.version === version)) void send({ do: 'drawn', version })
  if (first && order.length) {
    first = false
    // To what is new, when it is out of sight.
    const at = document.querySelector('.comment[data-new]')
    if (at && scrollY === 0 && at.getBoundingClientRect().top > innerHeight * 0.75) at.scrollIntoView({ block: 'center' })
  }
  first = false
}

function write(part, { tree, cut, version }) {
  const body = part === 'description' ? $('description') : boxes.get(part)?.lastElementChild
  if (!body) return
  const says = JSON.stringify([tree, cut])
  const was = texts.get(part)
  texts.set(part, { says, version })
  // The same words stay as they are, with the notes on them.
  if (was?.says === says) return
  body.replaceChildren(draw(tree, on))
  if (!tree.length) body.append(el('p', 'aside', part === 'description' ? 'It has no description.' : 'This comment has no text.'))
  if (cut) body.append(el('p', 'aside', 'It is too long to be shown in full. The rest is in Jira.'))
}

// ---- the start -----------------------------------------------------------------------------------------------------------------

view.onMessage((message) => {
  if (message?.head) show(message.head)
  if (message?.picture) picture(message.picture.id, message.picture)
  if (message?.hello) void hello()
})
let greeting = false
const hello = async () => {
  if (greeting) return
  greeting = true
  const head = await view.request({ do: 'hello' }).catch(() => null)
  greeting = false
  if (head) show(head)
}
view.onReconnect(() => void hello())
tell({ state: 'loading', notice: null })
takeTextNotes($('issue'))
await hello()
