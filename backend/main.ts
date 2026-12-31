// Jira: a source for Inbox. The feed, the view of one issue, and the Account card in Settings. Only the public plugin API. account.js has
// the sign-in, source.js the list, marks.js what the person has seen, issues.js what is open; http.js is the only way out, and it only
// reads. atlassian.js is the only file that knows the network.

import { AgentloftError, definePlugin } from 'agentloft:plugin'
import type { ActionTarget, BlobRef, Ctx, ErrorCode, From, Json, PlacementId, PluginId, ProjectId, ViewHandle, ViewHost, ViewInstance } from 'agentloft:plugin'
import { Account } from './account.js'
import { clean, cut } from './clean.js'
import { isId } from './http.js'
import { isKey, Issues, keyOf } from './issues.js'
import { Time } from './limit.js'
import { agentOf, isName, mailOf, Mails, marking } from './mails.js'
import { Names } from './names.js'
import { Source } from './source.js'
import { TOKENS } from './words.js'

const VIEW = 'account'
const ISSUE = 'issue'
const FEED = 'inbox-feed'
/** In the storage: whose issues the titles of the views are of. */
const TITLES = 'titles'
/** A mark may have to wait for a place in the quota of the mail's service. */
const MARK_MS = 60_000
/** An overlay that Mark read closes waits so long for what the mail's source says. */
const ANSWER_MS = 1_500

let stop: (() => void) | undefined

const titleOf = (key: string, title: string) => cut(`${key} ${title}`.trim(), 80)

