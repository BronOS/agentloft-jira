// What the page says and where, without the page: names as initials, times, the due date, and which comments stand where. test/words.test.mjs

/** How many read comments stay open above what is new: it answers them. */
const STAY = 2

/** Two letters for a circle: of the first and the last of a name's words. */
export function initials(name) {
  const letters = name.split(/\s+/).flatMap((word) => word.match(/[\p{L}\p{N}]/u)?.[0] ?? [])
  return [letters[0], letters.length > 1 ? letters.at(-1) : ''].join('').toLocaleUpperCase()
}

const dayOf = (at, back = 0) => new Date(at.getFullYear(), at.getMonth(), at.getDate() - back).getTime()

/** "Today, 09:47", "Yesterday, 17:10", "12 Dec, 10:02". */
export function when(time, now = new Date()) {
  const at = new Date(time)
  const clock = at.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  const day = dayOf(at)
  if (day === dayOf(now)) return `Today, ${clock}`
  if (day === dayOf(now, 1)) return `Yesterday, ${clock}`
  return at.toLocaleString(undefined, { day: 'numeric', month: 'short', ...(at.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }), hour: '2-digit', minute: '2-digit' })
}

/** Beside the switch to a mail: what the mail is about, when the issue says it, else when the mail came. { text, time, at }, `at` as an ISO time. */
export function mailSays({ time, about }, now) {
  const at = about?.time ?? time
  const clock = when(at, now).replace(/^Today, /, '')
  return about ? { text: `${about.mine ? 'You' : about.by} ${about.act},`, time: clock, at } : { text: 'Mail from', time: clock, at }
}

/** What stands over what is new. `since`: when the issue was last read, or null when that is not known. */
export const newSince = (since, now) => (since ? `New since ${when(since, now).replace(/^(Today|Yesterday)/, (day) => day.toLowerCase())}` : 'New')

/** A due date, `2027-01-09`: a day where the person is, whatever the zone. Over is it when that day has passed and the issue is not done. */
export function due(date, done, now = new Date()) {
  const [year, month, day] = date.split('-').map(Number)
  const at = new Date(year, month - 1, day)
  return {
    text: at.toLocaleDateString(undefined, { day: 'numeric', month: 'long', ...(year === now.getFullYear() ? {} : { year: 'numeric' }) }),
    over: !done && at.getTime() < dayOf(now),
  }
}

/** Jira says no order of its priorities, and a site may name them as it likes: these are its own names above the normal one. */
export const isUrgent = (priority) => /^(highest|high|critical|blocker|urgent)$/i.test(priority)

/**
 * Where the comments stand, the oldest first: `earlier` are folded away, `recent` are the last ones read, `fresh` is what is new. What the
 * person said between two new ones stays between them.
 * @template {{ id: string, isNew: boolean }} C
 * @param {C[]} comments
 * @param {Set<string>} open those that stood open before: nothing folds away while the person reads
 */
export function placesOf(comments, open = new Set()) {
  const first = comments.findIndex((c) => c.isNew)
  const read = first < 0 ? comments : comments.slice(0, first)
  const seen = read.findIndex((c) => open.has(c.id))
  const from = Math.min(Math.max(0, read.length - STAY), seen < 0 ? Infinity : seen)
  return { earlier: read.slice(0, from), recent: read.slice(from), fresh: first < 0 ? [] : comments.slice(first) }
}
