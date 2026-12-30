// Draws screenshot.png again (1600 x 1000), after the look changed: `node scripts/test.mjs picture`. An issue over the real Inbox, with a note.

import { join } from 'node:path'
import { PLUGIN } from '../testkit/agentloft.mjs'
import { harbor } from '../testkit/jira/harbor.js'
import { FILES } from '../testkit/jira/png.js'
import { approveBundled, expect, freshProject, selectText, signInTrusted, test } from './agentloft.ts'
import { inbox, linkInbox, row } from './inbox.ts'
import { connect, jiraDaemon, view } from './jira.ts'

test.use({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1.25, locale: 'en-GB', colorScheme: 'light' })

test('screenshot.png', async ({ context, page }) => {
  const j = await jiraDaemon({ also: ['agentloft.claude', 'agentloft.codex'] })
  try {
    const client = await j.daemon.trusted()
    j.jira(harbor(Date.now(), { files: FILES }))
    const { project } = await freshProject(j.daemon, client, 'harbor', 1)
    await approveBundled(j.daemon, [project])
    await j.link(project)
    await signInTrusted(context, page, j.daemon)
    await page.goto(`${j.daemon.url}/p/${project}`)
    // No name of this computer or its person in the picture.
    await page.locator('.xterm').first().click()
    await page.keyboard.type("PS1='$ '; clear\n")
    await linkInbox(j, client, project, page)
    await connect(client)
    await row(page, 'Checkout retries').click({ timeout: 30_000 })
    const issue = view(page)
    await expect(issue.locator('.comment').getByRole('img', { name: 'receipts.png' })).toHaveJSProperty('naturalWidth', 420)
    await issue.locator('#about').evaluate((el) => el.scrollTo(0, 0))
    const frame = (await (await issue.locator('html').elementHandle())!.ownerFrame())!
    await selectText(page, frame, 'Wait 30 seconds before you type the code')
    await page.getByRole('group', { name: 'Selected text' }).getByRole('button', { name: /^Add note/ }).click()
    const note = page.getByRole('group', { name: 'New note' }).getByRole('textbox')
    await note.fill('That is our own timeout. Find where the second request starts and send one key with both.')
    await page.keyboard.press('Enter')
    await expect(issue.locator('.al-note-numbers button')).toHaveText(['1'])
    await issue.locator('#about').evaluate((el) => el.scrollTo(0, 0))
    await page.mouse.move(640, 2)
    await expect(inbox(page).locator('html')).toHaveAttribute('data-scheme', 'light')
    await page.screenshot({ path: join(PLUGIN, 'screenshot.png') })
  } finally {
    await j.daemon.stop()
  }
})
