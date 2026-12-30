// The only way out. Each address the plugin can call is a row of ROUTES, and all are GET: nothing here can change anything in Jira.
// `gate` looks at every request once more before it goes, whatever built it, and test/http.test.mjs goes through every row.
//
// The token goes to two places: the person's own site, `<name>.atlassian.net`, and `api.atlassian.com`. It never goes along a redirect:
// none is followed but an attachment's, once, to `api.media.atlassian.com`, without the token.

import { GATEWAY, MEDIA, send, siteOf } from './atlassian.js'

const API = '/rest/api/3/'
const TIMEOUT_MS = 20_000
const MAX_BYTES = 12 * 1024 * 1024
/** Longer than any wait Jira asks for, so that a broken header does not stop the plugin for good. */
const MAX_RETRY_MS = 6 * 3_600_000

/**
 * Why a request failed. The message is ours: what Jira wrote is not repeated, for it can name people and issues. `kind`: `auth` (the token
 * is not taken), `scope`, `noSite`, `refused`, `notFound`, `busy` (a limit, or a fault of Jira's: wait), `network`, `cancelled`, `bad` (an
 * answer nobody can use), `unsafe` (never sent).
 */
export class JiraError extends Error {
  /** @param {string} kind @param {string} message @param {{ status?: number, retryMs?: number, late?: boolean }} [more] `late`: no answer in time */
  constructor(kind, message, more = {}) {
    super(message)
    this.name = 'JiraError'
    this.kind = kind
    this.status = more.status
    this.retryMs = more.retryMs
    this.late = more.late
  }
}

const unsafe = (what) => new JiraError('unsafe', `${what}: nothing was sent`)

const SITE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.atlassian\.net$/
/** The person's own Jira: one name below atlassian.net, so that a mistyped address never gets the token. */
export const isSite = (host) => typeof host === 'string' && SITE.test(host)
const CLOUD = /^[A-Za-z0-9-]{1,64}$/
const ID = /^\d{1,19}$/
export const isId = (id) => typeof id === 'string' && ID.test(id)

function idOf(id) {
  if (!isId(id)) throw unsafe('not an id of Jira’s')
  return id
}

const NAME = /^[A-Z][A-Z0-9_]{0,49}-[1-9]\d{0,9}$/
function nameOf(name) {
  if (typeof name !== 'string' || !NAME.test(name)) throw unsafe('not a key of an issue')
  return name
}

function query(values) {
  const q = new URLSearchParams()
  for (const [name, value] of Object.entries(values)) if (value !== undefined) q.append(name, String(value))
  return `?${q}`
}

/** What the list needs of an issue, to see which are to be read, and where to look for mentions. */
const SEARCHED = 'updated,project'
/** What an issue is read with. */
const FIELDS = 'summary,status,priority,issuetype,project,created,updated,creator,reporter,assignee,description,comment,attachment,duedate,labels'

/**
 * Every address the plugin can call, all GET. Pages of https://developer.atlassian.com/cloud/jira/platform/rest/v3/ but for the first.
 * `open`: it is asked without the token.
 */
const ROUTES = {
  /** The site's cloud id, which a token with scopes needs: { cloudId }. Public. */
  tenant: { open: true, path: () => '/_edge/tenant_info' },
  /** Whose token it is: { accountId, displayName }. */
  myself: { path: () => `${API}myself` },
  /** The issues a JQL finds: { issues: [{ id, key, fields }], nextPageToken }. */
  search: { path: (a) => `${API}search/jql${query({ jql: a.jql, maxResults: 100, fields: SEARCHED, nextPageToken: a.page })}` },
  /** One issue with its first comments and its newest changes. */
  issue: { path: (a) => `${API}issue/${idOf(a.issue)}${query({ fields: FIELDS, expand: 'changelog' })}` },
  /** The number of the issue a key names, also one it had before it moved: { id }. */
  number: { path: (a) => `${API}issue/${nameOf(a.name)}${query({ fields: 'project' })}` },
  /** Its comments, the newest first: { comments, total }. */
  comments: { path: (a) => `${API}issue/${idOf(a.issue)}/comment${query({ startAt: a.from ?? 0, maxResults: 100, orderBy: '-created' })}` },
  /** The bytes of an attachment. `redirect=false`: from here, not by way of another host. */
  attachment: { bytes: true, path: (a) => `${API}attachment/content/${idOf(a.attachment)}${query({ redirect: false })}` },
}
export const ROUTE_NAMES = Object.keys(ROUTES)

