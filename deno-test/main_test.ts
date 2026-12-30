// The backend against a fake ctx, with the stand-in for Jira in the place of backend/atlassian.js (scripts/test.mjs puts it there): what
// Inbox, the pages and the buttons ask and are told. Deno runs it (the node tests in test/ cannot import `agentloft:plugin`):
// `node scripts/test.mjs deno`.

import plugin from '../backend/main.ts'
import * as standIn from '../backend/atlassian.js'
import { harbor } from '../testkit/jira/harbor.js'

function assertEquals(got: unknown, want: unknown) {
  const [a, b] = [JSON.stringify(got), JSON.stringify(want)]
  if (a !== b) throw new Error(`got ${a}, want ${b}`)
}
async function refused(what: Promise<unknown>, code: string) {
  const e = await what.then(() => null, (x) => x)
  assertEquals(e?.code, code)
}

// deno-lint-ignore no-explicit-any -- the fake plays every handler's host side
type Any = any
type Handler = (...args: Any[]) => Any
type View = { options: Record<string, unknown>; placement: number; title?: string; meta?: string | null; closed?: boolean }

const SITE = 'harbor.atlassian.net'
const OWNER = { principal: { kind: 'device' }, client: 7, project: 'p1' }
const INBOX = { principal: { kind: 'plugin', plugin: 'bronos.inbox' }, client: 7, project: 'p1' }
const GUEST = { principal: { kind: 'guest' }, client: 9, project: 'p1' }

/** A ctx that keeps its handlers, so a test can play the pages and the host. `kept`: the storage of an earlier run. */
async function started({ values = { site: SITE, email: 'sam@harbor.example' }, token = 'ATATT-CLASSIC', kept = new Map<string, unknown>(), views = [] as View[] }: { values?: object; token?: string | null; kept?: Map<string, unknown>; views?: View[] } = {}) {
  ;(globalThis as Any).JIRA = harbor(Date.now())
  const on: Record<string, Handler> = {}
  const reg = { dispose() {} }
  const links: { url: string; client: unknown }[] = []
  const logged: string[] = []
  const events: { project: string; event: string }[] = []
  const posted: Any[] = []
  let service: Record<string, Handler> = {}
  let settings: Record<string, unknown> = { days: '14', minutes: 3, mentions: true, fullText: true, ...values }
  let secret = token
  let agents = true
  const says = (v: View) => ({ setTitle: (t: string) => ((v.title = t), Promise.resolve()), setMeta: (m: string | null) => ((v.meta = m), Promise.resolve()) })
  const ctx = {
    storage: {
      app: {
        get: (k: string) => Promise.resolve(kept.has(k) ? { value: structuredClone(kept.get(k)), revision: 1 } : null),
        set: (k: string, v: unknown) => (kept.set(k, structuredClone(v)), Promise.resolve()),
        delete: (k: string) => (kept.delete(k), Promise.resolve()),
        list: ({ prefix = '' }: { prefix?: string } = {}) => Promise.resolve({ keys: [...kept.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key, revision: 1 })) }),
      },
    },
    services: {
      provide: (name: string, impl: Record<string, Handler>) => ((service = impl), assertEquals(name, 'inbox-feed'), reg),
      emit: (_: string, event: string, _data: unknown, { project }: { project: string }) => (events.push({ project, event }), Promise.resolve()),
    },
    projects: { watch: (h: Handler) => (h([{ id: 'p1' }, { id: 'p2' }]), Promise.resolve(reg)) },
    log: { warn: (line: string) => void logged.push(line) },
    settings: { get: () => Promise.resolve(settings), secret: () => Promise.resolve(secret), watch: (h: Handler) => ((on.settings = h), Promise.resolve(h(settings)).then(() => reg)) },
    blobs: { put: () => Promise.resolve({ $blob: 'b' }) },
    links: { open: (url: string, { client }: { client: unknown }) => (links.push({ url, client }), Promise.resolve()) },
    actions: { on: (id: string, h: Handler) => ((on[`action ${id}`] = h), reg), update: () => Promise.resolve() },
    views: {
      open: (options: Record<string, unknown>) => {
        if (!agents && options.sendTo) return Promise.reject(Object.assign(new Error('no such agent'), { code: 'refused' }))
        const v: View = { options, placement: views.length + 1 }
        views.push(v)
        return Promise.resolve({ placement: v.placement, ...says(v) })
      },
      list: () => Promise.resolve(views.filter((v) => !v.closed).map((v) => ({ placement: v.placement, key: v.options.key, host: v.options.host, ...says(v), close: () => ((v.closed = true), Promise.resolve()) }))),
      onItemText: (view: string, h: Handler) => ((on[`text ${view}`] = h), reg),
      onMessage: (view: string, h: Handler) => ((on[view] = h), reg),
      watch: (view: string, h: Handler) => (h(view === 'account' ? [{ post: (m: unknown) => (posted.push(m), Promise.resolve()) }] : []), Promise.resolve(reg)),
    },
  }
  await plugin.activate(ctx as Any)
  return {
    links, logged, events, posted, views, kept,
    page: (m: unknown, from: object = OWNER) => Promise.resolve().then(() => on.account!(m, { from })),
    issue: (m: unknown, from: object = OWNER, at: object = { instance: 'w1', placement: 1 }) => Promise.resolve().then(() => on.issue!(m, { from, post: () => Promise.resolve(), ...at })),
    press: (id: string, view: number, from: object = OWNER) => on[`action ${id}`]!({ view }, from),
    text: (key: string, from: object = OWNER) => Promise.resolve().then(() => on['text issue']!({ key, placement: 1, from })),
    call: (method: string, args: unknown = {}, from: object = INBOX) => Promise.resolve().then(() => service[method]!(args, from)),
    save: (more: object, saved: string | null = secret) => ((secret = saved), on.settings!(settings = { ...settings, ...more })),
    noAgent: () => (agents = false),
  }
}
/** Until it is so. */
async function until(what: string, so: () => boolean | Promise<boolean>) {
  for (const end = Date.now() + 20_000; Date.now() < end; await new Promise((go) => setTimeout(go, 2))) if (await so()) return
  throw new Error(`never: ${what}`)
}
const listed = (p: Awaited<ReturnType<typeof started>>, n = 5) => until('the list is read', async () => (await p.call('snapshot')).total === n)
const stopped = (run: (p: Awaited<ReturnType<typeof started>>) => Promise<void>, o = {}) => async () => {
  const p = await started(o)
  try {
    await run(p)
    // Nothing of an issue or of the sign-in is ever in the log.
    if (/HARB|Checkout|ATATT|harbor/i.test(p.logged.join())) throw new Error('private words in the log')
  } finally {
    await plugin.deactivate?.()
  }
}

