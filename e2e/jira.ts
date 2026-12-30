// A daemon whose Jira plugin talks to the stand-in (testkit/jira) instead of Atlassian: the plugin is a linked copy with
// `backend/atlassian.js` replaced, and what Jira holds is a file beside it, which a spec writes.

import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { AGENTLOFT, PLUGIN } from '../testkit/agentloft.mjs'
import { expect, KNOBS, linkAndApprove, startDaemon, test, type BrowserContext, type Client, type Daemon, type Page, type PluginId, type ProjectId } from './agentloft.ts'

export const JIRA = 'bronos.jira' as PluginId
export const SITE = 'harbor.atlassian.net'
export const EMAIL = 'sam@harbor.example'
export const TOKENS = { classic: 'ATATT-CLASSIC', scoped: 'ATATT-SCOPED' }

export type JiraDaemon = {
  daemon: Daemon
  /** Links the plugin as a person does, approves what it asks and turns it on in the project. */
  link: (project: ProjectId) => Promise<unknown>
  /** What Jira holds from now on (testkit/jira/jira.js says what there is). */
  jira: (holds: object) => void
  /** Every file the daemon wrote, but for the plugins' own code: path and content. */
  written: () => [string, string][]
}

/** `also`: plugins that ship with agentloft, by their folders there. */
export async function jiraDaemon({ also = [] }: { also?: string[] } = {}): Promise<JiraDaemon> {
  const root = mkdtempSync('/tmp/al-jira-')
  for (const name of also) cpSync(join(AGENTLOFT, 'bundled', name), join(root, name), { recursive: true })
  let daemon: Daemon
  try {
    daemon = await startDaemon({ keepStderr: true, plugins: { ...KNOBS, bundledRoots: [root] } })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
  const plugin = join(daemon.home, 'plugins', JIRA)
  for (const part of ['plugin.json', 'backend', 'views']) cpSync(join(PLUGIN, part), join(plugin, part), { recursive: true })
  for (const f of ['atlassian.js', 'jira.js']) cpSync(join(PLUGIN, 'testkit', 'jira', f), join(plugin, 'backend', f))
  const jira = (holds: object) => writeFileSync(join(plugin, 'backend', 'jira.json'), JSON.stringify(holds))
  jira({})
  return {
    daemon,
    link: (project) => linkAndApprove(daemon, plugin, [project]),
    jira,
    written: () =>
      readdirSync(daemon.dataDir, { recursive: true, withFileTypes: true })
        .filter((e) => e.isFile())
        .map((e) => join(e.parentPath, e.name))
        .filter((f) => !f.startsWith(join(daemon.dataDir, 'versions')))
        .map((f) => [f, readFileSync(f, 'latin1')]),
  }
}

/** Saves the settings as the person does, the address through agentloft's question about it. */
export async function connect(client: Client, { token = TOKENS.classic, site = SITE, email = EMAIL }: { token?: string; site?: string; email?: string } = {}) {
  await client.call('plugin.settings.grant', { plugin: JIRA, key: 'site', value: site })
  await client.call('plugin.settings.set', { plugin: JIRA, key: 'email', value: email })
  await client.call('plugin.settings.set', { plugin: JIRA, key: 'token', value: token })
}

/** Jira's own pages, which the browser is sent to. Answers their addresses. */
export async function browse(context: BrowserContext) {
  const pages: string[] = []
  await context.route(/^https?:\/\/([^/]+\.)?atlassian\.(net|com)\//, async (route) => {
    pages.push(route.request().url())
    await route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Atlassian</title>' })
  })
  return pages
}

export const view = (page: Page, title = 'a view from Jira') => page.locator(`.vframe:not([hidden]) iframe[title$="${title}"]`).contentFrame()

/** Pictures in light and in dark, for a person to look at. */
export async function shots(page: Page, name: string) {
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await expect(view(page).locator('html')).toHaveAttribute('data-scheme', colorScheme)
    await page.screenshot({ path: test.info().outputPath(`${name}-${colorScheme}.png`) })
  }
  await page.emulateMedia({ colorScheme: null })
}