/** Refuses all but a GET of one of the paths above, at the person's site or at the gateway below that site's cloud id. */
export function gate({ method, url, token }, { host, cloud }) {
  let u
  try {
    u = new URL(url)
  } catch {
    throw unsafe('not an address')
  }
  if (method !== 'GET') throw unsafe('this plugin only reads')
  if (u.username || u.password || u.hash || /%|\/\/|\\/.test(u.pathname)) throw unsafe('not an address of Jira’s')
  if (!isSite(host)) throw unsafe('not a site of Jira’s')
  if (u.origin === siteOf(host) && u.pathname === '/_edge/tenant_info' && !u.search && !token) return
  if (u.origin === MEDIA && !token) return
  const base = u.origin === siteOf(host) && !cloud ? '' : u.origin === GATEWAY && CLOUD.test(cloud ?? '') ? `/ex/jira/${cloud}` : null
  const path = base !== null && u.pathname.startsWith(base) ? u.pathname.slice(base.length) : ''
  // As it is written, too: nothing in it was put right on the way.
  if (!token || u.href !== url || !/^\/rest\/api\/3\/(myself|search\/jql|issue\/\d{1,19}(\/comment)?|issue\/[A-Z][A-Z0-9_]{0,49}-[1-9]\d{0,9}|attachment\/content\/\d{1,19})$/.test(path)) {
    throw unsafe('not an address this plugin asks')
  }
}

/** The request of a route, checked: { method, url, token }. `cloud`: by way of the gateway. */
export function requestOf(name, args, { host, cloud }) {
  if (!Object.hasOwn(ROUTES, name)) throw unsafe('no such call')
  if (!isSite(host)) throw unsafe('not a site of Jira’s')
  const route = ROUTES[name]
  const base = cloud && !route.open ? `${GATEWAY}/ex/jira/${cloud}` : siteOf(host)
  const request = { method: 'GET', url: base + route.path(args ?? {}), token: !route.open }
  gate(request, { host, cloud })
  return request
}

/** `Basic` with the email and the token, in UTF-8. */
export function basic(email, token) {
  return `Basic ${btoa(String.fromCharCode(...new TextEncoder().encode(`${email}:${token}`)))}`
}

/**
 * Calls a route. Answers its JSON, or the bytes of an attachment.
 * @param {string} name a key of ROUTES @param {object} args
 * @param {{ host: string, cloud?: string | null, auth: string, signal?: AbortSignal, timeoutMs?: number, maxBytes?: number }} o
 */
