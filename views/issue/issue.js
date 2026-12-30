// One issue: its facts, its description and its files, and beside them its comments, the oldest first, with what is new in a box at the end. The backend (issues.js) says what there is; the page
// draws a text once and keeps it, so that the scroll place and the person's notes stay when something new comes.

import { takeTextNotes, view } from '/sdk/1/view.js'
import { draw, fill, place } from './draw.js'
import { link } from './links.js'
import { aim, begin, opened, settle } from './place.js'
import { due, initials, isUrgent, mailSays, newSince, placesOf, when } from './words.js'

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
/** The comments, by id: { box, head, body }. */
const boxes = new Map()
/** Where a picture goes, by attachment, and those that came. */
const places = new Map()
const got = new Map()
let version = 0
let first = true
let reading = false
let again = false
let order = []
/** The comments that stood open. */
let open = new Set()
/** Pictures are on their way. */
let coming = false

// ---- what the backend says -------------------------------------------------------------------------------------------------

function show(head) {
  both(head.mail)
  // Read anew, as after the backend was started again: what is here stays until it is there.
  if (head.state === 'loading' && texts.size) return
  tell(head)
  $('issue').hidden = head.state !== 'ready'
  if (head.state !== 'ready') return clear()
  version = head.version
  $('title').textContent !== head.title && ($('title').textContent = head.title)
  facts(head)
  coming = head.pictures.busy
  for (const [id, p] of Object.entries(head.got)) picture(id, p)
  files(head)
  changes(head)
  comments(head)
  find(head)
  settle()
  if (!first && !coming) opened()
  void read()
}

