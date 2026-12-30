// The settings and the settings page, against the stand-in for Jira (testkit/jira): the token typed as a person types it, what can go wrong
// with it in plain words, and that no token, address or text of an issue is left where it may be read.

import { randomUUID } from 'node:crypto'
import { harbor } from '../testkit/jira/harbor.js'
import { AxeBuilder, expect, freshProject, signInTrusted, test, untilHosts, type BrowserContext, type Page } from './agentloft.ts'
import { browse, connect, EMAIL, JIRA, jiraDaemon, shots, SITE, TOKENS, view, type JiraDaemon } from './jira.ts'

let j: JiraDaemon
test.beforeEach(async () => {
  j = await jiraDaemon()
})
test.afterEach(async () => {
  await j?.daemon.stop()
})

const who = (page: Page) => view(page).locator('#who')
const problem = (page: Page) => view(page).locator('#problem')
const press = (page: Page) => view(page).getByRole('button', { name: 'Test', exact: true }).click()

async function start(context: BrowserContext, page: Page) {
  const other = await browse(context)
  const client = await j.daemon.trusted()
  const { project } = await freshProject(j.daemon, client, 'shop', 1)
  await j.link(project)
  await page.setViewportSize({ width: 1100, height: 1500 })
  await signInTrusted(context, page, j.daemon)
  await page.goto(`${j.daemon.url}/settings/plugin/${JIRA}`)
  await expect(who(page)).toHaveText('Not signed in')
  return { client, project, other }
}

async function saveToken(page: Page, token: string) {
  const field = page.getByLabel('API token', { exact: true })
  await field.fill(token)
  await page.locator('.al-set-row', { has: field }).getByRole('button', { name: 'Save', exact: true }).click()
  await expect(field).toHaveAttribute('placeholder', 'Saved')
}

test('set up as a person does it: the address asked about, the email, the token; then whose Jira it is', async ({ context, page }) => {
  test.setTimeout(90_000)
  const lines: string[] = []
  page.on('console', (m) => lines.push(m.text()))
  // One that is in no source either: Deno keeps the compiled stand-in, with the texts in it, in its cache.
  const token = `ATATT-${randomUUID()}`
  j.jira({ ...harbor(Date.now()), classic: null, scoped: { token, scopes: ['read:jira-work', 'read:jira-user'] } })
  const { client, project, other } = await start(context, page)
  await expect(view(page).getByText('Make a token at Atlassian.')).toBeVisible()
  await expect(problem(page)).toContainText('Jira is not set up yet')
  await shots(page, 'not-set-up')
  const { violations } = await new AxeBuilder({ page }).include('.sv').analyze()
  expect(violations).toEqual([])
  const opened = context.waitForEvent('page')
  await view(page).getByRole('link', { name: 'API tokens' }).click()
  await (await opened).close()
  expect(other).toEqual(['https://id.atlassian.com/manage-profile/security/api-tokens'])

  await page.getByLabel('Jira address').fill(SITE)
  await page.getByRole('button', { name: 'Save…' }).click()
  const ask = page.getByRole('dialog', { name: /Let Jira use/ })
  await expect(ask).toContainText(SITE)
  await page.screenshot({ path: test.info().outputPath('address-asked.png') })
  await ask.getByRole('button', { name: 'Allow and save' }).click()
  await expect(ask).toBeHidden()
  const email = page.getByRole('textbox', { name: 'Email' })
  await email.fill(EMAIL)
  await email.press('Enter')
  await saveToken(page, token)
  await expect(problem(page)).toBeHidden()
  await press(page)
  await expect(who(page)).toHaveText('Signed in as Sam Wells')
  await expect(view(page).getByText('nothing changes in Jira')).toBeVisible()
  await page.reload()
  await expect(who(page)).toHaveText('Signed in as Sam Wells')
  await expect(view(page).getByText('Make a token at Atlassian.')).toBeHidden()
  await shots(page, 'signed-in')

  // After a stop of the backend it knows the person again by itself.
  await client.call('plugin.enable', { plugin: JIRA, project, on: false })
  await untilHosts(client, JIRA, (h) => h.every((x) => x.pid === undefined), 'the backend stops')
  await client.call('plugin.enable', { plugin: JIRA, project, on: true })
  await page.reload()
  await expect(who(page)).toHaveText('Signed in as Sam Wells')

  // The token is in no file, log or line of the page; nothing an issue says is in a log.
  const files = j.written()
  expect(files.filter(([, text]) => text.includes(token) || text.includes(btoa(`${EMAIL}:${token}`))).map(([f]) => f)).toEqual([])
  const logs = [...files.filter(([f]) => f.includes('/logs/') || f.endsWith('.log')).map(([, text]) => text), j.daemon.stderr(), ...lines, await page.content()].join('\n')
  for (const secret of [token, 'Checkout retries', 'HARB-212', 'Marek Novak']) expect(logs).not.toContain(secret)
})

test('a wrong token, a wrong site, an expired token, a missing scope: each says what to do, and a new token puts it right', async ({ context, page }) => {
  test.setTimeout(120_000)
  const holds = harbor(Date.now())
  j.jira(holds)
  const { client } = await start(context, page)
  await connect(client, { token: 'WRONG' })
  await press(page)
  await expect(problem(page)).toContainText('Jira does not accept')
  await expect(who(page)).toHaveText('Signed out')
  await shots(page, 'wrong-token')
  await saveToken(page, TOKENS.classic)
  await press(page)
  await expect(who(page)).toHaveText('Signed in as Sam Wells')

  // It expires: Jira refuses what it took a moment ago.
  j.jira({ ...holds, classic: 'NEWER' })
  await press(page)
  await expect(problem(page)).toContainText('expired')
  j.jira({ ...holds, classic: 'NEWER' })
  await saveToken(page, 'NEWER')
  await press(page)
  await expect(problem(page)).toBeHidden()

  j.jira({ ...holds, scoped: { token: TOKENS.scoped, scopes: ['read:jira-user'] } })
  await saveToken(page, TOKENS.scoped)
  await press(page)
  await expect(problem(page)).toContainText('read:jira-work')
  await shots(page, 'missing-scope')

  await client.call('plugin.settings.grant', { plugin: JIRA, key: 'site', value: 'no-such-team.atlassian.net' })
  await press(page)
  await expect(problem(page)).toContainText('There is no Jira at that address')
  await shots(page, 'wrong-site')
})
