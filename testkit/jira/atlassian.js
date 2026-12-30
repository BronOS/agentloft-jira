// In the place of backend/atlassian.js in a test: the same addresses, but Jira is the one of jira.js, with what jira.json beside it holds. The
// file is read for each request, so a spec changes what Jira says by writing it; a test in the same process says it in `globalThis.JIRA`.
// Nothing goes to any network.

import { Jira, responseOf } from './jira.js'

export const GATEWAY = 'https://api.atlassian.com'
export const MEDIA = 'https://api.media.atlassian.com'
export const siteOf = (host) => `https://${host}`

export async function send(url, init) {
  const holds = globalThis.JIRA ?? JSON.parse(await Deno.readTextFile(new URL('./jira.json', import.meta.url)))
  if (holds.offline) throw new TypeError('no network')
  if (holds.slow) await new Promise((go) => setTimeout(go, holds.slow))
  init.signal?.throwIfAborted()
  return responseOf(new Jira(holds).answer(url, init))
}
