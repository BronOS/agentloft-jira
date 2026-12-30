// The one way out: every address the plugin can call, that all of them only read, and where the token goes. No request leaves this machine:
// `fetch` is a fake for the whole file.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { basic, call, gate, isSite, JiraError, requestOf, retryOf, ROUTE_NAMES } from '../backend/http.js'

const HOST = 'harbor.atlassian.net'
const SITE = `https://${HOST}`
const CLOUD = '1f2e3d4c-aaaa-4bbb-8ccc-0123456789ab'
const GATE = `https://api.atlassian.com/ex/jira/${CLOUD}`
const auth = basic('sam@harbor.example', 'SECRET')
const FIELDS = 'summary%2Cstatus%2Cpriority%2Cissuetype%2Cproject%2Ccreated%2Cupdated%2Ccreator%2Creporter%2Cassignee%2Cdescription%2Ccomment%2Cattachment%2Cduedate%2Clabels'
let asked, answer
beforeEach(() => {
  asked = []
  answer = () => new Response('{}')
  globalThis.fetch = async (url, init) => (asked.push({ url, ...init }), answer(url, init))
})
const why = async (work) => {
  const e = await work.then(() => assert.fail('it should have failed'), (e) => e)
  assert.ok(e instanceof JiraError, String(e))
  assert.doesNotMatch(`${e.message} ${e.stack} ${JSON.stringify(e)}`, /SECRET|sam@|harbor|c2Ft/)
  return e
}

/** Each row: its arguments and its address. */
const ALL = {
  tenant: [[{}, '/_edge/tenant_info']],
  myself: [[{}, '/rest/api/3/myself']],
  search: [
    [{ jql: 'updated >= -14d' }, '/rest/api/3/search/jql?jql=updated+%3E%3D+-14d&maxResults=100&fields=updated%2Cproject'],
    [{ jql: 'a&b=c#', page: 'x&y' }, '/rest/api/3/search/jql?jql=a%26b%3Dc%23&maxResults=100&fields=updated%2Cproject&nextPageToken=x%26y'],
  ],
  issue: [[{ issue: '10212' }, `/rest/api/3/issue/10212?fields=${FIELDS}&expand=changelog`]],
  number: [[{ name: 'HARB_2-212' }, '/rest/api/3/issue/HARB_2-212?fields=project']],
  comments: [
    [{ issue: '10212' }, '/rest/api/3/issue/10212/comment?startAt=0&maxResults=100&orderBy=-created'],
    [{ issue: '10212', from: 100 }, '/rest/api/3/issue/10212/comment?startAt=100&maxResults=100&orderBy=-created'],
  ],
  attachment: [[{ attachment: '77' }, '/rest/api/3/attachment/content/77?redirect=false']],
}

test('every address the plugin can call is one of these, and all are GET, for both kinds of token', async () => {
  assert.deepEqual(ROUTE_NAMES, Object.keys(ALL), 'a new address belongs in this test')
  for (const cloud of [null, CLOUD]) {
    for (const [name, rows] of Object.entries(ALL)) {
      for (const [args, path] of rows) {
        asked = []
        await call(name, args, { host: HOST, cloud, auth })
        assert.equal(asked.length, 1)
        const [sent] = asked
        const open = name === 'tenant'
        assert.deepEqual([sent.method, sent.url, sent.redirect, sent.body], ['GET', (cloud && !open ? GATE : SITE) + path, 'manual', undefined])
        assert.deepEqual(sent.headers, { accept: name === 'attachment' ? '*/*' : 'application/json', ...(open ? {} : { authorization: auth }) })
      }
    }
  }
})

