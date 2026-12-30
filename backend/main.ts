// Jira: a source for Inbox. The feed, the view of one issue, and the Account card in Settings. Only the public plugin API. account.js has
// the sign-in, source.js the list, marks.js what the person has seen, issues.js what is open; http.js is the only way out, and it only
// reads. atlassian.js is the only file that knows the network.

import { AgentloftError, definePlugin } from 'agentloft:plugin'
import type { ActionTarget, BlobRef, Ctx, ErrorCode, From, Json, PlacementId, ProjectId, ViewHandle, ViewHost, ViewInstance } from 'agentloft:plugin'
import { Account } from './account.js'
import { cut } from './clean.js'
import { isId } from './http.js'
import { isKey, Issues, keyOf } from './issues.js'
import { Time } from './limit.js'
import { Source } from './source.js'
import { TOKENS } from './words.js'

const VIEW = 'account'
const ISSUE = 'issue'
const FEED = 'inbox-feed'
/** In the storage: whose issues the titles of the views are of. */
const TITLES = 'titles'

let stop: (() => void) | undefined

export default definePlugin({
  async activate(ctx: Ctx) {
    let pages: readonly ViewInstance[] = []
    const time = new Time()
    const refusal = (code: string, message: string, more?: object) => new AgentloftError(code as ErrorCode, message, more)
    const account: Account = new Account({
      settings: ctx.settings,
      time,
      changed: (what: { settings: boolean }) => {
        source.accountChanged(what)
        if (!what.settings) return issues.problemChanged()
        issues.accountChanged()
        void nameless()
      },
    })
    const issues: Issues = new Issues({
      account,
      source: () => source,
      time,
      put: (bytes: Uint8Array, type: string): Promise<BlobRef> => ctx.blobs.put(bytes, { type }),
      label: (placement: number, { read, busy, off, gone }: { read: boolean; busy: boolean; off: boolean; gone: boolean }) => {
        const target = { view: placement as PlacementId }
        // Its view may be closed by now.
        ctx.actions.update('read', { target, label: read ? 'Mark unread' : 'Mark read', busy, disabled: off }).catch(() => {})
        ctx.actions.update('web', { target, disabled: gone }).catch(() => {})
      },
    })
    const source: Source = new Source({
      account,
      storage: ctx.storage.app,
      emit: (project: string, event: string, data: object) => ctx.services.emit(FEED, event, data as Json, { project: project as ProjectId }),
      time,
      warn: (what: string) => ctx.log.warn(what),
      changed: () => tell(),
      shown: () => issues.shown(),
      refusal,
    })
    const status = () => ({ ...account.status(), problem: source.problem })
    const tell = () => {
      for (const p of pages) p.post({ account: status() }).catch(() => {})
    }

    /** Whose issues the views there are were opened with, also before a stop. `undefined`: not known. */
    let named = (await ctx.storage.app.get(TITLES).catch(() => null))?.value
    /** With another Jira a title of the last one is gone too: from the tabs, the headers and what is kept of them. */
    const nameless = async () => {
      const { owner } = account
      if (owner === undefined || owner === named) return
      const before = named
      named = owner
      if (owner === null || before !== undefined) {
        const views = await ctx.views.list({ view: ISSUE }).catch(() => [])
        await Promise.allSettled(views.flatMap((view) => [view.setTitle('Issue'), view.setMeta(null)]))
      }
      // Only now: after a stop on the way it is done again.
      await ctx.storage.app.set(TITLES, named ?? null).catch(() => {})
    }

    /** A guest's act has no business with the person's issues, whichever plugin it came through. */
    const owners = (from: From) => {
      if (from.guest !== undefined || from.principal.kind === 'guest') throw refusal('refused', 'The issues are the owner’s alone.')
    }
    const mine = <A, R>(answer: (args: A, from: From) => R) => (args: A, from: From) => {
      owners(from)
      return answer(args, from)
    }

    ctx.views.onMessage(VIEW, async (message: Json, page: ViewInstance) => {
      owners(page.from)
      const ask = (message as { do?: unknown } | null)?.do
      if (ask === 'look' || ask === 'test') await account.read()
      if (ask === 'test') {
        // What is wrong is in the status.
        await account.meet({ anew: true }).catch(() => {})
        source.again()
      } else if (ask === 'tokens' && page.from.client !== undefined) await ctx.links.open(TOKENS, { client: page.from.client })
      return { account: status() }
    })

    /** Opens an issue of the list in its view, or finds that view. For a click handed on, so nothing is waited for before. */
    const open = async (args: Json, from: From): Promise<null> => {
      const { id, where, agent } = (args ?? {}) as Record<string, unknown>
      if (typeof id !== 'string' || (where !== 'overlay' && where !== 'tab') || (agent !== undefined && agent !== null && typeof agent !== 'string')) {
        throw refusal('badParams', 'open takes an item’s id, where (overlay or tab) and an agent or null')
      }
      const item = isId(id) ? source.item(id) : undefined
      const key = keyOf(account.owner, id)
      if (!item || !key) throw refusal('notFound', 'It is no longer in the list.')
      const options = {
        view: ISSUE,
        host: where as ViewHost,
        // With the account in it: another Jira's issue of the same number is another view.
        key,
        title: cut(`${item.key} ${item.title}`.trim(), 80),
        focus: 'take' as const,
        project: from.project,
      }
      const plainly = () => ctx.views.open(options)
      const view = await (agent
        ? ctx.views.open({ ...options, sendTo: { newTab: { agent } } }).catch((e) => {
          // Not offered in this project: the person picks one at Send. What is about the view itself fails once more.
          if (e?.code !== 'refused' && e?.code !== 'badParams' && e?.code !== 'notFound') throw e
          return plainly()
        })
        : plainly())
      issues.open(key)
      // One that was there may have lost it, or have another summary by now.
      view.setTitle(options.title).catch(() => {})
      return null
    }
    /** The view a button of its header was pressed on. */
    const viewAt = async (target: ActionTarget, from: From): Promise<ViewHandle | undefined> => {
      owners(from)
      const views = await ctx.views.list({ view: ISSUE, project: from.project })
      return views.find((v) => 'view' in target && v.placement === target.view)
    }

    ctx.views.onMessage(ISSUE, async (message: Json, page: ViewInstance): Promise<Json> => {
      owners(page.from)
      const m = (message ?? {}) as Record<string, unknown>
      if (m.do === 'hello') {
        // Which issue it shows the host says, never the page.
        const at = (await ctx.views.list({ view: ISSUE })).find((v) => v.placement === page.placement)?.key
        return isKey(at) ? issues.hello(page, at) as Json : null
      }
      const key = issues.shownBy(page.instance)
      if (!key) return null
      if (m.do === 'body') return issues.body(key, m.part) as Json
      if (m.do === 'drawn') issues.drawn(page.instance, m.version)
      else if (m.do === 'again') issues.again(key)
      else if (m.do === 'pictures') void issues.pictures(key)
      return null
    })
    ctx.views.onItemText(ISSUE, ({ key, from }) => {
      owners(from)
      return issues.text(key)
    })
    ctx.actions.on('read', async (target, from) => {
      const view = await viewAt(target, from)
      if (!view?.key) return
      const read = await issues.mark(view.key, { placement: view.placement, client: from.client })
      // Read is done with, as in the list. In a tab it stays: there the person closes what they are done with.
      if (read && view.host === 'overlay') await view.close()
    })
    ctx.actions.on('web', async (target, from) => {
      const view = await viewAt(target, from)
      const address = view?.key && issues.address(view.key)
      if (address && from.client !== undefined) await ctx.links.open(address, { client: from.client })
    })
    // docs/plugins/inbox-feed.md in agentloft
    ctx.services.provide(FEED, {
      describe: mine(() => source.describe() as Json),
      snapshot: mine((args: Json) => source.snapshot(args) as Json),
      setRead: mine(async (args: Json) => (await source.setRead(args)) as Json),
      content: mine(async (args: Json) => (await source.content(args)) as Json),
      open: mine(open),
    })

    await ctx.views.watch(VIEW, (list) => {
      pages = list
    })
    await ctx.views.watch(ISSUE, (list) => issues.pagesAre(list))
    // Also called when the token is saved or cleared.
    await ctx.settings.watch(async (values) => {
      source.settings(values)
      await account.read()
    })
    await account.read()
    source.start()
    await ctx.projects.watch((list) => source.projects(list.map((p) => p.id)))
    stop = () => source.stop()
  },
  deactivate() {
    stop?.()
  },
})
