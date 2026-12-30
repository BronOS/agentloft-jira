// One issue in its view (views/issue), against the stand-in for Jira: opened by a press handed on from another plugin as Inbox does it, in an
// overlay and in a tab. An issue is written by strangers: what the browser asks elsewhere is watched. The notes are agentloft's own; here
// they are on a real page.

import { cpSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { AGENTLOFT } from '../testkit/agentloft.mjs'
import { harbor } from '../testkit/jira/harbor.js'
import { change, comment, doc, issue, LENA, link, MAREK, node, p, text } from '../testkit/jira/issues.js'
import { FILES } from '../testkit/jira/png.js'
import {
  approveBundled, AxeBuilder, ctrlKeysEverywhere, expect, freshProject, linkAndApprove, probe, said, selectText, signInTrusted, standInLog,
  standInSessions, test, topTab, untilHosts, type BrowserContext, type Client, type Frame, type Page, type PluginId,
} from './agentloft.ts'
import { browse, connect, JIRA, jiraDaemon, shots, SITE, view, type JiraDaemon } from './jira.ts'

test.describe.configure({ timeout: 120_000 })

const INBOX = 'test.inbox' as PluginId
const RETRIES = 'Checkout retries answer twice'
let j: JiraDaemon
let client: Client
let ready = false

test.beforeAll(async () => {
  j = await jiraDaemon({ also: ['agentloft.claude', 'agentloft.codex'] })
  ctrlKeysEverywhere(j.daemon)
  client = await j.daemon.trusted()
})
test.afterAll(async () => {
  await j?.daemon.stop()
})

const list = (page: Page) => view(page, 'a view from Test inbox')
const over = (page: Page) => page.locator('dialog.ovl[open]')
const notes = (page: Page) => page.getByRole('complementary', { name: 'Notes' })
const send = (page: Page) => page.getByRole('button', { name: 'Send to a new Claude Code tab', exact: true })
const header = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

/** What Jira holds: the made-up shop and what a spec adds. */
type Issues = ReturnType<typeof harbor>['issues']
const shop = (more: Issues = [], change: (issues: Issues) => void = () => {}) => {
  const { issues } = harbor(Date.now(), { files: FILES })
  change(issues)
  return { files: FILES, redirects: true, issues: [...issues, ...more] }
}

let n = 0
async function start(context: BrowserContext, page: Page, holds: object = shop()) {
  j.jira(holds)
  const pages = await browse(context)
  const web: string[] = []
  context.on('request', (r) => {
    const url = new URL(r.url())
    if (/^https?:$/.test(url.protocol) && url.host !== new URL(j.daemon.url).host) web.push(r.url())
  })
  const { project } = await freshProject(j.daemon, client, `shop${++n}`, 1)
  if (!ready) {
    await approveBundled(j.daemon, [project])
    await j.link(project)
    await connect(client)
    const dir = join(j.daemon.home, 'plugins', INBOX)
    cpSync(join(AGENTLOFT, 'testkit', 'inbox-feed', 'plugin'), dir, { recursive: true })
    // It asks Gmail unless it is told otherwise.
    const main = join(dir, 'backend/main.ts')
    writeFileSync(main, readFileSync(main, 'utf8').replace('bronos.gmail', JIRA))
    await linkAndApprove(j.daemon, dir, [project])
    ready = true
  } else {
    for (const plugin of ['agentloft.claude' as PluginId, 'agentloft.codex' as PluginId, JIRA, INBOX]) await client.call('plugin.enable', { plugin, project, on: true })
  }
  // A change of the settings looks at once.
  await client.call('plugin.settings.set', { plugin: JIRA, key: 'minutes', value: 2 + (n % 50) })
  await untilHosts(client, JIRA, (hosts) => hosts.some((h) => h.state === 'ready'), 'Jira’s backend is up')
  await page.setViewportSize({ width: 1280, height: 860 })
  await signInTrusted(context, page, j.daemon)
  await page.goto(`${j.daemon.url}/p/${project}`)
  await expect.poll(async () => (await probe(client, project, [], { name: 'qa-inbox' }).catch(() => ({ ok: false }))).ok).toBe(true)
  await topTab(page, 'Test inbox').click()
  return { project, pages, web }
}

async function open(page: Page, title: string, where: 'overlay' | 'tab' = 'overlay'): Promise<Frame> {
  await expect(async () => {
    await list(page).getByRole('button', { name: 'Read the list' }).click()
    await expect(list(page).getByText(title).first()).toBeVisible({ timeout: 800 })
  }).toPass({ timeout: 40_000 })
  await list(page).getByRole('button', { name: where === 'tab' ? `Open ${title} in a tab` : `Open ${title}`, exact: true }).click()
  if (where === 'overlay') await expect(over(page)).toBeVisible()
  await expect(view(page).locator('#title')).toHaveText(title)
  await expect(view(page).locator('#description')).not.toBeEmpty()
  return (await (await view(page).locator('html').elementHandle())!.ownerFrame())!
}
const got = () => {
  const session = standInSessions(j.daemon).at(-1)
  return session === undefined ? [] : standInLog(j.daemon, session, 'paste.log').flatMap((l) => ('paste' in l ? [String(l.paste).trimEnd()] : []))
}
const axe = async (page: Page, where: string) => expect((await new AxeBuilder({ page }).include(where).analyze()).violations).toEqual([])

test('an issue in an overlay: all it says, what is new, its pictures; a note and a comment go to a new Claude tab', async ({ context, page }) => {
  const { web } = await start(context, page)
  const f = await open(page, RETRIES)
  const issue = view(page)
  await expect(over(page)).toContainText('HARB-212')
  await expect(issue.locator('#facts dd')).toHaveText(['HARB-212, bug in Harbor shop', 'In progress', 'You', 'High', 'Lena Fischer'])
  await expect(issue.locator('#changes')).toContainText('Lena Fischer changed the status to In progress')
  await expect(issue.locator('.comment h3')).toHaveText(['You', 'Lena Fischer', 'Marek Novak'])
  await expect(issue.locator('.comment[data-new]')).toHaveCount(1)
  await expect(issue.locator('.comment[data-new]')).toContainText('@Sam Wells I can reproduce it')
  await expect(issue.getByRole('listitem').filter({ hasText: '.png' }).first()).toHaveText('receipts.png47 KB')
  // In the comment, and below the names what no text shows.
  await expect(issue.locator('.comment').getByRole('img', { name: 'receipts.png' })).toHaveJSProperty('naturalWidth', 420)
  await expect(issue.locator('#files').getByRole('img')).toHaveJSProperty('naturalWidth', 320)
  await expect(issue.getByRole('region', { name: 'Table' })).toBeVisible()
  await issue.locator('html').evaluate(() => scrollTo(0, 0))
  await shots(page, '1-issue')
  await axe(page, '.ovl')
  await page.emulateMedia({ colorScheme: 'dark' })
  await axe(page, '.ovl')
  await page.emulateMedia({ colorScheme: null })
  await issue.getByText('The log', { exact: true }).click()
  await expect(issue.getByText('10:02:41 POST /pay 200')).toBeVisible()
  await issue.locator('#said').scrollIntoViewIfNeeded()
  await issue.locator('html').evaluate(() => scrollTo(0, 1e6))
  await shots(page, '2-comments')

  await selectText(page, f, 'a 30 s timeout')
  await page.getByRole('group', { name: 'Selected text' }).getByRole('button', { name: /^Add note/ }).click()
  await page.getByRole('group', { name: 'New note' }).getByRole('textbox').fill('Is that our limit?')
  await page.keyboard.press('Enter')
  await expect(issue.locator('.al-note-numbers button')).toHaveText(['1'])
  const [mark, words] = await Promise.all([issue.locator('.al-note-numbers button').boundingBox(), issue.locator('.comment').last().boundingBox()])
  expect(mark!.x + mark!.width).toBeLessThanOrEqual(words!.x)
  await notes(page).getByRole('textbox', { name: /^On the whole/ }).fill('Find the cause')
  await shots(page, '3-notes')
  await send(page).click()
  await expect(over(page)).toHaveCount(0)
  await expect(said(page)).toContainText(/Your notes (are with|wait for) the new Claude Code tab/)
  await expect.poll(got).toHaveLength(1)
  const [, inside, after] = got()[0]!.split(/^===== The item (?:begins|ends) \d+ =====$/m)
  expect(inside).toContain(`Issue HARB-212, Bug, in Harbor shop\nAddress: https://${SITE}/browse/HARB-212\nStatus: In progress`)
  expect(inside).toMatch(/Comment 3 of 3: Marek Novak, [^\n]*, new -----\n@Sam Wells I can reproduce it/)
  expect(inside).toContain('4000 0027 6000 3184')
  expect(after).toContain('On the whole item: Find the cause\n\n1. > a 30 s timeout\n   Note: Is that our limit?')
  expect(web).toEqual([])
})

test('Mark read closes the overlay, unread comes back; Open in Jira opens the issue there', async ({ context, page }) => {
  const { pages } = await start(context, page)
  await open(page, RETRIES)
  const opened = context.waitForEvent('page')
  await header(page, 'Open in Jira').click()
  await (await opened).close()
  expect(pages).toEqual([`https://${SITE}/browse/HARB-212`])
  await header(page, 'Mark read').click()
  await expect(over(page)).toHaveCount(0)
  await open(page, RETRIES)
  await expect(view(page).locator('.comment[data-new]')).toHaveCount(0)
  await expect(view(page).locator('#changes')).toBeHidden()
  await header(page, 'Mark unread').click()
  // It stays open: unread is not done with.
  await expect(header(page, 'Mark read')).toBeVisible()
  await expect(view(page).locator('.comment[data-new]')).toHaveCount(1)
  await over(page).getByRole('button', { name: /^Close / }).click()
  await expect(over(page)).toHaveCount(0)
  await list(page).getByRole('button', { name: 'Read the list' }).click()
  await expect(list(page).getByText(`${RETRIES} (unread)`)).toBeVisible()
})

test('in a tab: a new comment comes by itself, said and not scrolled to', async ({ context, page }) => {
  await start(context, page)
  await open(page, RETRIES, 'tab')
  await expect(topTab(page, `HARB-212 ${RETRIES}`)).toHaveAttribute('aria-selected', 'true')
  const now = Date.now()
  j.jira(
    shop([], (issues) => {
      const made = comment(now, LENA, 0, 'The fix is on the test shop.')
      issues[0]!.comments.push(made)
      issues[0]!.fields.updated = made.created
    }),
  )
  // The settings page's Test looks at once; else it is up to two minutes.
  const settings = await context.newPage()
  await settings.goto(`${j.daemon.url}/settings/plugin/${JIRA}`)
  await view(settings).getByRole('button', { name: 'Test', exact: true }).click()
  await expect(view(settings).locator('#who')).toHaveText('Signed in as Sam Wells')
  await settings.close()
  await expect(view(page).locator('#news')).toContainText('A new comment from Lena Fischer', { timeout: 20_000 })
  await shots(page, '4-news')
  await view(page).getByRole('button', { name: 'Show it' }).click()
  await expect(view(page).getByText('The fix is on the test shop.')).toBeInViewport()
})

/** Written to do harm, and too wide. */
const hostile = () =>
  issue(Date.now(), 666, {
    summary: '<img src=x onerror=alert(1)>',
    description: doc(
      p('<script>parent.postMessage("x","*")</script>'),
      p(link('https://harbor.atlassian.net/login', 'https://evil.example/login'), ' ', link('press me', 'javascript:alert(1)')),
      node('mediaSingle', [node('media', undefined, { type: 'external', url: 'https://evil.example/pixel.png' })]),
      node('inlineCard', undefined, { url: 'https://evil.example/card' }),
      node('nobodyKnowsThis', [p('Its text shows.')], { style: 'position:fixed' }),
      node('table', [node('tableRow', Array.from({ length: 14 }, (_, n) => node('tableHeader', [p(`Column ${n + 1} of many`)])))]),
      node('codeBlock', [text('x'.repeat(400))]),
    ),
    comments: [comment(Date.now(), MAREK, 5, `${'long'.repeat(200)}`)],
    changes: [change(Date.now(), LENA, 9, { status: ['To do', '<b>Done</b>'] })],
  })

test('written to do harm: it is only text; links say where they go; nothing is asked elsewhere; a wide table scrolls by itself, also on a phone', async ({ context, page }) => {
  const { web } = await start(context, page, shop([hostile()]))
  const alerts: string[] = []
  page.on('dialog', (d) => (alerts.push(d.message()), d.dismiss()))
  await open(page, '<img src=x onerror=alert(1)>')
  const v = view(page)
  await expect(v.getByText('Its text shows.')).toBeVisible()
  await expect(v.getByText('<script>parent.postMessage("x","*")</script>')).toBeVisible()
  await expect(v.locator('main img, main script, main [style], main a[href]')).toHaveCount(0)
  await expect(v.getByRole('link', { name: 'press me' })).toHaveCount(0)
  const there = v.getByRole('link', { name: /harbor\.atlassian\.net/ })
  await expect(there).toHaveAttribute('data-goes', 'evil.example')
  await there.hover()
  await expect(v.locator('#goes')).toHaveText(/^https:\/\/evil\.example\/login/)
  const wide = v.getByRole('region', { name: 'Table' })
  expect(await wide.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)
  await shots(page, '5-hostile')
  await page.setViewportSize({ width: 390, height: 780 })
  expect(await v.locator('html').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
  await shots(page, '6-phone')
  await axe(page, '.ovl')
  expect([alerts, web]).toEqual([[], []])
})

test('the token stops working while an issue is open: it says so and stays; without a token nothing of it is shown', async ({ context, page }) => {
  await start(context, page)
  await open(page, RETRIES, 'tab')
  await client.call('plugin.settings.set', { plugin: JIRA, key: 'token', value: 'WRONG' })
  await expect(view(page).locator('#notice')).toContainText('Jira does not accept', { timeout: 20_000 })
  await expect(view(page).locator('#title')).toHaveText(RETRIES)
  await shots(page, '7-token')
  await client.call('plugin.settings.set', { plugin: JIRA, key: 'email', value: '' })
  await expect(view(page).locator('#issue')).toBeHidden()
  await expect(view(page).locator('#title')).toBeEmpty()
  await shots(page, '8-out')
  await connect(client)
  // The address was saved again, which starts the backend anew under the open page.
  await expect(view(page).locator('#title')).toHaveText(RETRIES, { timeout: 20_000 })
  await expect(view(page).locator('#notice')).toBeHidden()
})
