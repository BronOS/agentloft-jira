// A made-up source of mails, for what goes on between a mail of Jira's and its issue (docs/plugins/inbox-feed.md in agentloft, "Mails about an
// item"). It has the mails of `items.json`, which a spec writes before it links the plugin and again to change them. One with "refuse" in its
// title cannot be marked, one with "gone" in it cannot be opened. Its view shows what it was asked, and has the switch to the issue.

import { AgentloftError, definePlugin } from 'agentloft:plugin'
import type { Ctx, From, Json, PluginId, ProjectId, ViewHost } from 'agentloft:plugin'

type Item = { id: string; title: string; time: string; read: boolean }
type Opened = { id: string; where: ViewHost; agent: string | null; about?: { source: string; key: string } }
const FILE = new URL('./items.json', import.meta.url)
const FEED = 'inbox-feed'

export default definePlugin({
  async activate(ctx: Ctx) {
    let text = await Deno.readTextFile(FILE)
    let items = JSON.parse(text) as Item[]
    let list = Date.now()
    let projects: ProjectId[] = []
    const state = () => ({ state: 'ok', text: '', at: new Date().toISOString() })
    const sync = () => {
      list += 1
      for (const project of projects) ctx.services.emit(FEED, 'sync', { list, state: state() }, { project }).catch(() => {})
    }
    await ctx.projects.watch((on) => {
      projects = on.map((p) => p.id)
      sync()
    })
    setInterval(async () => {
      const now = await Deno.readTextFile(FILE).catch(() => text)
      if (now === text) return
      try {
        items = JSON.parse(now)
      } catch {
        // Half written: the next look has it.
        return
      }
      text = now
      sync()
    }, 50)
    const opened = new Map<number, Opened>()
    ctx.services.provide(FEED, {
      describe: () => ({ name: 'Mail', scope: 'All', gives: 'items', can: ['open', 'setRead'] }),
      snapshot: () => ({ list, total: items.length, items, state: state() }) as unknown as Json,
      open: async (args: Json, from: From) => {
        const o = args as unknown as Opened
        if (items.find((i) => i.id === o.id)?.title.includes('gone')) throw new AgentloftError('notFound', 'gone')
        const params = { args, handed: from.handed !== undefined } as Json
        const view = await ctx.views.open({ view: 'mail', host: o.where, key: o.id, title: `Mail ${o.id}`, params, focus: 'take', project: from.project })
        opened.set(view.placement, o)
        return null
      },
      setRead: (args: Json) => {
        const { ids, read } = args as { ids: string[]; read: boolean }
        const of = items.filter((i) => ids.includes(i.id))
        const no = of.filter((i) => i.title.includes('refuse'))
        for (const i of of) if (!no.includes(i)) i.read = read
        sync()
        return { done: ids.filter((id) => !no.some((i) => i.id === id)), refused: no.map((i) => ({ id: i.id, reason: 'busy', text: 'Mail asks to wait. Try again in a few minutes.' })) }
      },
    })
    ctx.views.onMessage('mail', async (_: Json, page) => {
      const { id, where, agent, about } = opened.get(page.placement)!
      const { time, read } = items.find((i) => i.id === id)!
      const mail = { source: ctx.plugin.id, id, time, read }
      await ctx.services.use(FEED, { to: about!.source as PluginId, project: page.from.project! }).openFor!({ key: about!.key, mail, where, agent }, { hand: true })
      await (await ctx.views.list({ view: 'mail' })).find((v) => v.placement === page.placement)?.close()
      return null
    })
  },
})
