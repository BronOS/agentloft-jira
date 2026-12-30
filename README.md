# Jira for agentloft

A plugin for [agentloft](https://github.com/BronOS/agentloft): it gives Inbox the issues of your Jira that have news for you, and shows an
issue when you open it there: its description and its files, and beside them its comments, with what is new since you last read it in a box.

An issue has news when somebody else commented on it, changed its status, its assignee or its priority, gave it to you or mentioned you. It
looks at the issues that are assigned to you, that you reported and that you watch, and for mentions also at what changed in the projects of
those. The first time, only what happened in the last 24 hours is unread.

A mail that Jira sent you about an issue opens in Inbox as the issue, with a switch to the mail above it. It says what the mail is about when the
issue itself tells. That works for mails from `jira@` your Jira's address, not from an address your company set up for them. It takes
Inbox 1.2 and Gmail 1.1. From 1.0 to 1.1 agentloft asks once for your approval, because Jira may now ask the plugin that has the mail.

It only reads: nothing changes in Jira, ever. Jira has no mark for what you have read, so the plugin keeps that on your computer. Issues are
fetched by the plugin and go nowhere else, unless you send one to an agent yourself, or let Secretary read them (a setting). Your token goes
to your own Jira and to api.atlassian.com, and to no other place an answer may point to.

It needs agentloft 0.6.0 or newer, Inbox to list the issues, and a Jira in the cloud, at an address that ends in `.atlassian.net`. A Jira on a
company's own server does not work. It is installed as any plugin: Settings › Plugins, from a git tag, or from a folder for working on it.

## Setting it up

It takes about three minutes. Settings › Plugins › Jira has the same steps:

1. Save your Jira's address, such as `yourteam.atlassian.net`, with Save…, then Allow and save. Save the email of your Atlassian account.
2. Open [API tokens](https://id.atlassian.com/manage-profile/security/api-tokens) at Atlassian and choose "Create API token with scopes". Give it a
   name and the day it expires, a year from now at most.
3. Choose Jira as the app, then the scopes `read:jira-work` and `read:jira-user`, and nothing else. Press Create.
4. Copy the token, paste it into API token in Settings › Plugins › Jira, and press Save. Atlassian shows it only once.
5. Press Test there. It says whose Jira it is.

A token without scopes works too, but it can do whatever you can do in Jira. When a token expires, Inbox says so: make another one and save it
in the same place. What you have read stays.

To take the access back, revoke the token on the same page of Atlassian's.

## Tests

They need a checkout of agentloft with its tools (`pnpm install`, `scripts/fetch-deno`). It is looked for at `../agentloft`; `AGENTLOFT` names
another folder. The specs in browsers also need a checkout of agentloft-inbox, at `../agentloft-inbox` or where `AGENTLOFT_INBOX` says.

```sh
node scripts/test.mjs                 # node, deno, lint and types
node scripts/test.mjs e2e             # in Chromium and WebKit, against a test daemon of that checkout
```

For the last one build the daemon there first: `pnpm -C client build`, then
`cargo build -p agentloft-daemon -p aloft -p stand-in-agent`. No test reaches Atlassian or uses a real account.

## Licence

MIT, see [LICENSE](LICENSE).
