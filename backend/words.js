// What is wrong with the sign-in or with Jira, in words for the person: what it is and what to do. The settings page shows them, the
// opened issue and Inbox too. They name no address, no account and nothing Jira wrote.

/** Atlassian's page for API tokens. */
export const TOKENS = 'https://id.atlassian.com/manage-profile/security/api-tokens'

/**
 * `state` is the feed's; `short` is its text (200 characters at most), for Inbox, which adds "Set it up in Settings › Plugins › Jira" to one that is
 * signed out. `text` is what the settings page says. `tokens`: Atlassian's page helps.
 * @type {Record<string, { state: 'signedOut' | 'error', tone: 'warn' | 'error', title: string, text: string, short: string, tokens?: true }>}
 */
const WORDS = {
  empty: {
    state: 'signedOut',
    tone: 'warn',
    title: 'Jira is not set up yet',
    text: 'Save the address of your Jira, your email and an API token in the settings above. The steps are below.',
    short: 'It needs your Jira’s address, your email and an API token.',
  },
  noSite: { state: 'signedOut', tone: 'warn', title: 'The Jira address is missing', text: 'Save it in the settings above. It looks like yourteam.atlassian.net.', short: 'Its address is missing.' },
  noEmail: { state: 'signedOut', tone: 'warn', title: 'The email is missing', text: 'Save the email of your Atlassian account in the settings above.', short: 'Your email is missing.' },
  noToken: { state: 'signedOut', tone: 'warn', title: 'The API token is missing', text: 'Make one on Atlassian’s page and save it in the settings above. The steps are below.', short: 'The API token is missing.', tokens: true },
  badSite: {
    state: 'signedOut',
    tone: 'error',
    title: 'That is not the address of a Jira in the cloud',
    text: 'It is one name and .atlassian.net, such as yourteam.atlassian.net, without https:// and without anything after it. If your team opens Jira at an address of its own, use the one that ends in .atlassian.net. A Jira on a company’s own server does not work with this plugin.',
    short: 'The address is not one of a Jira in the cloud, such as yourteam.atlassian.net.',
  },
  badEmail: { state: 'signedOut', tone: 'error', title: 'That is not an email address', text: 'Save the email you sign in to Atlassian with.', short: 'The email in its settings is not an email address.' },
  wrongSite: {
    state: 'signedOut',
    tone: 'error',
    title: 'There is no Jira at that address',
    text: 'Open Jira in your browser and compare: the address in the settings above is the part between https:// and the next slash. If it is right, the site may be switched off for now.',
    short: 'There is no Jira at the address in its settings.',
  },
  // Jira answers a wrong token, a wrong email and an expired token all alike.
  auth: {
    state: 'signedOut',
    tone: 'error',
    title: 'Jira does not accept the email and the API token',
    text: 'Either the token has expired or was revoked, or it was not copied whole, or the email is not the one of the account that made it. Look at the token on Atlassian’s page. If it has expired, make a new one and save it above: everything else stays.',
    short: 'The API token has expired, or the token or the email is wrong.',
    tokens: true,
  },
  scope: {
    state: 'signedOut',
    tone: 'error',
    title: 'The API token may not read enough',
    text: 'A token with scopes needs two for Jira: read:jira-work and read:jira-user. Scopes cannot be added later, so make a new token with both and save it above.',
    short: 'The API token lacks a scope: it needs read:jira-work and read:jira-user.',
    tokens: true,
  },
  refused: {
    state: 'error',
    tone: 'error',
    title: 'Jira refuses access',
    text: 'The token is known, but this account may not use Jira from here. Ask whoever runs your Jira: they may allow only some networks, or no API tokens.',
    short: 'Jira refuses access. Whoever runs it may allow only some networks, or no API tokens',
  },
  locked: {
    state: 'error',
    tone: 'error',
    title: 'agentloft’s secret store is locked',
    text: 'The API token is kept there, and cannot be read until it opens again. Settings › Plugins says why.',
    short: 'Jira’s API token cannot be read: agentloft’s secret store is locked',
  },
  network: { state: 'error', tone: 'warn', title: 'Jira cannot be reached', text: 'Check your connection. agentloft tries again by itself.', short: 'Jira cannot be reached' },
  wait: {
    state: 'error',
    tone: 'warn',
    title: 'Jira asks to wait',
    text: 'It has a problem, or was asked too often. agentloft goes on by itself.',
    short: 'Jira asks to wait',
  },
  odd: { state: 'error', tone: 'warn', title: 'agentloft cannot use Jira’s answer', text: 'It tries again by itself in some minutes.', short: 'Jira’s answer cannot be used' },
}
export const WHYS = Object.keys(WORDS)

/** The words for a reason, with `why`; null for none. */
export const say = (why) => (why ? { why, ...(WORDS[why] ?? WORDS.odd) } : null)

/** Why a request failed, as one of the reasons above; null for one that was given up. */
export function whyOf(e) {
  return { auth: 'auth', scope: 'scope', noSite: 'wrongSite', refused: 'refused', busy: 'wait', network: 'network', locked: 'locked', cancelled: null }[e?.kind] ?? (e?.kind === 'cancelled' ? null : 'odd')
}