Deno.test('the stand-in has the exports of the real one', async () => {
  const real = await Deno.readTextFile(new URL('../backend/atlassian.js', import.meta.url))
  const names = [...real.matchAll(/^export (?:async )?(?:const|function) (\w+)/gm)].map((m) => m[1]).sort()
  assertEquals(Object.keys(standIn).sort(), names)
})

Deno.test('a source as Inbox knows it: what it can, the list, a mark, an issue opened with the agent or without', stopped(async (p) => {
  await listed(p)
  const said = await p.call('describe')
  if (said.can.includes('signIn') || !said.can.includes('setRead')) throw new Error(`can ${said.can}`)
  const { items } = await p.call('snapshot')
  const item = items.find((i: Any) => i.from.name === 'HARB-212')
  assertEquals([item.title, item.read, item.mentionsMe], ['Checkout retries answer twice', false, true])
  await p.call('open', { id: item.id, where: 'overlay', agent: 'agentloft.claude/claude' })
  assertEquals([p.views[0]!.options.title, p.views[0]!.options.sendTo !== undefined], ['HARB-212 Checkout retries answer twice', true])
  p.noAgent()
  await p.call('open', { id: item.id, where: 'tab', agent: 'gone' })
  assertEquals([p.views[1]!.options.host, p.views[1]!.options.sendTo], ['tab', undefined])
  if (!(await p.text(p.views[0]!.options.key as string)).includes('I can reproduce it with a 30 s timeout')) throw new Error('no text for the agent')
  await p.press('web', 1)
  assertEquals(p.links, [{ url: `https://${SITE}/browse/HARB-212`, client: 7 }])
  // Read closes an overlay and leaves a tab, each once its page has drawn it.
  await p.press('read', 1)
  assertEquals(p.views[0]!.closed, undefined)
  for (const placement of [1, 2]) {
    const at = { instance: `w${placement}`, placement }
    let head: Any
    await until('it is read', async () => (head = await p.issue({ do: 'hello' }, OWNER, at)).state === 'ready')
    await p.issue({ do: 'drawn', version: head.version }, OWNER, at)
  }
  await p.press('read', 1)
  assertEquals([p.views[0]!.closed, (await p.call('snapshot')).items.find((i: Any) => i.id === item.id).read], [true, true])
  await p.press('read', 2)
  assertEquals([p.views[1]!.closed, (await p.call('snapshot')).items.find((i: Any) => i.id === item.id).read], [undefined, false])
  for (const bad of [{}, { id: item.id, where: 'panel' }, { id: 7, where: 'tab' }]) await refused(p.call('open', bad), 'badParams')
  await refused(p.call('open', { id: '99', where: 'tab' }), 'notFound')
}))

