// A mail of Jira's opens as its issue, from the real Inbox, with a made-up source of mails (testkit/mail): the switch over the issue, to the
// mail and back, by mouse and by key; an issue that is in no list, one that is gone; both marks; and where the page opens.

import { cpSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PLUGIN } from '../testkit/agentloft.mjs'
import { harbor } from '../testkit/jira/harbor.js'
import { comment, issue, LENA, MAREK } from '../testkit/jira/issues.js'
import { FILES } from '../testkit/jira/png.js'
import { approveBundled, AxeBuilder, expect, freshProject, linkAndApprove, signInTrusted, test, type BrowserContext, type Page, type PluginId } from './agentloft.ts'
import { INBOX, linkInbox, over, row, show } from './inbox.ts'
import { browse, connect, jiraDaemon, shots, view, type JiraDaemon } from './jira.ts'

test.use({ viewport: { width: 1360, height: 900 }, actionTimeout: 15_000 })
test.describe.configure({ timeout: 180_000 })

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
const mail = (n: number, title: string, minutes: number, preview: string) => ({
  id: `m${n}`, rev: `m${n}.1`, title: `[JIRA] ${title}`, time: ago(minutes), read: false, preview, from: { name: 'Marek Novak (Jira)', address: 'jira@harbor.atlassian.net' },
})
const strip = (page: Page) => view(page).locator('#both')
const said = (page: Page) => view(page).locator('#said')
const half = (page: Page, name: string) => strip(page).getByText(name, { exact: true })
const mailView = (page: Page) => view(page, 'a view from Mail')
const issueRow = (page: Page) => row(page, 'Checkout retries answer twice').filter({ hasNotText: '[JIRA]' })

async function close(page: Page) {
  await over(page).getByRole('button', { name: /^Close/ }).first().click()
  await expect(over(page)).toHaveCount(0)
  // Two presses on the list within 300 ms are one double click.
  await page.waitForTimeout(400)
}

/** Inbox with the issues of Jira and the mails about them. */
async function begin(j: JiraDaemon, context: BrowserContext, page: Page) {
  const client = await j.daemon.trusted()
  const holds = harbor(Date.now(), { files: FILES })
  const long = Array.from({ length: 14 }, (_, n) => comment(Date.now(), MAREK, 500 - n * 20, `Look ${n}. ${'The log says the same once more. '.repeat(6)}`))
  holds.issues[0]!.comments.push(...long)
  // In no list: nothing in it is the person's.
  holds.issues.push(issue(Date.now(), 300, { summary: 'Boxes for the glass', project: { id: '10020', key: 'GLASS', name: 'Glass' }, assignee: LENA, reporter: LENA, creator: LENA, comments: [comment(Date.now(), LENA, 32, 'They are too small.')] }))
  j.jira(holds)
  await browse(context)
  const { project } = await freshProject(j.daemon, client, 'shop', 1)
  await j.link(project)
  const dir = join(j.daemon.home, 'plugins', 'test.mail')
  cpSync(join(PLUGIN, 'testkit', 'mail'), dir, { recursive: true })
  const mails = [
    mail(1, '(HARB-212) Checkout retries answer twice', 44, 'Marek wrote in it'),
    mail(2, '(HARB-212) Checkout, some hours ago', 399, 'He looked'),
    mail(3, '(GLASS-300) Boxes for the glass', 31, 'Too small'),
    mail(4, '(HARB-404) That is deleted', 5, 'Nobody has it'),
    mail(5, '(HARB-215) The lamp, refuse', 3, 'It waits'),
    mail(6, '(HARB-208) Prices, gone', 2, 'Prices'),
  ]
  writeFileSync(join(dir, 'backend', 'items.json'), JSON.stringify(mails))
  await linkAndApprove(j.daemon, dir, [project])
  await signInTrusted(context, page, j.daemon)
  await page.goto(`${j.daemon.url}/p/${project}`)
  await linkInbox(j, client, project, page)
  await connect(client)
  await expect(row(page, 'Prices of the spring list')).toBeVisible({ timeout: 30_000 })
  return { client, project }
}