test('nothing can be written, and nothing leads elsewhere', () => {
  const ok = { method: 'GET', url: `${SITE}/rest/api/3/myself`, token: true }
  gate(ok, { host: HOST })
  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS', 'get', undefined]) assert.throws(() => gate({ ...ok, method }, { host: HOST }), /only reads/)
  const bad = [
    'https://evil.example/rest/api/3/myself', 'http://harbor.atlassian.net/rest/api/3/myself', 'https://other.atlassian.net/rest/api/3/myself',
    `${SITE}:8443/rest/api/3/myself`, 'https://harbor.atlassian.net.evil.example/rest/api/3/myself', 'https://x@harbor.atlassian.net/rest/api/3/myself',
    `${SITE}/rest/api/3/issue`, `${SITE}/rest/api/3/issue/1/transitions`, `${SITE}/rest/api/3/issue/HARB-1/comment`, `${SITE}/rest/api/3/issue/harb-1`, `${SITE}/rest/api/3/issue/HARB-0`, `${SITE}/rest/api/3/issue/1/../../myself`, `${SITE}/rest/api/3/issue/1%2f..`,
    `${SITE}/rest/api/2/myself`, `${SITE}/rest/api/3/search`, `${SITE}/`, 'https://api.media.atlassian.com/file/x', `${GATE}/rest/api/3/myself`,
    `${SITE}/rest/api/3//myself`, 'not an address', `${SITE}/_edge/tenant_info`,
  ]
  for (const url of bad) assert.throws(() => gate({ ...ok, url }, { host: HOST }), JiraError, url)
  // With a cloud id the token goes to the gateway below it, and no longer to the site.
  for (const url of [ok.url, `https://api.atlassian.com/ex/jira/other/rest/api/3/myself`, 'https://api.atlassian.com/rest/api/3/myself', `https://api.atlassian.com/ex/confluence/${CLOUD}/rest/api/3/myself`]) {
    assert.throws(() => gate({ ...ok, url }, { host: HOST, cloud: CLOUD }), JiraError, url)
  }
  for (const id of ['HARB-1', '1/transitions', '', '1?x', undefined, null, 7, '1'.repeat(20)]) {
    for (const [name, key] of [['issue', 'issue'], ['comments', 'issue'], ['attachment', 'attachment']]) assert.throws(() => requestOf(name, { [key]: id }, { host: HOST }), /nothing was sent/)
  }
  for (const cloud of ['../x', 'a/b', 'x?y']) assert.throws(() => requestOf('myself', {}, { host: HOST, cloud }), JiraError)
  for (const name of ['toString', 'constructor', 'x']) assert.throws(() => requestOf(name, {}, { host: HOST }), /no such call/)
  assert.equal(asked.length, 0)
})

test('a site is one name below atlassian.net, and nothing else gets the token', async () => {
  for (const yes of ['harbor.atlassian.net', 'a.atlassian.net', 'my-team-2.atlassian.net']) assert.ok(isSite(yes), yes)
  for (const no of ['atlassian.net', 'harbor.atlassian.net.evil.example', 'harbor.atlassian.com', 'jira.harbor.example', 'a.b.atlassian.net', 'harbor.atlassian.net:8443', '-a.atlassian.net', 'harbor.atlassian.net/', 'evilatlassian.net', '127.0.0.1', '', undefined]) {
    assert.ok(!isSite(no), String(no))
    assert.equal((await why(call('myself', {}, { host: no, auth }))).kind, 'unsafe')
  }
  assert.equal(asked.length, 0)
})

test('no redirect is followed but an attachment’s, once, to the host for media and without the token', async () => {
  const to = (location, status = 303) => () => new Response(null, { status, headers: { location } })
  const media = 'https://api.media.atlassian.com/file/f1/binary?token=signed'
  answer = (url) => (url === media ? new Response('bytes') : to(media)())
  assert.equal(new TextDecoder().decode(await call('attachment', { attachment: '1' }, { host: HOST, auth })), 'bytes')
  assert.deepEqual(asked.map((a) => [a.url, a.headers.authorization, a.redirect]), [[`${SITE}/rest/api/3/attachment/content/1?redirect=false`, auth, 'manual'], [media, undefined, 'manual']])

  for (const elsewhere of ['https://evil.example/x', 'http://api.media.atlassian.com/x', `${SITE}/rest/api/3/myself`, 'https://api.atlassian.com/x', '/relative', '']) {
    asked = []
    answer = to(elsewhere)
    assert.equal((await why(call('attachment', { attachment: '1' }, { host: HOST, auth }))).kind, 'unsafe', elsewhere)
    assert.equal(asked.length, 1)
  }
  // A second one is none of ours.
  asked = []
  answer = to(media)
  assert.equal((await why(call('attachment', { attachment: '1' }, { host: HOST, auth }))).kind, 'bad')
  assert.equal(asked.length, 2)
  for (const name of ['myself', 'search', 'issue', 'comments']) {
    asked = []
    await why(call(name, { jql: 'x', issue: '1' }, { host: HOST, auth }))
    assert.equal(asked.length, 1, name)
  }
})

