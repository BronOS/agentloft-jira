// What the settings page shows for what the backend says (account.js, words.js). Without the page itself, so that a test goes through every
// state (test/states.test.mjs).

/** When Jira is asked again by itself, in the person's own time: `22:40`, or `Tue 09:15` on another day; '' once it is past. */
function nextLook(until, now) {
  const at = new Date(until ?? NaN)
  if (!(at > now)) return ''
  const day = at.toDateString() === now.toDateString() ? {} : { weekday: 'short' }
  return ` The next try is at ${at.toLocaleString([], { ...day, hour: '2-digit', minute: '2-digit' })}.`
}

export function shown({ state, name, problem }, { testing = false, now = new Date() } = {}) {
  const signedIn = state === 'signedIn'
  return {
    who: testing ? 'Asking Jira…' : signedIn ? `Signed in as ${name}` : state === 'off' ? 'Not signed in' : problem ? 'Signed out' : 'Not asked yet',
    what: signedIn && !problem ? 'Jira accepts your token.' : state === 'off' ? 'Test asks Jira once the address, the email and the token are saved.' : problem ? 'Test asks Jira again.' : 'Test asks Jira whose token it is.',
    problem: problem && !testing ? { tone: problem.tone, title: problem.title, text: problem.text + nextLook(problem.until, now), tokens: Boolean(problem.tokens) } : null,
    test: state !== 'off' && !testing,
  }
}
