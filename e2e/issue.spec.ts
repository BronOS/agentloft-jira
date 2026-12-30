// One issue in its view (views/issue), against the stand-in for Jira: opened by a press handed on from another plugin as Inbox does it, in an
// overlay and in a tab. An issue is written by strangers: what the browser asks elsewhere is watched. The notes are agentloft's own; here
// they are on a real page.

import { cpSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { AGENTLOFT } from '../testkit/agentloft.mjs'
import { day, harbor } from '../testkit/jira/harbor.js'
import { change, comment, doc, issue, LENA, link, MAREK, node, p, SAM, text } from '../testkit/jira/issues.js'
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
  await expect(issue.locator('#kind')).toHaveText('Bug in Harbor shop')
  await expect(issue.locator('#line > *')).toHaveText(['In progress', 'High priority', 'Assigned to you', 'Reported by Lena Fischer', /^Due .*\d/])
  await expect(issue.locator('#facts')).toBeHidden()
  await issue.getByText('More', { exact: true }).click()
  await expect(issue.locator('#facts dt')).toHaveText(['Type', 'Project', 'Created', 'Changed', 'Labels'])
  await issue.getByText('More', { exact: true }).click()
  await expect(issue.locator('#changes li')).toHaveText(/^Lena Fischer moved it from To do to In progress /)
  await expect(issue.locator('.comment h3')).toHaveText(['You', 'Lena Fischer', 'Marek Novak'])
  await expect(issue.locator('.comment[data-new]')).toHaveCount(1)
  await expect(issue.locator('.comment[data-new]')).toContainText('@Sam Wells I can reproduce it')
  await expect(issue.getByRole('listitem').filter({ hasText: '.png' }).first()).toHaveText('receipts.png47 KB')
  // In the comment, and below the names what no text shows.
  await expect(issue.locator('.comment').getByRole('img', { name: 'receipts.png' })).toHaveJSProperty('naturalWidth', 420)
  await expect(issue.locator('#files').getByRole('img')).toHaveJSProperty('naturalWidth', 320)
  await expect(issue.getByRole('region', { name: 'Table' })).toBeVisible()
  await shots(page, '1-issue')
  await axe(page, '.ovl')
  await page.emulateMedia({ colorScheme: 'dark' })
  await axe(page, '.ovl')
  await page.emulateMedia({ colorScheme: null })
  await issue.getByText('The log', { exact: true }).click()
  await expect(issue.getByText('10:02:41 POST /pay 200')).toBeVisible()
  await issue.locator('#talk').evaluate((el) => el.scrollTo(0, 1e6))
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
  await expect(view(page).locator('#new')).toBeHidden()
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

/** As long as real ones are: what is asked first is far above what is new. */
const LONG = 'Webhooks arrive twice after a timeout'
const long = (more: Partial<Parameters<typeof issue>[2]> = {}) => {
  const now = Date.now()
  const said = (by: typeof LENA, ago: number, words: string) => comment(now, by, ago, words)
  return issue(now, 230, {
    summary: LONG, status: 'In progress', priority: 'High', type: 'Bug', created: 26_000, duedate: day(now, -3), labels: ['webhooks'],
    description: doc(...Array.from({ length: 14 }, (_, n) => p(`Part ${n + 1}. After a timeout the same webhook is delivered a second time, although the first one got through. Customers see two orders.`))),
    comments: [
      said(LENA, 25_900, 'Lantern Books wrote again, they refunded 6 orders by hand this week.'),
      said(MAREK, 25_800, 'Is it only one kind of event, or the others too?'),
      said(LENA, 25_700, 'All of them, as far as I can see.'),
      said(MAREK, 21_000, 'Please keep the payload out of the log when you fix it. '.repeat(6)),
      said(SAM, 20_000, 'I will take it after the release. My guess is that the retry has its own timer. '.repeat(6)),
      said(MAREK, 19_000, 'Fine for us. They can live with it until January. '.repeat(6)),
      said(MAREK, 45, 'I can reproduce it with a 30 s timeout. '.repeat(4)),
      said(LENA, 12, 'Lantern Books asks for a date. Is this week realistic?'),
    ],
    changes: [change(now, MAREK, 60, { status: ['To do', 'In progress'] })],
    ...more,
  })
}
const tops = (page: Page, ...at: string[]) => Promise.all(at.map(async (s) => (await view(page).locator(s).boundingBox())!.y))
const scrolled = (page: Page, at: string) => view(page).locator(at).evaluate((el) => el.scrollTop)
async function note(page: Page, f: Frame, words: string, says: string) {
  await selectText(page, f, words)
  await page.getByRole('group', { name: 'Selected text' }).getByRole('button', { name: /^Add note/ }).click()
  await page.getByRole('group', { name: 'New note' }).getByRole('textbox').fill(says)
  await page.keyboard.press('Enter')
}

test('side by side: the issue at its top and what is new in sight; the older comments are folded; each column scrolls and has its notes', async ({ context, page }) => {
  await start(context, page, shop([long()]))
  const f = await open(page, LONG)
  const v = view(page)
  await expect(v.locator('#since')).toHaveText('New')
  await expect(v.locator('#earlier > summary')).toHaveText('4 earlier comments')
  await expect(v.locator('#recent .comment h3')).toHaveText(['You', 'Marek Novak'])
  await expect(v.locator('#new .comment h3')).toHaveText(['Marek Novak', 'Lena Fischer'])
  await expect(v.locator('#new .face').first()).toHaveAttribute('data-initials', 'MN')
  await expect(v.locator('#line .alarm').last()).toHaveText(/^Overdue, was due /)
  await expect(v.locator('#title')).toBeInViewport({ ratio: 1 })
  await expect(v.locator('#new')).toBeInViewport({ ratio: 1 })
  expect(await scrolled(page, '#about')).toBe(0)
  const [about, talk] = await Promise.all(['#about', '#talk'].map((s) => v.locator(s).boundingBox()))
  expect(about!.x + about!.width).toBeLessThanOrEqual(talk!.x + 1)
  await shots(page, '9-side')
  await axe(page, '.ovl')

  // What a press acts on has the hand, and nothing else.
  const cursor = (at: string) => v.locator(at).first().evaluate((el) => getComputedStyle(el).cursor)
  expect(await Promise.all(['#more > summary', '#earlier > summary'].map(cursor))).toEqual(['pointer', 'pointer'])
  expect(await Promise.all(['#title', '#new', '.comment', '#line > *'].map(cursor))).not.toContain('pointer')

  await v.locator('#about').evaluate((el) => el.scrollTo(0, 200))
  const kept = await scrolled(page, '#talk')
  expect(kept).toBeGreaterThan(0)
  expect(await scrolled(page, '#about')).toBe(200)
  await v.locator('#earlier > summary').click()
  await expect(v.getByText('All of them, as far as I can see.')).toBeVisible()
  await v.locator('#earlier > summary').click()

  // On the left first: its number comes first, whatever its height.
  await note(page, f, 'Part 5. After a timeout', 'Which one?')
  // The open notes take some of the width, which makes the comments longer: what is new stays in sight.
  await expect(notes(page)).toBeVisible()
  await expect(v.locator('#new')).toBeInViewport({ ratio: 1 })
  await note(page, f, 'Is this week realistic?', 'Say Friday')
  await expect(v.locator('.al-note-numbers button')).toHaveText(['1', '2'])
  await expect(v.locator('.al-note-numbers button')).toHaveCount(2)
  await shots(page, '10-notes')
  await expect(async () => {
    const [one, two] = await Promise.all([0, 1].map((i) => v.locator('.al-note-numbers button').nth(i).boundingBox()))
    const [left, right, said] = await Promise.all(['#about', '#talk', '#fresh .comment:last-child .body'].map((s) => v.locator(s).boundingBox()))
    expect(one!.x).toBeGreaterThanOrEqual(left!.x)
    expect(one!.x + one!.width).toBeLessThanOrEqual(left!.x + 40)
    expect(two!.x).toBeGreaterThanOrEqual(right!.x)
    expect(two!.x + two!.width).toBeLessThanOrEqual(right!.x + 29)
    expect(Math.abs(two!.y - said!.y)).toBeLessThan(12)
  }).toPass()
  // And they are in sight: a press there is a press on them.
  const pressed = v.locator('.al-note-numbers button').evaluateAll((all) => all.map((b) => {
    const { x, y, width, height } = b.getBoundingClientRect()
    return document.elementFromPoint(x + width / 2, y + height / 2) === b
  }))
  expect(await pressed).toEqual([true, true])
  // With its column.
  const before = (await v.locator('.al-note-numbers button').nth(1).boundingBox())!.y
  const by = await v.locator('#talk').evaluate((el) => {
    const was = el.scrollTop
    el.scrollTo(0, was - 40)
    return was - el.scrollTop
  })
  await expect.poll(async () => Math.round((await v.locator('.al-note-numbers button').nth(1).boundingBox())!.y - before)).toBe(Math.round(by))
})

test('no room for both: the issue, its files, then the comments, from the top; back and forth what is read stays in sight', async ({ context, page }) => {
  await start(context, page, shop([long({ attachment: harbor(Date.now()).issues[0]!.fields.attachment })]))
  await page.setViewportSize({ width: 680, height: 800 })
  await open(page, LONG)
  const v = view(page)
  await expect(v.locator('#new')).toBeAttached()
  await shots(page, '11-narrow')
  const y = await tops(page, '#title', '#line', '#description', '#files', '#recent', '#new')
  expect(y).toEqual(y.toSorted((a, b) => a - b))
  expect(await scrolled(page, '#issue')).toBe(0)
  await v.locator('#issue').evaluate((el) => el.scrollTo(0, 1e6))
  await expect(v.locator('#new')).toBeInViewport()
  await shots(page, '12-narrow-end')
  await page.setViewportSize({ width: 1280, height: 800 })
  await expect.poll(() => v.locator('#issue').evaluate((el) => getComputedStyle(el).display)).toBe('grid')
  await expect(v.locator('#new')).toBeInViewport()
  await v.locator('#talk').evaluate((el) => el.scrollTo(0, 1e6))
  await page.setViewportSize({ width: 680, height: 800 })
  await expect.poll(() => v.locator('#issue').evaluate((el) => getComputedStyle(el).display)).toBe('block')
  await expect(v.locator('#new')).toBeInViewport()
})

test('marked read: no box, and nothing folds away; what comes later is new since then; without comments the issue has the width', async ({ context, page }) => {
  const talked = long()
  await start(context, page, shop([talked]))
  await open(page, LONG, 'tab')
  const v = view(page)
  await expect(v.locator('#new')).toBeVisible()
  await header(page, 'Mark read').click()
  await expect(v.locator('#new')).toBeHidden()
  await expect(v.locator('#earlier > summary')).toHaveText('4 earlier comments')
  await expect(v.locator('#recent .comment')).toHaveCount(4)
  await shots(page, '13-nothing-new')
  const made = comment(Date.now() + 1_000, LENA, 0, 'It is on the test shop.')
  talked.comments.push(made)
  talked.fields.updated = made.created
  j.jira(shop([talked]))
  await client.call('plugin.settings.set', { plugin: JIRA, key: 'minutes', value: 55 + (n % 5) })
  await expect(v.locator('#since')).toHaveText(/^New since (today|yesterday), /, { timeout: 20_000 })
  await expect(v.locator('#new .comment h3')).toHaveText(['Lena Fischer'])
  await expect(v.locator('#recent .comment')).toHaveCount(4)
  await shots(page, '14-since')

  await topTab(page, 'Test inbox').click()
  const lamp = 'The lamp’s page is slow on a phone'
  await open(page, lamp, 'tab')
  await expect(v.locator('#changes li')).toContainText('Lena Fischer created it and assigned it to you')
  await header(page, 'Mark read').click()
  await expect(v.locator('#talk')).toBeHidden()
  const [about, all] = await Promise.all(['#about', 'html'].map((at) => v.locator(at).boundingBox()))
  expect(about!.width).toBeGreaterThan(all!.width - 80)
  await shots(page, '15-no-comments')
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
  for (const at of ['html', '#issue']) expect(await v.locator(at).evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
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
