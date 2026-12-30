// Made-up issues of a made-up shop, in the shapes Jira answers with.

export const SAM = { accountId: '5b10ac8d-sam', displayName: 'Sam Wells', active: true, accountType: 'atlassian' }
export const MAREK = { accountId: '557058:marek', displayName: 'Marek Novak', active: true, accountType: 'atlassian' }
export const LENA = { accountId: '557058:lena', displayName: 'Lena Fischer', active: true, accountType: 'atlassian' }
export const HARBOR = { id: '10010', key: 'HARB', name: 'Harbor shop' }

const MINUTE = 60_000
/** As Jira writes a time: in the zone of the person, without a colon in it. */
export const stamp = (at) => new Date(at + 60 * MINUTE).toISOString().replace('Z', '+0100')

// The document format
export const doc = (...content) => ({ type: 'doc', version: 1, content })
export const node = (type, content, attrs) => ({ type, ...(attrs ? { attrs } : {}), ...(content ? { content } : {}) })
export const text = (words, ...marks) => ({ type: 'text', text: words, ...(marks.length ? { marks: marks.map((m) => (typeof m === 'string' ? { type: m } : m)) } : {}) })
export const p = (...content) => node('paragraph', content.map((c) => (typeof c === 'string' ? text(c) : c)))
export const mention = (user) => node('mention', undefined, { id: user.accountId, text: `@${user.displayName}`, accessLevel: '' })
export const link = (words, href) => text(words, { type: 'link', attrs: { href } })
export const picture = (name) => node('mediaSingle', [node('media', undefined, { type: 'file', id: '8c1e', collection: 'jira', alt: name, width: 800, height: 400 })], { layout: 'center' })

let next = 100
/** `ago`: minutes before `now`. */
export const comment = (now, by, ago, body, more = {}) => ({
  id: String(next++),
  author: by,
  updateAuthor: by,
  body: typeof body === 'string' ? doc(p(body)) : body,
  created: stamp(now - ago * MINUTE),
  updated: stamp(now - ago * MINUTE),
  jsdPublic: true,
  ...more,
})
/** `items`: { field: [from, to] }, each a name or a person. */
export const change = (now, by, ago, items) => ({
  id: String(next++),
  author: by,
  created: stamp(now - ago * MINUTE),
  items: Object.entries(items).map(([field, sides]) => {
    const [from, to] = sides.map((s) => (s === null ? [null, null] : typeof s === 'string' ? ['1', s] : [s.accountId, s.displayName]))
    return { field, fieldtype: 'jira', fieldId: field, from: from[0], fromString: from[1], to: to[0], toString: to[1] }
  }),
})

const KINDS = { 'To do': 'new', 'In progress': 'indeterminate', 'In review': 'indeterminate', Done: 'done' }
/**
 * An issue. It changed last when its newest comment or change was made, unless `updated` says otherwise.
 * @param {number} now @param {number} n its number, `HARB-<n>`
 * @param {Record<string, any>} [o]
 */
export function issue(now, n, { summary = `Issue ${n}`, project = HARBOR, status = 'To do', priority = 'Medium', type = 'Task', assignee = SAM, reporter = LENA, creator = reporter, created = 20 * 1440, updated, description = null, comments = [], changes = [], attachment = [], duedate = null, labels = [], watched = false } = /** @type {any} */ ({})) {
  const made = stamp(now - created * MINUTE)
  const last = [made, ...comments.map((c) => c.updated), ...changes.map((c) => c.created)].sort((a, b) => Date.parse(a.replace('+0100', '+01:00')) - Date.parse(b.replace('+0100', '+01:00'))).at(-1)
  return {
    id: String(10_000 + n),
    key: `${project.key}-${n}`,
    watched,
    fields: {
      summary,
      status: { id: '3', name: status, statusCategory: { key: KINDS[status] ?? 'new' } },
      priority: priority && { id: '2', name: priority },
      issuetype: { id: '1', name: type },
      project,
      created: made,
      updated: updated === undefined ? last : stamp(now - updated * MINUTE),
      creator,
      reporter,
      assignee,
      description: typeof description === 'string' ? doc(p(description)) : description,
      attachment,
      duedate,
      labels,
    },
    comments,
    changes,
  }
}
export const file = (now, id, filename, { size = 1_000, mimeType = 'image/png', ago = 600 } = {}) => ({ id: String(id), filename, size, mimeType, author: MAREK, created: stamp(now - ago * MINUTE) })