test('a mail opens as its issue, with a switch to the mail and back', async ({ context, page }) => {
  const j = await jiraDaemon()
  try {
    await begin(j, context, page)
    // Its own row: no switch.
    await issueRow(page).locator('.open').click()
    await expect(view(page).locator('#title')).toHaveText('Checkout retries answer twice')
    await expect(strip(page)).toBeHidden()
    await close(page)

    // The mail: the same issue, with the switch, and what the mail is about.
    await row(page, 'Marek wrote in it').locator('.open').click()
    await expect(view(page).locator('#title')).toHaveText('Checkout retries answer twice')
    await expect(strip(page).getByRole('radio', { name: 'Issue HARB-212' })).toBeChecked()
    await expect(said(page)).toHaveText(/^Marek Novak commented, (Yesterday, )?\d/)
    await expect(half(page, 'Mail')).toHaveCSS('cursor', 'pointer')
    await expect(half(page, 'Issue HARB-212')).toHaveCSS('cursor', 'default')
    await expect(said(page)).toHaveCSS('cursor', 'auto')
    await expect(view(page).locator('.comment')).not.toHaveCount(0)
    // It stays in its place while a column scrolls.
    const top = (await strip(page).boundingBox())!.y
    await view(page).locator('#about').hover()
    await page.mouse.wheel(0, 400)
    await expect.poll(() => view(page).locator('#about').evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
    expect((await strip(page).boundingBox())!.y).toBe(top)
    await view(page).locator('#about').evaluate((el) => (el.scrollTop = 0))
    await shots(page, 'mail-wide')
    expect((await new AxeBuilder({ page }).include('iframe[title$="a view from Jira"]').analyze()).violations).toEqual([])

    // To the mail with the click, and back again.
    await half(page, 'Mail').click()
    await expect(mailView(page).locator('#asked')).not.toBeEmpty()
    expect(JSON.parse((await mailView(page).locator('#asked').textContent())!)).toEqual({ args: { id: 'm1', where: 'overlay', agent: 'claude', about: { source: 'bronos.jira', key: 'HARB-212', id: '10212' } }, handed: true })
    await expect(over(page)).toHaveCount(1)
    await mailView(page).locator('#issue').click()
    await expect(strip(page).getByRole('radio', { name: 'Issue HARB-212' })).toBeChecked()
    await expect(over(page)).toHaveCount(1)
    // By an arrow key.
    await strip(page).getByRole('radio', { name: 'Issue HARB-212' }).focus()
    await page.keyboard.press('ArrowRight')
    await expect(mailView(page).locator('#asked')).toContainText('"handed":true')
    // The agent has come along, there and back.
    await expect(mailView(page).locator('#asked')).toContainText('"agent":"claude"')
    await close(page)

    // One about an older comment: that one is in sight, and in one column the page is at its top.
    await row(page, 'He looked').locator('.open').click()
    await expect(said(page)).toHaveText(/^Marek Novak commented, /)
    await expect(view(page).locator('.comment', { hasText: 'Look 5.' })).toBeInViewport({ ratio: 0.9 })
    await expect(view(page).locator('.comment').last()).not.toBeInViewport()
    await shots(page, 'mail-older')
    await half(page, 'Mail').click()
    // Inbox is no longer beside it, so it is opened from the mail.
    await expect(mailView(page).locator('#asked')).not.toBeEmpty()
    await page.setViewportSize({ width: 620, height: 860 })
    await mailView(page).locator('#issue').click()
    await expect(view(page).locator('.comment', { hasText: 'Look 5.' })).toBeAttached()
    await expect(view(page).locator('#title')).toBeInViewport()
    expect(await view(page).locator('html').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    await shots(page, 'mail-narrow')
    await close(page)
    await page.setViewportSize({ width: 1360, height: 900 })

    // In no list, and one that is gone: the mail is a press away.
    await row(page, 'Too small').locator('.open').click()
    await expect(view(page).locator('#title')).toHaveText('Boxes for the glass')
    await expect(said(page)).toHaveText(/^Lena Fischer commented, /)
    await expect(over(page)).toContainText('GLASS-300 Boxes for the glass')
    await close(page)
    await row(page, 'Nobody has it').locator('.open').click()
    await expect(view(page).locator('#notice-title')).toHaveText('This issue is no longer in Jira')
    await expect(said(page)).toHaveText(/^Mail from /)
    // agentloft fades it in.
    await page.waitForTimeout(400)
    await shots(page, 'mail-gone')
    await half(page, 'Mail').click()
    await expect(mailView(page).locator('#asked')).toContainText('"key":"HARB-404"')
    await close(page)

    // A mail that cannot be opened: the switch is back, with the reason.
    await row(page, '[JIRA] (HARB-208)').locator('.open').click()
    await half(page, 'Mail').click()
    await expect(said(page)).toHaveText('The mail is no longer there.')
    await expect(strip(page).getByRole('radio', { name: 'Issue HARB-208' })).toBeChecked()
    await shots(page, 'mail-refused')
  } finally {
    await j.daemon.stop()
  }
})

test('Mark read and Mark unread are of the issue and its mail', async ({ context, page }) => {
  const j = await jiraDaemon()
  try {
    await begin(j, context, page)
    // Its source does not take the mark: said on the page, so the overlay stays.
    await row(page, 'It waits').locator('.open').click()
    await expect(view(page).locator('#description')).toHaveText('It has no description.')
    await page.getByRole('button', { name: 'Mark read', exact: true }).click()
    await expect(view(page).locator('#notice-title')).toHaveText('The mail is not marked read')
    await page.waitForTimeout(1_600)
    await expect(over(page)).toHaveCount(1)
    await over(page).getByRole('button', { name: 'Move to a tab' }).click()
    await expect(over(page)).toHaveCount(0)
    await expect(view(page).locator('#notice-title')).toHaveText('The mail is not marked read')
    await expect(view(page).locator('#notice-text')).toHaveText('Mail asks to wait. Try again in a few minutes.')
    // From a tab the mail comes in a tab.
    await half(page, 'Mail').click()
    await expect(mailView(page).locator('#asked')).toContainText('"where":"tab"')
    await expect(over(page)).toHaveCount(0)

    // Else it is of both.
    await row(page, 'Marek wrote in it').locator('.open').click()
    // The oldest is drawn last.
    await expect(view(page).locator('.comment').first()).toContainText('I will look at it')
    await page.getByRole('button', { name: 'Mark read', exact: true }).click()
    await expect(over(page)).toHaveCount(0)
    await expect(row(page, 'Marek wrote in it')).toHaveCount(0)
    await expect(issueRow(page)).toHaveCount(0)
    await show(page, 'Read')
    // As in `close`: all of this is quicker than a double click.
    await page.waitForTimeout(400)
    await row(page, 'Marek wrote in it').locator('.open').click()
    await page.getByRole('button', { name: 'Mark unread', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Mark read', exact: true })).toBeVisible()
    await close(page)
    await show(page, 'Unread')
    await expect(row(page, 'Marek wrote in it')).toBeVisible()
    await expect(issueRow(page)).toBeVisible()
  } finally {
    await j.daemon.stop()
  }
})

test('a tab that is there: Send goes to the agent it was opened with last, or to none', async ({ context, page }) => {
  const j = await jiraDaemon({ also: ['agentloft.claude', 'agentloft.codex'] })
  try {
    const { client, project } = await begin(j, context, page)
    await approveBundled(j.daemon, [project])
    await client.call('plugin.enable', { plugin: 'agentloft.codex' as PluginId, project, on: false })
    await client.call('plugin.settings.set', { plugin: INBOX, key: 'where', value: 'tab' })
    await row(page, 'Marek wrote in it').locator('.open').click()
    await expect(strip(page)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Send to a new Claude Code tab', exact: true })).toBeVisible()
    // Codex is not on here, so there is nobody to send to by default.
    await client.call('plugin.settings.set', { plugin: INBOX, key: 'agent', value: 'codex' })
    // Inbox hears of it, and two presses would be a double click.
    await page.waitForTimeout(700)
    await row(page, 'He looked').locator('.open').click()
    await expect(page.getByRole('button', { name: 'Send to a new Claude Code tab', exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Send to…' })).toBeVisible()
    await expect(page.getByRole('tab', { name: /HARB-212/ })).toHaveCount(1)
  } finally {
    await j.daemon.stop()
  }
})
