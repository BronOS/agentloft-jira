// The real Inbox in a test daemon: a copy of ../agentloft-inbox (testkit/inbox.mjs), and its panel as the specs find it.

import { cpSync } from 'node:fs'
import { join } from 'node:path'
import { INBOX_REPO } from '../testkit/inbox.mjs'
import { inStrip, type Client, type Page, type PluginId, type ProjectId } from './agentloft.ts'
import { view, type JiraDaemon } from './jira.ts'

export const INBOX = 'bronos.inbox' as PluginId
export const inbox = (page: Page) => view(page, 'a view from Inbox')
export const row = (page: Page, title: string) => inbox(page).getByRole('listitem').filter({ hasText: title })
export const act = (page: Page, name: string, title: string) => inbox(page).getByRole('button', { name: `${name}: ${title}`, exact: true })
/** The switch beside Search: the label is what is pressed. */
export const show = (page: Page, name: string) => inbox(page).locator('.al-seg').getByText(name, { exact: true }).click()
export const over = (page: Page) => page.locator('dialog.ovl[open]')

/** Inbox moves no row while the mouse is over the list. */
export async function leave(page: Page) {
  await inbox(page).getByRole('searchbox').hover()
  await page.mouse.click(300, 500)
}

export async function linkInbox(j: JiraDaemon, client: Client, project: ProjectId, page: Page) {
  const dir = join(j.daemon.home, 'plugins', INBOX)
  for (const part of ['plugin.json', 'backend', 'views']) cpSync(join(INBOX_REPO, part), join(dir, part), { recursive: true })
  const { stage } = await client.call('plugin.link', { path: dir })
  await client.call('plugin.approve', { stage, enableIn: project })
  await inStrip(page, 'right', /Inbox/).click()
}
