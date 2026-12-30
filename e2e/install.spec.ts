// The way a person gets the plugin: from a tag of a git repository, with nothing put in Jira's place. What is installed is this
// repository's last commit, not the files as they are now. Nobody signs in, so nothing asks Atlassian anything.

import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { PLUGIN } from '../testkit/agentloft.mjs'
import { expect, freshProject, KNOBS, signInTrusted, startDaemon, test, untilHosts, type Daemon } from './agentloft.ts'
import { JIRA } from './jira.ts'

let daemon: Daemon
test.beforeAll(async () => {
  daemon = await startDaemon({ plugins: KNOBS })
})
test.afterAll(async () => {
  await daemon?.stop()
})

test('from a git tag: it installs, runs, and shows its settings page', async ({ context, page }) => {
  const repo = join(daemon.home, 'repo.git')
  execFileSync('git', ['clone', '-q', '--bare', PLUGIN, repo])
  // The last commit, also when that version is out.
  execFileSync('git', ['-C', repo, 'tag', '-f', 'v1.0.0'])
  const client = await daemon.trusted()
  const { project } = await freshProject(daemon, client, 'shop', 1)
  const { stage, plugin } = await client.call('plugin.stage', { source: { kind: 'git', url: `file://${repo}`, tag: 'v1.0.0' } })
  expect([plugin.id, plugin.name]).toEqual([JIRA, 'Jira'])
  await client.call('plugin.approve', { stage, enableIn: project })
  await untilHosts(client, JIRA, (hosts) => hosts.some((h) => h.state === 'ready'), 'its backend is up')
  await signInTrusted(context, page, daemon)
  await page.goto(`${daemon.url}/settings/plugin/${JIRA}`)
  await expect(page.locator('iframe[title$="a view from Jira"]').contentFrame().locator('#who')).toHaveText('Not signed in')
})
