// The backend against a fake ctx, with the stand-in for Jira in the place of backend/atlassian.js (scripts/test.mjs puts it there): what
// Inbox, the pages and the buttons ask and are told. Deno runs it (the node tests in test/ cannot import `agentloft:plugin`):
// `node scripts/test.mjs deno`.

import plugin from '../backend/main.ts'
import * as standIn from '../backend/atlassian.js'
import { harbor } from '../testkit/jira/harbor.js'
import { issue, LENA } from '../testkit/jira/issues.js'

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
type View = { options: Record<string, unknown>; placement: number; title?: string; meta?: string | null; closed?: boolean; ends?: ((o: { how: string }) => void)[] }

const SITE = 'harbor.atlassian.net'
const OWNER = { principal: { kind: 'device' }, client: 7, project: 'p1' }
const INBOX = { principal: { kind: 'plugin', plugin: 'bronos.inbox' }, client: 7, project: 'p1' }
const GUEST = { principal: { kind: 'guest' }, client: 9, project: 'p1' }

const MAIL = { source: 'bronos.gmail', id: 'm1', time: new Date(Date.now() - 44 * 60_000).toISOString(), read: false }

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
  /** What was asked of the mail's source, and what it answers. */
  const mails: Any[] = []
  const labels = new Map<number, Any>()
  let answer: Handler = () => null
  const end = (v: View, how = 'plugin') => {
    v.closed = true
    for (const go of v.ends ?? []) go({ how })
  }
  const says = (v: View) => ({ setTitle: (t: string) => ((v.title = t), Promise.resolve()), setMeta: (m: string | null) => ((v.meta = m), Promise.resolve()),
    setSendTo: (to: unknown) => ((v.options.sendTo = to), Promise.resolve()),
    closed: new Promise<{ how: string }>((go) => (v.ends ??= []).push(go)),
    close: () => (end(v), Promise.resolve()) })
  const ctx = {
    plugin: { id: 'bronos.jira' },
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
      use: (name: string, { to, project }: { to: string; project: string }) => new Proxy({}, {
        get: (_, method) => async (args: Any, o: Any) => {
          mails.push({ name, to, project, method, args, ...(o?.hand ? { hand: true } : {}) })
          return await answer(method, args, o)
        },
      }),
      emit: (_: string, event: string, _data: unknown, { project }: { project: string }) => (events.push({ project, event }), Promise.resolve()),
    },
    projects: { watch: (h: Handler) => (h([{ id: 'p1' }, { id: 'p2' }]), Promise.resolve(reg)) },
    log: { warn: (line: string) => void logged.push(line) },
    settings: { get: () => Promise.resolve(settings), secret: () => Promise.resolve(secret), watch: (h: Handler) => ((on.settings = h), Promise.resolve(h(settings)).then(() => reg)) },
    blobs: { put: () => Promise.resolve({ $blob: 'b' }) },
    links: { open: (url: string, { client }: { client: unknown }) => (links.push({ url, client }), Promise.resolve()) },
    actions: { on: (id: string, h: Handler) => ((on[`action ${id}`] = h), reg), update: (id: string, o: Any) => (id === 'read' && labels.set(o.target.view, o), Promise.resolve()) },
    views: {
      open: (options: Record<string, unknown>) => {
        if (!agents && options.sendTo) return Promise.reject(Object.assign(new Error('no such agent'), { code: 'refused' }))
        // As the host does: with the same key there is one view.
        const there = views.find((v) => !v.closed && v.options.key === options.key && v.options.host === options.host)
        const v: View = there ?? { options, placement: views.length + 1, title: options.title as string }
        if (!there) views.push(v)
        else if (options.sendTo) v.options.sendTo = options.sendTo
        return Promise.resolve({ placement: v.placement, key: v.options.key, ...says(v) })
      },
      list: () => Promise.resolve(views.filter((v) => !v.closed).map((v) => ({ placement: v.placement, key: v.options.key, host: v.options.host, project: v.options.project, ...says(v) }))),
      onItemText: (view: string, h: Handler) => ((on[`text ${view}`] = h), reg),
      onMessage: (view: string, h: Handler) => ((on[view] = h), reg),
      watch: (view: string, h: Handler) => (h(view === 'account' ? [{ post: (m: unknown) => (posted.push(m), Promise.resolve()) }] : []), Promise.resolve(reg)),
    },
  }
  await plugin.activate(ctx as Any)
  return {
    links, logged, events, posted, views, kept, mails, labels,
    answers: (h: Handler) => (answer = h),
    page: (m: unknown, from: object = OWNER) => Promise.resolve().then(() => on.account!(m, { from })),
    issue: (m: unknown, from: object = OWNER, at: object = { instance: 'w1', placement: 1 }) => Promise.resolve().then(() => on.issue!(m, { from, post: () => Promise.resolve(), ...at })),
    press: (id: string, view: number, from: object = OWNER) => on[`action ${id}`]!({ view }, from),
    text: (key: string, from: object = OWNER) => Promise.resolve().then(() => on['text issue']!({ key, placement: 1, from })),
    call: (method: string, args: unknown = {}, from: object = INBOX) => Promise.resolve().then(() => service[method]!(args, from)),
    save: (more: object, saved: string | null = secret) => ((secret = saved), on.settings!(settings = { ...settings, ...more })),
    noAgent: () => (agents = false), end,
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
  assertEquals([p.views[1]!.options.host, p.views[1]!.options.sendTo], ['tab', null])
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
    for (const [method, args] of [['describe'], ['snapshot'], ['setRead', { ids: ['10212'], read: true }], ['content', { id: '10212' }], ['open', { id: '10212', where: 'tab' }], ['openFor', { key: 'HARB-212', mail: MAIL, where: 'tab' }]] as const) await refused(p.call(method, args, from), 'refused')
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

const ready = async (p: Awaited<ReturnType<typeof started>>, placement: number) => {
  const at = { instance: `w${placement}`, placement }
  let head: Any
  // Opened anew it is read anew, and may have another version just after it was drawn.
  await until('it is read and drawn', async () => {
    head = await p.issue({ do: 'hello' }, OWNER, at)
    if (head.state !== 'ready') return false
    await new Promise((go) => setTimeout(go, 5))
    await p.issue({ do: 'drawn', version: head.version }, OWNER, at)
    return p.labels.get(placement)?.disabled === false
  })
  return { head, at }
}

Deno.test('a mail opens as its issue: at once, once however it is opened, and back to the mail with the click', stopped(async (p) => {
  await listed(p)
  await p.call('openFor', { key: 'HARB-212', mail: MAIL, where: 'overlay', agent: 'claude' })
  const [view] = p.views
  assertEquals([/\/10212$/.test(view!.options.key as string), view!.title, view!.options.focus, view!.options.sendTo], [true, 'HARB-212 Checkout retries answer twice', 'take', { newTab: { agent: 'claude' } }])
  const { head, at } = await ready(p, 1)
  assertEquals([head.mail.name, head.mail.about.by, head.mail.about.act], ['HARB-212', 'Marek Novak', 'commented'])
  // Refused: it stays, and says why.
  for (const [e, line] of [[{ reason: 'notFound' }, /no longer there/], [{ reason: 'noProvider' }, /is off/], [{ code: 'failed' }, /could not be opened/]] as const) {
    p.answers(() => Promise.reject(Object.assign(new Error('x'), e)))
    const said = await p.issue({ do: 'mail' }, OWNER, at)
    if (!line.test(said.failed)) throw new Error(said.failed)
  }
  assertEquals(view!.closed, undefined)
  // A press that was too old opens it all the same.
  p.mails.length = 0
  p.answers((_: string, __: Any, o: Any) => o?.hand ? Promise.reject(Object.assign(new Error('x'), { reason: 'noClick' })) : null)
  assertEquals(await p.issue({ do: 'mail' }, OWNER, at), null)
  const asked = { name: 'inbox-feed', to: 'bronos.gmail', project: 'p1', method: 'open', args: { id: 'm1', where: 'overlay', agent: 'claude', about: { source: 'bronos.jira', key: 'HARB-212', id: '10212' } } }
  assertEquals([p.mails, view!.closed], [[{ ...asked, hand: true }, asked], true])
  for (const bad of [{}, { key: 'harb-1', mail: MAIL, where: 'tab' }, { key: 'HARB-212', where: 'tab' }, { key: 'HARB-212', mail: { ...MAIL, time: 'x' }, where: 'tab' }, { key: 'HARB-212', mail: MAIL, where: 'panel' }]) await refused(p.call('openFor', bad), 'badParams')
  // From its own row there is no switch, also in the view that was opened for the mail.
  await p.call('openFor', { key: 'HARB-212', mail: MAIL, where: 'tab' })
  await p.call('open', { id: '10212', where: 'tab' })
  assertEquals([p.views.length, (await ready(p, 2)).head.mail], [2, undefined])
  await p.save({ site: '' })
  await refused(p.call('openFor', { key: 'HARB-212', mail: MAIL, where: 'tab' }), 'refused')
}))

Deno.test('an issue that is in no list: called by its key until Jira says more, and one view from then on, also after a stop', async () => {
  const kept = new Map<string, unknown>()
  const views: View[] = []
  const more = () => (globalThis as Any).JIRA.issues.push(issue(Date.now(), 300, { summary: 'Boxes for the glass', assignee: LENA }))
  await stopped(async (p) => {
    await listed(p)
    more()
    await p.call('openFor', { key: 'HARB-300', mail: MAIL, where: 'tab' })
    assertEquals([/\/HARB-300$/.test(views[0]!.options.key as string), views[0]!.title], [true, 'HARB-300'])
    const { head, at } = await ready(p, 1)
    assertEquals([head.mail.about, head.title], [null, 'Boxes for the glass'])
    await until('it has its name', () => views[0]!.title === 'HARB-300 Boxes for the glass')
    await p.call('openFor', { key: 'HARB-300', mail: MAIL, where: 'tab', agent: 'codex' })
    assertEquals(views.length, 1)
    await p.issue({ do: 'mail' }, OWNER, at)
    assertEquals(p.mails[0].args.agent, 'codex')
    assertEquals(p.mails[0].args.about, { source: 'bronos.jira', key: 'HARB-300' })
    await p.call('openFor', { key: 'HARB-300', mail: MAIL, where: 'tab', agent: 'codex' })
  }, { kept, views })()
  await stopped(async (p) => {
    await listed(p)
    more()
    assertEquals((await ready(p, 2)).head.mail.time, MAIL.time)
    // No word of a mail is kept.
    assertEquals((kept.get('mails') as unknown[][])[0]!.slice(2, 5), ['bronos.gmail', 'm1', MAIL.time])
    await p.issue({ do: 'mail' }, OWNER, { instance: 'w2', placement: 2 })
    assertEquals(p.mails[0].args.agent, 'codex')
  }, { kept, views })()
})

Deno.test('Mark read marks the mail too, without waiting for it; what its source refuses is on the page', stopped(async (p) => {
  await listed(p)
  await p.call('openFor', { key: 'HARB-212', mail: MAIL, where: 'tab' })
  const { at } = await ready(p, 1)
  const said = async () => (await p.issue({ do: 'hello' }, OWNER, at)).notice
  let go = (_: unknown) => {}
  p.answers(() => new Promise((y) => (go = y)))
  await p.press('read', 1)
  assertEquals([p.mails.map(({ to, method, args }) => [to, method, args]), (await p.call('snapshot')).items.find((i: Any) => i.id === '10212').read], [[['bronos.gmail', 'setRead', { ids: ['m1'], read: true }]], true])
  go({ done: [], refused: [{ id: 'm1', reason: 'busy', text: 'Gmail asks to wait.' }] })
  await until('it is said', async () => (await said())?.text === 'Gmail asks to wait.')
  await ready(p, 1)
  p.answers(() => ({ done: ['m1'], refused: [] }))
  await p.press('read', 1)
  await p.press('read', 1)
  assertEquals(p.mails.map(({ args }) => args.read), [true, true, false])
  assertEquals((await p.call('snapshot')).items.find((i: Any) => i.id === '10212').read, false)
}))

const items = async (p: Awaited<ReturnType<typeof started>>) => (await p.call('snapshot')).items.find((i: Any) => i.id === '10212')
const OTHER = { ...MAIL, id: 'm2' }

Deno.test('a mark and a switch are of the mail they began with, whatever the tab is opened for meanwhile', stopped(async (p) => {
  await listed(p)
  await p.call('openFor', { key: 'HARB-212', mail: MAIL, where: 'tab' })
  const { at } = await ready(p, 1)
  // The other mail comes while the issue is being marked.
  const pressed = p.press('read', 1)
  await Promise.resolve()
  const opened = p.call('openFor', { key: 'HARB-212', mail: OTHER, where: 'tab' })
  await Promise.all([pressed, opened])
  assertEquals(p.mails.map(({ args }) => args.ids), [['m1']])
  // And while the first one is being opened.
  let go = (_: unknown) => {}
  p.answers(() => new Promise((y) => (go = y)))
  await p.call('openFor', { key: 'HARB-212', mail: MAIL, where: 'tab' })
  const switched = p.issue({ do: 'mail' }, OWNER, at)
  await until('it is asked', () => p.mails.length === 2)
  await p.call('openFor', { key: 'HARB-212', mail: OTHER, where: 'tab' })
  go(null)
  assertEquals([await switched, p.views[0]!.closed], [null, undefined])
  // What is said of the first mail is not said of the other one.
  await p.call('openFor', { key: 'HARB-212', mail: MAIL, where: 'tab' })
  await ready(p, 1)
  await p.press('read', 1)
  await until('it is asked', () => p.mails.length === 3)
  await p.call('openFor', { key: 'HARB-212', mail: OTHER, where: 'tab' })
  go({ done: [], refused: [{ id: 'm1', reason: 'busy', text: 'No.' }] })
  await new Promise((y) => setTimeout(y, 5))
  assertEquals((await p.issue({ do: 'hello' }, OWNER, at)).notice, null)
}))

Deno.test('an overlay waits for what the mail’s source says: it closes when the mark is taken or nothing comes, and says a refusal', stopped(async (p) => {
  await listed(p)
  const overlay = async (n: number, answer: Handler) => {
    await p.call('setRead', { ids: ['10212'], read: false })
    await p.call('openFor', { key: 'HARB-212', mail: MAIL, where: 'overlay' })
    const { at } = await ready(p, n)
    p.answers(answer)
    const from = Date.now()
    await p.press('read', n)
    return { closed: p.views[n - 1]!.closed, ms: Date.now() - from, notice: (await p.issue({ do: 'hello' }, OWNER, at))?.notice?.text }
  }
  const no = await overlay(1, () => ({ done: [], refused: [{ id: 'm1', reason: 'busy', text: 'Mail asks to wait.' }] }))
  assertEquals([no.closed, no.notice, (await items(p)).read], [undefined, 'Mail asks to wait.', true])
  p.end(p.views[0]!)
  const yes = await overlay(2, () => ({ done: ['m1'], refused: [] }))
  assertEquals([yes.closed, yes.ms < 1_000], [true, true])
  const never = await overlay(3, () => new Promise(() => {}))
  assertEquals([never.closed, never.ms >= 1_400 && never.ms < 3_000], [true, true])
}))

Deno.test('Send in a tab that is there goes to the agent of the last opening, or to none', stopped(async (p) => {
  await listed(p)
  const to = async (agent: string | null, mail?: object) => {
    await (mail ? p.call('openFor', { key: 'HARB-212', mail, where: 'tab', agent }) : p.call('open', { id: '10212', where: 'tab', agent }))
    return p.views[0]!.options.sendTo
  }
  assertEquals([await to('claude'), await to(null, MAIL), await to('codex', MAIL), await to(null)], [{ newTab: { agent: 'claude' } }, null, { newTab: { agent: 'codex' } }, null])
  await to('claude')
  p.noAgent()
  assertEquals([await to('gone'), p.views.length], [null, 1])
}))

Deno.test('after a stop the mail’s state is not known: Mark read, and never the issue unread', async () => {
  const kept = new Map<string, unknown>()
  const views: View[] = []
  await stopped(async (p) => {
    await listed(p)
    await p.call('openFor', { key: 'HARB-212', mail: MAIL, where: 'tab' })
    await p.call('setRead', { ids: ['10212'], read: true })
  }, { kept, views })()
  await stopped(async (p) => {
    await listed(p)
    await ready(p, 1)
    assertEquals(p.labels.get(1)?.label, 'Mark read')
    await p.press('read', 1)
    assertEquals([p.mails.map(({ args }) => args), (await items(p)).read], [[{ ids: ['m1'], read: true }], true])
  }, { kept, views })()
})

Deno.test('what is kept of a mail goes with its view, also of one that closed while the plugin was off, and all of it at a sign-out', async () => {
  const kept = new Map<string, unknown>()
  const views: View[] = []
  await stopped(async (p) => {
    await listed(p)
    await p.call('openFor', { key: 'HARB-212', mail: MAIL, where: 'tab' })
    await until('it is kept', () => kept.has('mails'))
    // The plugin's own end is not the view's.
    p.end(views[0]!, 'stopped')
    views[0]!.closed = false
    await new Promise((y) => setTimeout(y, 5))
    assertEquals(kept.has('mails'), true)
    await p.call('openFor', { key: 'HARB-208', mail: OTHER, where: 'tab' })
    await until('both are', () => (kept.get('mails') as unknown[]).length === 2)
    p.end(views[1]!, 'person')
    await until('one is gone', () => (kept.get('mails') as unknown[]).length === 1)
  }, { kept, views })()
  views[0]!.closed = true
  const old = structuredClone(kept.get('mails'))
  await stopped(async () => {
    await until('it is gone', () => !kept.has('mails'))
  }, { kept, views })()
  views[0]!.closed = false
  kept.set('mails', old)
  await stopped(async (p) => {
    await listed(p)
    assertEquals(kept.has('mails'), true)
    // It is in the storage alone, as after a list that failed.
    await p.save({ site: '' })
    await until('all is gone', () => !kept.has('mails'))
  }, { kept, views })()
})

Deno.test('the strip is the owner’s: a guest’s window gets none of it, and before the issue is shown Mark read marks nothing', stopped(async (p) => {
  await listed(p)
  await p.call('openFor', { key: 'HARB-212', mail: MAIL, where: 'tab' })
  const heard: unknown[] = []
  const guest = { instance: 'g', placement: 1, post: (m: unknown) => (heard.push(m), Promise.resolve()) }
  for (const m of [{ do: 'hello' }, { do: 'mail' }, { do: 'drawn', version: 1 }]) await refused(p.issue(m, GUEST, guest), 'refused')
  await refused(Promise.resolve(p.press('read', 1, GUEST)), 'refused')
  // The page is there, but has drawn nothing.
  await p.press('read', 1)
  await p.issue({ do: 'hello' }, OWNER, { instance: 'w1', placement: 1 })
  await p.press('read', 1)
  assertEquals([p.mails, (await items(p)).read], [[], false])
  await ready(p, 1)
  await p.press('read', 1)
  assertEquals([p.mails.length, (await items(p)).read, heard, p.views[0]!.options.params], [1, true, [], undefined])
}))