export default definePlugin({
  async activate(ctx: Ctx) {
    let pages: readonly ViewInstance[] = []
    const time = new Time()
    const mails = new Mails(ctx.storage.app)
    const names = new Names(ctx.storage.app)
    await names.load()
    /** What is known of a view's mail goes with the view. `stopped` is the plugin's end, not the view's. */
    const follow = (view: ViewHandle) => {
      void view.closed.then(({ how }) => {
        if (how !== 'stopped') mails.drop(view.placement, view.key ?? '')
      })
    }
    const there = await ctx.views.list({ view: ISSUE }).catch(() => null)
    await mails.load(there)
    there?.forEach(follow)
    const refusal = (code: string, message: string, more?: object) => new AgentloftError(code as ErrorCode, message, more)
    const account: Account = new Account({
      settings: ctx.settings,
      time,
      changed: (what: { settings: boolean }) => {
        if (what.settings) {
          names.for(account.owner)
          mails.for(account.owner)
        }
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
      mail: (placement: number, key: string) => mails.of(placement, key),
      numberOf: (name: string) => names.number(name),
      numbered: (key: string, { id, key: name, title }: { id: string; key: string; title: string }) => {
        const [, called = ''] = key.split('/')
        names.put(id, called, called)
        names.put(id, called, name)
        // Until now the key was all there was to call it.
        void ctx.views.list({ view: ISSUE }).then((all) => Promise.all(all.filter((v) => v.key === key).map((v) => v.setTitle(titleOf(name, title))))).catch(() => {})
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

    type Mail = NonNullable<ReturnType<typeof mailOf>>
    const isHow = (where: unknown, agent: unknown) => (where === 'overlay' || where === 'tab') && (agent === undefined || agent === null || typeof agent === 'string')
    /** The last opening of each view: an earlier one that is answered later sets nothing. */
    const last = new Map<string, object>()
    /** Opens a view, or finds the one there is. For a click handed on, so nothing is waited for before. `mail`: what it is opened for. */
    const show = async (key: string, title: string, mail: Mail | null, { where, agent: asked }: { where?: unknown; agent?: unknown }, from: From): Promise<null> => {
      const agent = agentOf(asked)
      const which = `${from.project} ${key}`
      const me = {}
      last.set(which, me)
      let offered = agent !== null
      const options = {
        view: ISSUE,
        host: where as ViewHost,
        // With the account in it: another Jira's issue of the same number is another view.
        key,
        title,
        focus: 'take' as const,
        project: from.project,
      }
      const plainly = () => ctx.views.open(options)
      const view = await (agent !== null
        ? ctx.views.open({ ...options, sendTo: { newTab: { agent } } }).catch((e) => {
          // Not offered in this project: the person picks one at Send. What is about the view itself fails once more.
          if (e?.code !== 'refused' && e?.code !== 'badParams' && e?.code !== 'notFound') throw e
          offered = false
          return plainly()
        })
        : plainly())
      if (last.get(which) !== me) return null
      last.delete(which)
      // One that was there keeps the agent of the time before.
      if (!offered) view.setSendTo(null).catch(() => {})
      mails.put(view.placement, key, mail, agent)
      follow(view)
      issues.open(key)
      issues.mailChanged(key)
      // One that was there may have lost it, or have another summary by now.
      view.setTitle(title).catch(() => {})
      return null
    }
    /** Opens an issue of the list. */
    const open = async (args: Json, from: From): Promise<null> => {
      const { id, ...how } = (args ?? {}) as Record<string, unknown>
      if (typeof id !== 'string' || !isHow(how.where, how.agent)) throw refusal('badParams', 'open takes an item’s id, where (overlay or tab) and an agent or null')
      const item = isId(id) ? source.item(id) : undefined
      const called = names.called(id)
      const key = keyOf(account.owner, called)
      if (!item || !key) throw refusal('notFound', 'It is no longer in the list.')
      names.put(id, called, item.key)
      return await show(key, titleOf(item.key, item.title), null, how, from)
    }
    /** Opens the issue that a mail of Jira's names, whether or not it is in the list: Jira is asked for it when its view is there. */
    const openFor = async (args: Json, from: From): Promise<null> => {
      const { key: name, mail: given, ...how } = (args ?? {}) as Record<string, unknown>
      const mail = mailOf(given)
      if (!isName(name) || !mail || !isHow(how.where, how.agent)) throw refusal('badParams', 'openFor takes an issue’s key, a mail, where (overlay or tab) and an agent or null')
      const known = source.named(name)
      const id = known?.id ?? names.number(name as string)
      const called = id === undefined ? name as string : names.called(id)
      const key = keyOf(account.owner, called)
      if (!source.mailsFrom || !key) throw refusal('refused', 'Jira is not set up, or does not take the token.')
      if (id !== undefined) names.put(id, called, name as string)
      return await show(key, known ? titleOf(known.key, known.title) : name as string, mail, how, from)
    }
    type Linked = ReturnType<Mails['of']>
    /** Marks the mail a view was opened for along with the issue: the one it had at the press, whatever it is opened for meanwhile. Its service may take a minute. Answers whether it was taken. */
    const markMail = async ({ placement, key = '', project }: ViewHandle, mail: Linked, read: boolean): Promise<boolean> => {
      // `null`: it has no read marks.
      if (!mail || mail.read === null) return true
      const answered = marking(mail, read)
      issues.mailChanged(key)
      let refused: string | undefined
      try {
        const said = await ctx.services.use(FEED, { to: mail.source as PluginId, project }).setRead!({ ids: [mail.id], read }, { timeoutMs: MARK_MS }) as { refused?: { text?: unknown }[] } | null
        const [no] = Array.isArray(said?.refused) ? said.refused : []
        if (no) refused = clean(no.text, 200) || 'Its source did not take the mark.'
      } catch {
        refused = 'Its source could not be asked. Try once more.'
      }
      const isLast = answered(refused === undefined)
      if (mails.of(placement, key) === mail) issues.mailChanged(key, isLast && refused !== undefined ? { read, refused } : {})
      return refused === undefined
    }
    /** Hands the person's press on Mail to the mail's source, and lets this view go once the mail is there. Answers why it is not, in a line. */
    const toMail = async (page: ViewInstance, key: string): Promise<Json> => {
      const mail = mails.of(page.placement, key)
      const view = (await ctx.views.list({ view: ISSUE, project: page.from.project })).find((v) => v.placement === page.placement)
      const about = issues.nameOf(key)
      if (!view || !mail) return { failed: 'The mail is not known any more. Open it from Inbox.' }
      const source = ctx.services.use(FEED, { to: mail.source as PluginId, project: view.project })
      const args = { id: mail.id, where: view.host, agent: mail.agent, ...(about ? { about: { source: ctx.plugin.id, ...about } } : {}) }
      try {
        await source.open!(args, { hand: true }).catch((e) => {
          // The press was too old, and the source not asked: it opens, but not by itself in front.
          if (e?.reason !== 'noClick') throw e
          return source.open!(args)
        })
      } catch (e) {
        const { code, reason = code } = e as { code?: string; reason?: string }
        if (reason === 'notFound') return { failed: 'The mail is no longer there.' }
        if (reason === 'noProvider') return { failed: 'The plugin that has the mail is off here.' }
        return { failed: 'The mail could not be opened. Try once more.' }
      }
      // Opened for another one meanwhile: that press was the later one.
      if (mails.of(view.placement, key) === mail) await view.close().catch(() => {})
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
      if (m.do === 'mail') return await toMail(page, key)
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
      const mail = mails.of(view.placement, view.key)
      const read = await issues.mark(view.key, { placement: view.placement, client: from.client })
      if (read === null) return
      const marked = markMail(view, mail, read)
      // Read is done with, as in the list. In a tab it stays: there the person closes what they are done with.
      if (!read || view.host !== 'overlay') return
      // Its source may refuse the mail's mark, which only this page can say.
      let giveUp = () => {}
      const late = new Promise<boolean>((go) => (giveUp = time.after(ANSWER_MS, () => go(true))))
      const taken = await Promise.race([marked, late])
      giveUp()
      if (!taken) return
      // Meanwhile it may have been pressed again, moved to a tab, or opened for another mail.
      const now = mail ? await viewAt(target, from) : view
      if (now?.host === 'overlay' && mails.of(view.placement, view.key) === mail && (!mail || mail.read !== false)) await now.close()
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
      refresh: mine(() => source.refresh()),
      content: mine(async (args: Json) => (await source.content(args)) as Json),
      open: mine(open),
      openFor: mine(openFor),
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
