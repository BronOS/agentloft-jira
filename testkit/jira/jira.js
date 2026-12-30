// Jira Cloud for the tests: it answers what this plugin asks as Atlassian's reference says, refusals included.
//
// - the API: https://developer.atlassian.com/cloud/jira/platform/rest/v3/
// - a token without scopes is taken at the site, one with scopes only at the gateway below the site's cloud id; each is refused with 401
//   at the other's place
// - a wrong sign-in gets 401, but a search answers it as nobody's: 200, no issues, and a header that says so
// - an attachment comes as bytes with `redirect=false`; without it, and from a Jira that does not heed it, as a 303 to another host, which
//   takes no token
//
// What it holds is made by issues.js.

const json = (status, body, headers = {}) => ({ status, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })
const NOT_THERE = { errorMessages: ['Issue does not exist or you do not have permission to see it.'], errors: {} }
const basic = (email, token) => `Basic ${btoa(String.fromCharCode(...new TextEncoder().encode(`${email}:${token}`)))}`
const at = (time) => Date.parse(time.replace(/([+-]\d\d)(\d\d)$/, '$1:$2'))

export class Jira {
  host = 'harbor.atlassian.net'
  cloud = '1f2e3d4c-aaaa-4bbb-8ccc-0123456789ab'
  email = 'sam@harbor.example'
  /** Without scopes, and with them: { token, scopes }. */
  classic = 'ATATT-CLASSIC'
  scoped = { token: 'ATATT-SCOPED', scopes: ['read:jira-work', 'read:jira-user'] }
  me = { accountId: '5b10ac8d-sam', displayName: 'Sam Wells' }
  issues = []
  /** Bytes in base64, by attachment. */
  files = {}
  /** How many comments come with an issue. */
  embed = 20
  /** It sends on for an attachment whatever it was asked. */
  redirects = false
  /** Answers all but the cloud id so: { status, headers }. */
  limit = null
  /** By issue or attachment: the status it is answered with. */
  broken = {}
  /** Issues whose last change the search does not know of yet: their time by id. */
  lag = {}
  now = () => Date.now()

  /** @param {object} [o] any of the above */
  constructor(o = {}) {
    Object.assign(this, o)
  }

  /** @param {string} url @param {{ method?: string, headers?: Record<string, string> }} init */
  answer(url, { method = 'GET', headers = {} } = {}) {
    const u = new URL(url)
    if (method !== 'GET') return json(405, { errorMessages: ['The tests let nothing be written.'] })
    if (u.host === 'api.media.atlassian.com') return this.#media(u, headers)
    if (u.host === 'api.atlassian.com') {
      const [, cloud, path] = /^\/ex\/jira\/([^/]+)(\/.*)$/.exec(u.pathname) ?? []
      if (cloud !== this.cloud) return json(404, { code: 404, message: 'Not Found' })
      if (headers.authorization !== basic(this.email, this.scoped.token)) return json(401, { code: 401, message: 'Unauthorized' })
      const scope = path.endsWith('/myself') ? 'read:jira-user' : 'read:jira-work'
      if (!this.scoped.scopes.includes(scope)) return json(401, { code: 401, message: 'Unauthorized; scope does not match' })
      return this.#api(path, u.searchParams)
    }
    if (u.host !== this.host) return { status: 404, headers: { 'content-type': 'text/html' }, body: '<title>Your Atlassian Cloud site is currently unavailable.</title>' }
    if (u.pathname === '/_edge/tenant_info') return headers.authorization ? json(400, {}) : json(200, { cloudId: this.cloud })
    if (headers.authorization !== basic(this.email, this.classic)) {
      if (u.pathname === '/rest/api/3/search/jql') return json(200, { issues: [], isLast: true }, { 'x-seraph-loginreason': 'AUTHENTICATED_FAILED' })
      return { status: 401, headers: { 'content-type': 'text/plain', 'x-seraph-loginreason': 'AUTHENTICATED_FAILED' }, body: 'Client must be authenticated to access this resource.' }
    }
    return this.#api(u.pathname, u.searchParams)
  }