test('what Jira refuses is said by its kind, in our words', async () => {
  const kind = async (response, { name = 'issue', cloud = null } = {}) => {
    answer = () => response
    const e = await why(call(name, { issue: '1', jql: 'x' }, { host: HOST, cloud, auth }))
    return e.kind
  }
  const json = (status, body, headers) => new Response(JSON.stringify(body), { status, headers })
  assert.equal(await kind(new Response('Client must be authenticated to access this resource.', { status: 401 })), 'auth')
  assert.equal(await kind(json(401, { code: 401, message: 'Unauthorized; scope does not match' }), { cloud: CLOUD }), 'scope')
  assert.equal(await kind(json(401, { code: 401, message: 'Unauthorized' }), { cloud: CLOUD }), 'auth')
  assert.equal(await kind(json(200, { issues: [] }, { 'x-seraph-loginreason': 'AUTHENTICATED_FAILED' }), { name: 'search' }), 'auth')
  assert.equal(await kind(json(403, { errorMessages: ['Sam SECRET'] }), { name: 'search' }), 'refused')
  // One issue alone: it is not the person's to see any more.
  assert.equal(await kind(json(403, {})), 'notFound')
  assert.equal(await kind(json(404, {})), 'notFound')
  assert.equal(await kind(json(404, {}), { name: 'myself' }), 'noSite')
  assert.equal(await kind(new Response(null, { status: 302 }), { name: 'myself' }), 'noSite')
  assert.equal(await kind(json(429, {})), 'busy')
  assert.equal(await kind(json(503, {})), 'busy')
  assert.equal(await kind(json(400, {})), 'bad')
  assert.equal(await kind(new Response('<html>')), 'bad')
})

test('no network, no answer in time, an answer without an end, and a request that is given up', async () => {
  answer = () => Promise.reject(new TypeError(`cannot reach ${SITE} SECRET`))
  assert.equal((await why(call('myself', {}, { host: HOST, auth }))).kind, 'network')
  answer = (_, init) => new Promise((_yes, no) => init.signal.addEventListener('abort', () => no(init.signal.reason)))
  const late = await why(call('myself', {}, { host: HOST, auth, timeoutMs: 5 }))
  assert.match(late.message, /in time/)
  assert.equal(late.late, true)
  const stop = new AbortController()
  const given = why(call('myself', {}, { host: HOST, auth, signal: stop.signal }))
  stop.abort()
  assert.equal((await given).kind, 'cancelled')
  answer = () => new Response(new ReadableStream({ pull: (c) => c.enqueue(new Uint8Array(1_000)) }))
  assert.match((await why(call('issue', { issue: '1' }, { host: HOST, auth, maxBytes: 10_000 }))).message, /too long/)
})

test('how long to wait: Retry-After as seconds or a date, else X-RateLimit-Reset', () => {
  const of = (h) => retryOf(new Headers(h))
  assert.equal(of({ 'retry-after': '7' }), 7_000)
  assert.equal(of({ 'retry-after': 'Mon, 28 Dec 2026 12:01:00 GMT', date: 'Mon, 28 Dec 2026 12:00:00 GMT' }), 60_000)
  assert.equal(of({ 'x-ratelimit-reset': '2026-12-28T12:05Z', date: 'Mon, 28 Dec 2026 12:00:00 GMT' }), 300_000)
  assert.equal(of({ 'retry-after': '99999999' }), 6 * 3_600_000)
  assert.equal(of({}), undefined)
})

test('an email in any letters makes a header', () => {
  assert.equal(Buffer.from(basic('jörg@harbor.example', 'T').slice(6), 'base64').toString(), 'jörg@harbor.example:T')
})

test('fetch is in one file, and the manifest names no other host', () => {
  const root = fileURLToPath(new URL('..', import.meta.url))
  const files = readdirSync(join(root, 'backend'))
  const uses = files.filter((f) => /\bfetch\w*\s*\(|XMLHttpRequest|WebSocket\(|EventSource|import\(/.test(readFileSync(join(root, 'backend', f), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/ .*/g, '')))
  assert.deepEqual(uses, ['atlassian.js'])
  assert.deepEqual(files.filter((f) => /from '\.\/atlassian\.js'/.test(readFileSync(join(root, 'backend', f), 'utf8'))), ['http.js'])
  const { capabilities } = JSON.parse(readFileSync(join(root, 'plugin.json'), 'utf8'))
  assert.deepEqual(capabilities, { net: ['$setting:site', 'api.atlassian.com', 'api.media.atlassian.com'], protocol: ['links.open'] })
})