/** Not to be shown any more, or not there yet. */
function clear() {
  for (const id of ['kind', 'title', 'line', 'facts', 'description', 'files', 'folded', 'recent', 'changes', 'fresh', 'news']) $(id).replaceChildren()
  for (const map of [texts, boxes, places, got]) map.clear()
  order = []
  open = new Set()
  first = true
  found = null
  $('more').open = $('earlier').open = false
  begin()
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

// ---- the mail it was opened for ------------------------------------------------------------------------------------------------

let mail
/** What the strip says of the mail. A line on why the mail did not open stays until the next press. */
let mailLine = ''
const [showsIssue, showsMail] = document.getElementsByName('shows')
function both(now) {
  $('both').hidden = !now
  if (now?.n !== mail?.n) {
    showsIssue.checked = true
    mailLine = ''
  }
  mail = now
  if (!mail) return
  $('named').textContent = `Issue ${mail.name}`.trim()
  // Until the issue is there nobody knows what the mail is about.
  const { text, time, at } = mailSays(mail)
  const says = mailLine || `${text} ${time}`
  if ($('said').textContent === says) return
  if (mailLine) return $('said').replaceChildren(mailLine)
  const clock = el('time', '', time)
  clock.dateTime = at
  $('said').replaceChildren(`${text} `, clock)
}
/** A press, or an arrow key: the mail's view comes, and this one goes. */
showsMail.addEventListener('change', async () => {
  const { n } = mail
  const said = await view.request({ do: 'mail' }).catch(() => ({ failed: 'The mail could not be opened. Try once more.' }))
  if (!said?.failed || mail?.n !== n) return
  showsIssue.checked = true
  mailLine = said.failed
  both(mail)
})
showsIssue.addEventListener('change', () => {
  mailLine = ''
  both(mail)
})

/** Which mail the page has stood at the comment of. */
let found = null
/** With room for both columns the page opens at the comment its mail is about, when that is not in what is new. */
function find({ mail, comments: list }) {
  if (!mail || found === mail.n) return
  found = mail.n
  const about = mail.about?.comment
  // The newest is in sight with what is new, if it is.
  const newest = list.at(-1)
  aim((about !== newest?.id || !newest?.isNew) && boxes.get(about)?.box || null)
}

// ---- around the texts ----------------------------------------------------------------------------------------------------------

/** With a space between, for what is copied or quoted: the page has gaps there. */
const spaced = (list) => list.flatMap((at, n) => (n ? [' ', at] : [at]))
const status = (name, colour) => {
  const at = el('span', '', name)
  at.dataset.kind = 'status'
  at.dataset.colour = colour
  return at
}

let factsSay = ''
/** The ones that matter in a line, the others behind "More". */
function facts(h) {
  const over = h.due ? due(h.due, h.colour === 'green') : null
  const times = [h.created, h.updated].map((t) => (t ? when(t) : ''))
  const says = JSON.stringify([h.type, h.project, h.status, h.colour, h.assignee, h.priority, h.reporter, over, times, h.labels])
  if (says === factsSay && $('line').childElementCount) return
  factsSay = says
  $('kind').textContent = [h.type || 'Issue', h.project && `in ${h.project}`].filter(Boolean).join(' ')
  const part = (text, name, className = '') => {
    const at = el('span', className, text)
    if (name) at.append(' ', el('b', '', name))
    return at
  }
  const who = (p) => (p.me ? 'you' : p.name)
  const urgent = isUrgent(h.priority)
  $('line').replaceChildren(
    ...spaced([
      h.status && status(h.status, h.colour),
      urgent && part(`${h.priority} priority`, '', 'alarm'),
      h.assignee ? part('Assigned to', who(h.assignee)) : part('Assigned to nobody'),
      h.reporter && part('Reported by', who(h.reporter)),
      over && (over.over ? part('Overdue, was due', over.text, 'alarm') : part('Due', over.text)),
    ].filter(Boolean)),
  )
  const rows = [['Type', h.type], ['Project', h.project], ['Priority', !urgent && h.priority], ['Created', times[0]], ['Changed', times[1]], ['Labels', h.labels.join(', ')]].filter(([, value]) => value)
  $('more').hidden = !rows.length
  $('facts').replaceChildren(
    ...rows.map(([name, value]) => {
      const row = el('div')
      row.append(el('dt', '', name), el('dd', '', value))
      return row
    }),
  )
}

function timeOf(iso) {
  const time = el('time', '', when(iso))
  time.dateTime = iso
  time.title = new Date(iso).toLocaleString()
  return time
}

let changesSay = ''
/** What somebody did beside commenting since the person last looked. */
function changes({ changes: list, since }) {
  const title = newSince(since)
  const says = JSON.stringify([list, title, list.map(({ time }) => time && when(time))])
  if (says === changesSay && $('changes').childElementCount === list.length) return
  changesSay = says
  $('since').textContent = title
  $('changes').hidden = !list.length
  $('changes').replaceChildren(
    ...list.map(({ by, act, status: to, time }) => {
      const li = el('li')
      const did = to?.from ? [el('span', '', 'moved it from'), status(to.from, 'neutral'), el('span', '', 'to'), status(to.to, to.colour)] : [el('span', '', act)]
      li.append(...spaced([el('b', '', by), ...did, ...(time ? [timeOf(time)] : [])]))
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
  settle()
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
    const line = el('div')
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

function comments({ comments: list, left, changes, mail }) {
  const about = mail?.about?.comment
  const total = list.length + left
  // With nothing said and nothing new the issue has all the room.
  $('talk').hidden = !total && !changes.length
  $('count').textContent = total ? String(total) : 'None yet'
  $('left').hidden = !left
  $('left').textContent = left ? `The newest ${list.length} are here. The others are in Jira.` : ''
  const there = new Set(list.map((c) => c.id))
  for (const [id, { box }] of boxes) {
    if (there.has(id)) continue
    box.remove()
    boxes.delete(id)
    texts.delete(id)
  }
  const came = []
  for (const c of list) {
    if (!boxes.has(c.id)) {
      const parts = { box: el('article', 'comment'), face: el('span', 'face'), head: el('header'), body: el('div', 'body') }
      parts.face.setAttribute('aria-hidden', 'true')
      const said = el('div')
      said.append(parts.head, parts.body)
      parts.box.append(parts.face, said)
      boxes.set(c.id, parts)
      if (!first && !c.mine) came.push(c)
    }
    head(boxes.get(c.id), c)
  }
  // The one its mail is about is not folded away.
  if (about && found !== mail.n) open.add(about)
  const { earlier, recent, fresh } = placesOf(list, open)
  open = new Set([...recent, ...fresh].map((c) => c.id))
  $('earlier').hidden = !earlier.length
  $('earlier').firstElementChild.textContent = plural(earlier.length, '1 earlier comment', '# earlier comments')
  $('new').hidden = !fresh.length && !changes.length
  stand($('folded'), earlier)
  stand($('recent'), recent)
  stand($('fresh'), fresh)
  order = list.map((c) => c.id)
  if (came.length) news(came.at(-1))
}

/** Those comments in that place, in their order. One that stands there already is not touched. */
function stand(place, list) {
  let before = null
  for (const c of list.toReversed()) {
    const { box } = boxes.get(c.id)
    if (box.parentElement !== place || box.nextElementSibling !== before) place.insertBefore(box, before)
    before = box
  }
}

function head({ box, face, head }, c) {
  const time = c.time ? when(c.time) : ''
  const says = JSON.stringify([c.who, c.mine, time, c.edited, c.tag, c.isNew])
  if (box.dataset.says === says) return
  box.dataset.says = says
  const who = c.mine ? 'You' : c.who
  box.toggleAttribute('data-new', c.isNew)
  box.setAttribute('aria-label', `${who}${time ? `, ${time}` : ''}${c.isNew ? ', new' : ''}`)
  // Drawn by the style sheet, so that they are no text of the issue that a note could be on.
  face.dataset.initials = initials(c.who)
  const small = [c.edited && 'edited', c.tag].filter(Boolean)
  head.replaceChildren(el('h3', '', who), ...(c.time ? [timeOf(c.time)] : []), ...small.map((s) => el('small', '', s)))
}

/** One came while the page is open. Nothing moves by itself. */
function news(c) {
  const go = button('Show it', () => {
    boxes.get(c.id)?.box.scrollIntoView({ block: 'start' })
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
  first = false
  settle()
  // The pictures may still push what is new away.
  if (!coming) opened()
}

function write(part, { tree, cut, version }) {
  const body = part === 'description' ? $('description') : boxes.get(part)?.body
  if (!body) return
  const says = JSON.stringify([tree, cut])
  const was = texts.get(part)
  texts.set(part, { says, version })
  // The same words stay as they are, with the notes on them.
  if (was?.says === says) return
  body.replaceChildren(draw(tree, on))
  if (!tree.length) body.append(el('p', 'aside', part === 'description' ? 'It has no description.' : 'This comment has no text.'))
  if (cut) body.append(el('p', 'aside', 'It is too long to be shown in full. The rest is in Jira.'))
  settle()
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
