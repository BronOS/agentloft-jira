// This source in the real Inbox (a copy of ../agentloft-inbox, testkit/inbox.mjs): its rows, opening one, Mark read and Mark unread from both
// sides, what the row says when something new comes, and a sign-in that fails.

import { harbor } from '../testkit/jira/harbor.js'
import { comment, LENA } from '../testkit/jira/issues.js'
import { FILES } from '../testkit/jira/png.js'
import { AxeBuilder, approveBundled, ctrlKeysEverywhere, expect, freshProject, signInTrusted, test, type Page } from './agentloft.ts'
import { act, inbox, leave, linkInbox, over, row, show } from './inbox.ts'
import { browse, connect, JIRA, jiraDaemon, view } from './jira.ts'

test.describe.configure({ timeout: 150_000 })

const RETRIES = 'Checkout retries answer twice'
async function shots(page: Page, name: string) {
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await expect(inbox(page).locator('html')).toHaveAttribute('data-scheme', colorScheme)
    await page.screenshot({ path: test.info().outputPath(`${name}-${colorScheme}.png`) })
  }
  await page.emulateMedia({ colorScheme: null })
}

test('in Inbox: not set up, the rows, an issue opened, read and unread, a new comment, and a token that expired', async ({ context, page }) => {
  const j = await jiraDaemon({ also: ['agentloft.claude', 'agentloft.codex'] })
  try {
    ctrlKeysEverywhere(j.daemon)
    const client = await j.daemon.trusted()
    const holds = { ...harbor(Date.now(), { files: FILES }), redirects: true }
    j.jira(holds)
    await browse(context)
    const { project } = await freshProject(j.daemon, client, 'shop', 1)
    await approveBundled(j.daemon, [project])
    await j.link(project)
    await page.setViewportSize({ width: 1280, height: 860 })
    await signInTrusted(context, page, j.daemon)
    await page.goto(`${j.daemon.url}/p/${project}`)
    await linkInbox(j, client, project, page)
    await expect(inbox(page).getByText(/Set it up in Settings › Plugins › Jira/)).toBeVisible()
    await shots(page, '1-not-set-up')

    await connect(client)
    // The key, the summary and what happened.
    await expect(row(page, RETRIES)).toContainText('HARB-212', { timeout: 30_000 })
    await expect(row(page, RETRIES)).toContainText('Marek Novak mentioned you: I can reproduce it with a 30 s timeout')
    await expect(row(page, 'Prices of the spring list')).toContainText('Lena Fischer changed the status to Done')
    await shots(page, '2-rows')
    expect((await new AxeBuilder({ page }).include('iframe[title$="a view from Inbox"]').analyze()).violations).toEqual([])

    await row(page, RETRIES).click()
    await expect(over(page)).toBeVisible()
    await expect(view(page).locator('#title')).toHaveText(RETRIES)
    await expect(view(page).locator('.comment').getByRole('img', { name: 'receipts.png' })).toHaveJSProperty('naturalWidth', 420)
    await view(page).locator('html').evaluate(() => scrollTo(0, 0))
    await shots(page, '3-open')
    // Opening it does not mark it read; the button does, and the row follows.
    await page.getByRole('button', { name: 'Mark read', exact: true }).click()
    await expect(over(page)).toHaveCount(0)
    await expect(row(page, RETRIES)).toHaveCount(0)
    await show(page, 'Read')
    await row(page, RETRIES).hover()
    await act(page, 'Mark unread', RETRIES).click()
    await leave(page)
    await expect(row(page, RETRIES)).toHaveCount(0)
    await show(page, 'Unread')
    await row(page, RETRIES).hover()
    // Sooner it is the second half of a double click to Inbox.
    await page.waitForTimeout(700)
    await act(page, 'Mark read', RETRIES).click()
    await leave(page)
    await expect(row(page, RETRIES)).toHaveCount(0)

    // Somebody writes: unread again.
    const made = comment(Date.now(), LENA, 0, 'The fix is on the test shop.')
    holds.issues[0]!.comments.push(made)
    holds.issues[0]!.fields.updated = made.created
    j.jira(holds)
    await client.call('plugin.settings.set', { plugin: JIRA, key: 'minutes', value: 5 })
    await expect(row(page, RETRIES)).toContainText('Lena Fischer commented: The fix is on the test shop.', { timeout: 20_000 })

    // The token expires: Inbox says where to go, and the rows stay.
    j.jira({ ...holds, classic: 'NEWER' })
    await client.call('plugin.settings.set', { plugin: JIRA, key: 'minutes', value: 4 })
    await expect(inbox(page).getByText(/The API token has expired, or the token or the email is wrong\. Set it up in Settings › Plugins › Jira/)).toBeVisible({ timeout: 20_000 })
    await expect(row(page, RETRIES)).toBeVisible()
    await shots(page, '4-expired')
    await client.call('plugin.settings.set', { plugin: JIRA, key: 'token', value: 'NEWER' })
    await expect(inbox(page).getByText(/The API token has expired/)).toHaveCount(0, { timeout: 20_000 })

    // Offline: the rows stay, and it goes on by itself.
    j.jira({ ...holds, classic: 'NEWER', offline: true })
    await client.call('plugin.settings.set', { plugin: JIRA, key: 'minutes', value: 3 })
    await expect(inbox(page).getByText(/Jira cannot be reached/)).toBeVisible({ timeout: 20_000 })
    await expect(row(page, RETRIES)).toBeVisible()
    await shots(page, '5-offline')
  } finally {
    await j.daemon.stop()
  }
})