export async function call(name, args, { host, cloud, auth, signal, timeoutMs = TIMEOUT_MS, maxBytes = MAX_BYTES }) {
  const { method, url, token } = requestOf(name, args, { host, cloud })
  const { bytes: wantsBytes } = ROUTES[name]
  const late = AbortSignal.timeout(timeoutMs)
  const init = { method, redirect: 'manual', signal: signal ? AbortSignal.any([signal, late]) : late }
  let res, bytes
  try {
    res = await send(url, { ...init, headers: { accept: wantsBytes ? '*/*' : 'application/json', ...(token ? { authorization: auth } : {}) } })
    if (wantsBytes && [302, 303, 307].includes(res.status)) res = await media(res, init, host)
    bytes = await read(res, maxBytes)
  } catch (e) {
    if (e instanceof JiraError) throw e
    if (signal?.aborted) throw new JiraError('cancelled', 'The request was given up.')
    // The cause is left out: it can name the address asked for.
    throw new JiraError('network', late.aborted ? 'Jira did not answer in time.' : 'Jira cannot be reached.', { late: late.aborted })
  }
  if (res.status !== 200) throw refusal(res, bytes, { gateway: Boolean(cloud), name })
  if (wantsBytes) return bytes
  // A wrong sign-in may be answered as nobody's, with an empty list: https://developer.atlassian.com/cloud/jira/platform/rest/v3/intro/#special-headers
  if (/AUTHENTICATED_FAILED|AUTHENTICATION_DENIED/i.test(res.headers.get('x-seraph-loginreason') ?? '')) throw new JiraError('auth', 'Jira does not take the token.', { status: 200 })
  try {
    return JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    throw new JiraError('bad', 'Jira’s answer cannot be read.', { status: res.status })
  }
}

/** Where an attachment is, when Jira sends us on all the same: one step, to Atlassian's host for media, without the token. */
async function media(res, init, host) {
  void res.body?.cancel().catch(() => {})
  const url = res.headers.get('location') ?? ''
  gate({ method: 'GET', url, token: false }, { host })
  return await send(url, { ...init, headers: { accept: '*/*' } })
}

async function read(res, max) {
  if (!res.body) return new Uint8Array()
  const reader = res.body.getReader()
  const chunks = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > max) {
      void reader.cancel().catch(() => {})
      throw new JiraError('bad', 'Jira’s answer is too long.', { status: res.status })
    }
    chunks.push(value)
  }
  const out = new Uint8Array(size)
  let at = 0
  for (const c of chunks) {
    out.set(c, at)
    at += c.byteLength
  }
  return out
}

/** An answer that is no success. */
function refusal(res, bytes, { gateway, name }) {
  const { status } = res
  if (status === 401) {
    // The gateway's own words for a token that lacks a scope: { code: 401, message: "Unauthorized; scope does not match" }.
    const scope = gateway && /scope/i.test(new TextDecoder().decode(bytes.subarray(0, 2_000)))
    return scope ? new JiraError('scope', 'The token has not the scopes it needs.', { status }) : new JiraError('auth', 'Jira does not take the token.', { status })
  }
  if (status === 429 || status >= 500) return new JiraError('busy', 'Jira asks to wait.', { status, retryMs: retryOf(res.headers) })
  // Where there is no Jira, or it has moved, the first question is answered so.
  if (name === 'myself' || name === 'tenant') {
    if (status === 404 || (status >= 300 && status < 400)) return new JiraError('noSite', 'There is no Jira at that address.', { status })
  }
  // Some answers about one issue say 403 for what is no longer the person's to see.
  if (status === 404 || (status === 403 && (name === 'issue' || name === 'number'))) return new JiraError('notFound', 'It is no longer in Jira, or no longer yours to see.', { status })
  if (status === 403) return new JiraError('refused', 'Jira refuses access.', { status })
  return new JiraError('bad', `Jira answered ${status}.`, { status })
}

/**
 * How long to wait, in ms: `Retry-After` in seconds or as a date, else until `X-RateLimit-Reset`
 * (https://developer.atlassian.com/cloud/jira/platform/rate-limiting/). A date is counted from the answer's own, since this computer's
 * clock may be wrong.
 */
export function retryOf(headers) {
  const from = Date.parse(headers.get('date') ?? '') || Date.now()
  const after = headers.get('retry-after')?.trim() ?? ''
  let ms = /^\d+$/.test(after) ? Number(after) * 1000 : Date.parse(after) - from
  if (Number.isNaN(ms)) ms = Date.parse(headers.get('x-ratelimit-reset') ?? '') - from
  return Number.isNaN(ms) ? undefined : Math.min(Math.max(ms, 0), MAX_RETRY_MS)
}
