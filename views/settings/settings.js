// The settings page's own part: whose Jira it is, what is wrong, and the steps to a token. It shows what the backend says (account.js) and
// asks for one thing at a time. No token ever comes here.

import { view } from '/sdk/1/view.js'
import { shown } from './shown.js'

const $ = (id) => document.getElementById(id)
let account
let testing = false
let drawn = false

function draw(now = account) {
  if (!now) return
  account = now
  const s = shown(account, { testing })
  $('who').textContent = s.who
  $('what').textContent = s.what
  $('problem').hidden = !s.problem
  if (s.problem) {
    $('problem').dataset.tone = s.problem.tone
    $('problem-title').textContent = s.problem.title
    $('problem-text').textContent = s.problem.text
    $('tokens').parentElement.hidden = !s.problem.tokens
  }
  // Not `disabled`: the keys stay on it while it asks.
  $('test').setAttribute('aria-disabled', String(!s.test))
  // Open for the one who has not set it up yet; after that as the person leaves it.
  if (!drawn) $('steps').open = account.state === 'off'
  drawn = true
  $('account').hidden = false
  $('off').hidden = true
}

/** Asks the backend; what became of it comes back as the account's state. */
async function ask(what) {
  try {
    draw((await view.request({ do: what }, { timeoutMs: 60_000 })).account)
  } catch {
    $('account').hidden = true
    $('off').textContent = view.backend === 'down' ? 'Turn Jira on in a project, above, to connect it.' : 'Jira’s plugin did not answer. Open this page again.'
    $('off').hidden = false
  }
}

$('test').addEventListener('click', async () => {
  if ($('test').getAttribute('aria-disabled') === 'true') return
  testing = true
  draw()
  await ask('test')
  testing = false
  draw()
})
$('tokens').addEventListener('click', () => void ask('tokens'))
for (const a of document.querySelectorAll('a[href]')) {
  a.addEventListener('click', (e) => {
    e.preventDefault()
    view.openUrl(a.href).catch(() => {})
  })
}

await view.ready
view.onMessage((m) => m?.account && draw(m.account))
view.onReconnect(() => void ask('look'))
await ask('look')