  #media(u, headers) {
    const id = /^\/file\/f(\d+)\/binary$/.exec(u.pathname)?.[1]
    if (headers.authorization || u.searchParams.get('token') !== 'signed' || !this.files[id]) return json(403, {})
    return { status: 200, headers: {}, bytes: this.files[id] }
  }

  #api(path, q) {
    if (this.limit) return json(this.limit.status, { errorMessages: ['Rate limit exceeded.'] }, this.limit.headers)
    const [, what, id, more] = /^\/rest\/api\/3\/(myself|search\/jql|issue|attachment\/content)(?:\/(\d+|[A-Z][A-Z0-9_]*-\d+))?(\/comment)?$/.exec(path) ?? []
    if (what === 'myself') return json(200, { ...this.me, active: true, accountType: 'atlassian' })
    if (what === 'search/jql') return this.#search(q)
    if (this.broken[id]) return json(this.broken[id], { errorMessages: ['Something of Sam Wells is broken.'] })
    if (what === 'attachment/content') {
      if (!this.files[id]) return json(404, { errorMessages: [`The attachment with id '${id}' does not exist`] })
      if (this.redirects || q.get('redirect') !== 'false') return { status: 303, headers: { location: `https://api.media.atlassian.com/file/f${id}/binary?token=signed&dl=true` }, body: '' }
      return { status: 200, headers: { 'content-type': 'application/octet-stream' }, bytes: this.files[id] }
    }
    // By its number, its key, or one it had before it moved.
    const issue = this.issues.find((i) => i.id === id || (!more && (i.key === id || i.moved?.includes(id))))
    if (what !== 'issue' || !issue) return json(404, NOT_THERE)
    const { comments, changes, watched: _, moved: _m, ...rest } = issue
    if (more) {
      const from = Number(q.get('startAt') ?? 0)
      const most = Math.min(Number(q.get('maxResults') ?? 50), 100)
      const sorted = comments.toSorted((a, b) => at(a.created) - at(b.created))
      if (q.get('orderBy') === '-created') sorted.reverse()
      return json(200, { startAt: from, maxResults: most, total: comments.length, comments: sorted.slice(from, from + most) })
    }
    const fields = Object.fromEntries((q.get('fields') ?? '').split(',').flatMap((f) => (f in rest.fields ? [[f, rest.fields[f]]] : [])))
    if ((q.get('fields') ?? '').includes('comment')) fields.comment = { comments: comments.slice(0, this.embed), maxResults: this.embed, total: comments.length, startAt: 0 }
    const changelog = { startAt: 0, maxResults: 100, total: changes.length, histories: changes.toReversed().slice(0, 100) }
    return json(200, { ...rest, fields, ...(q.get('expand') === 'changelog' ? { changelog } : {}) })
  }

  /** The two searches this plugin makes, and an error for any other. */
  #search(q) {
    const jql = q.get('jql') ?? ''
    const [, own, projects, days] = /^(?:(\(assignee = currentUser\(\) OR reporter = currentUser\(\) OR watcher = currentUser\(\)\))|project in \(([\d, ]+)\)) AND updated >= -(\d+)d ORDER BY updated DESC$/.exec(jql) ?? []
    if (!days) return json(400, { errorMessages: ['Error in the JQL Query.'], errors: {} })
    const mine = (i) => i.watched || [i.fields.assignee, i.fields.reporter].some((p) => p?.accountId === this.me.accountId)
    const updated = (i) => this.lag[i.id] ?? i.fields.updated
    const found = this.issues
      .filter((i) => (own ? mine(i) : projects.split(', ').includes(i.fields.project.id)) && at(updated(i)) >= this.now() - Number(days) * 86_400_000)
      .sort((a, b) => at(updated(b)) - at(updated(a)))
    const from = Number(q.get('nextPageToken') ?? 0)
    const most = Math.min(Number(q.get('maxResults') ?? 50), 100)
    const names = (q.get('fields') ?? 'id').split(',')
    const issues = found.slice(from, from + most).map((i) => ({ id: i.id, key: i.key, fields: Object.fromEntries(names.map((n) => [n, n === 'updated' ? updated(i) : i.fields[n]])) }))
    return json(200, { issues, isLast: from + most >= found.length, ...(from + most < found.length ? { nextPageToken: String(from + most) } : {}) })
  }
}

/** Its answer as `fetch` gives it. */
export function responseOf({ status, headers, body, bytes }) {
  const content = bytes === undefined ? body : Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))
  return new Response(content, { status, headers })
}