Deno.test('a guest gets nothing, through whichever door', stopped(async (p) => {
  await listed(p)
  for (const from of [GUEST, { ...INBOX, guest: 'g1' }]) {
    for (const [method, args] of [['describe'], ['snapshot'], ['setRead', { ids: ['10212'], read: true }], ['content', { id: '10212' }], ['open', { id: '10212', where: 'tab' }]] as const) await refused(p.call(method, args, from), 'refused')
    await refused(p.page({ do: 'look' }, from), 'refused')
    await refused(p.issue({ do: 'hello', issue: '10212' }, from), 'refused')
    await refused(p.text('10212', from), 'refused')
  }
}))

Deno.test('the settings page: whose Jira it is, what is wrong, and Atlassian’s page for a press', stopped(async (p) => {
  assertEquals((await p.page({ do: 'test' })).account, { state: 'signedIn', name: 'Sam Wells', problem: null })
  await p.save({}, 'WRONG')
  assertEquals((await p.page({ do: 'test' })).account.problem.why, 'auth')
  assertEquals(p.posted.at(-1).account.problem.why, 'auth')
  await p.page({ do: 'tokens' })
  assertEquals(p.links, [{ url: 'https://id.atlassian.com/manage-profile/security/api-tokens', client: 7 }])
  await p.save({ site: '' })
  assertEquals((await p.page({ do: 'look' })).account.state, 'off')
}))

Deno.test('another account: the titles of the open issues are gone; the same one after a stop keeps them', async () => {
  const kept = new Map<string, unknown>()
  const views: View[] = []
  await stopped(async (p) => {
    await listed(p)
    await p.call('open', { id: '10212', where: 'tab' })
    await until('it is kept whose they are', () => kept.has('titles'))
  }, { kept, views })()
  await stopped(async (p) => {
    await listed(p)
    assertEquals(views[0]!.title, 'HARB-212 Checkout retries answer twice')
    await p.save({ email: 'lena@harbor.example' })
    await until('nameless', () => views[0]!.title === 'Issue')
    assertEquals((await p.call('snapshot')).total, 0)
    // Its key has the account in it, so it is nobody else's issue of that number.
    const key = views[0]!.options.key as string
    if (!/^[0-9a-f]{32}\/10212$/.test(key)) throw new Error(key)
    // The host says which issue a page shows, whatever the page says.
    const other = `${'b'.repeat(32)}/10212`
    views.push({ options: { key: other }, placement: 2 })
    for (const claim of [undefined, other]) {
      assertEquals((await p.issue({ do: 'hello', issue: claim })).notice.title, 'This issue is from another Jira')
      assertEquals(await p.issue({ do: 'body', issue: claim, part: 'description' }), null)
    }
    assertEquals(await p.issue({ do: 'hello', issue: key }, OWNER, { instance: 'w9', placement: 9 }), null)
    assertEquals(await p.issue({ do: 'body', issue: key, part: 'description' }, OWNER, { instance: 'w8', placement: 1 }), null)
    const e = await p.text(key).then(() => null, (x: Error) => x)
    assertEquals(e?.message, 'This issue is from another Jira')
  }, { kept, views })()
})
