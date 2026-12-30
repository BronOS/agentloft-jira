# Jira, a plugin for agentloft

A source for Inbox (`bronos.jira`): it reads the person's issues in Jira Cloud with an API token, gives those with news as a feed, and draws
one issue, with agentloft's notes on it. It does not sort, hide or rank, and writes nothing to Jira. It is installed like anyone's plugin and
has only what the public API gives.

In the agentloft checkout (`../agentloft`): `docs/plugins/guide.md` is the plugin API, `docs/plugins/inbox-feed.md` the contract of a source,
`docs/design/022-inbox/design.md` the design of the family. The sibling `../agentloft-gmail` has the same shape; each stands alone.

## Layout

- `plugin.json`: the manifest. `backend/main.ts` puts the parts together.
- `backend/atlassian.js`: Atlassian's addresses and the one `fetch`; tests put another file in its place. `http.js` is the only way to Jira,
  `account.js` whose token it is and which way it is taken (without scopes at the site, with scopes at the gateway).
- `source.js` looks and answers, `limit.js` says how fast, `model.js` makes an issue an item, `marks.js` keeps what was read, `feed.js` numbers
  the list and tells what changed (it knows nothing of Jira), `keep.js` keeps the list. `words.js` has every trouble in words.
- `issues.js` has what is open, `document.js` what its page and an agent get, `pictures.js` its pictures. `adf.js` makes Jira's document format a
  tree of allowed elements and that tree a text; `views/issue/draw.js` builds the elements one by one.
- `mails.js` has what is known of a mail a view was opened for, and which event of the issue it is about; `names.js` what the views of the issues are
  called, since a mail names an issue by its key alone.
- `views/settings/` is the Account card in Settings, `views/issue/` one issue: `issue.js` draws it, `words.js` says what stands where (no page in
  it, so node tests it), `place.js` keeps the place in its two columns or its one, and puts the notes' numbers beside the comments.
- `testkit/agentloft.mjs` and `inbox.mjs`: the places that find the other checkouts. `testkit/jira/`: Jira for the tests: `jira.js` answers as
  Atlassian's reference says, `atlassian.js` takes the place of `backend/atlassian.js`, `issues.js` and `harbor.js` are made-up issues.
  `testkit/mail/` is a made-up source of mails, for the switch between a mail and its issue.
- `e2e/agentloft.ts`: what the specs take from the checkout. `e2e/jira.ts` links a copy of the plugin, with the stand-in in it, in a test
  daemon, `e2e/inbox.ts` a copy of Inbox beside it.

## What an item is

- Its id is Jira's number of the issue, not the key, which changes when an issue moves. `from.name` is the key: Inbox shows it first.
- `rev` is the newest comment (`c…`), change (`h…`) or making (`m…`) by somebody else, so the person's own act changes nothing in the list.
- The labels are what a program that sorts knows of it: "Assigned to you" when it is, then the status, the priority and the type. The whole
  text has the newest news too when that is no comment (`partsOf`), since such a program gets the text in the place of the preview.
- Read is: the newest news is not newer than the person's mark, their own last comment or change in Jira, or 24 hours before the first look.
- Own issues are one search (assignee, reporter, watcher; the 300 that changed last). Jira cannot search for mentions: the issues that changed
  in the same projects are read, 7 days back and 100 at most. A setting switches it off. A mention that is older stays while the issue can be
  read, which is asked once an hour; the newest 100 of those.
  One over that is let go for good, also when another of them turns out to be gone.
- A mark also keeps when it was made (`when`), for "New since …" on the page. That is said only when it is known and nothing new is older;
  else the page says "New".
- Mark read on an issue's page needs the page to have drawn the newest news (`drawn`): before that it marks nothing and says so. Inbox's own
  mark is about the newest news.

## A mail about an issue

- `openFor` is the contract's "Mails about an item": Inbox hands on the click on a mail from `jira@<site>` whose title names an issue. The view is there
  at once, before Jira is asked; an issue that is not in the list is asked for by its key once (`number` in `http.js`), and by its number from then on.
- The strip over the page is there only in a view that was opened for a mail. It says what the mail is about only when one event alone is near the
  mail's time (`aboutMail`), else when the mail came. Of a mail its source, id and time are kept, with the agent the view was opened with, so
  that the strip is there after a stop. It goes when the view closes, and all of it at a sign-out or another account.
- A mark or a switch is of the mail the view had at the press (`marking`, `toMail`). Whether the mail is read is not known after a stop: then the button is
  Mark read. An overlay waits 1.5 s at most for the mail's source before Mark read closes it, so that a refusal can be read.
- An issue that moved and is opened by its old and its new key before its number is known has two views, each with its own notes.
- The manifest `collects` `inbox-feed`: agentloft lets a plugin name the provider (`to`) only then; with `uses` only the project's pick answers.

## Commands

- `node scripts/test.mjs` runs `node`, `deno`, `lint` and `types`; name one to run it alone. Deno is the checkout's pinned one, never one from PATH.
- `node scripts/test.mjs e2e [--project=chromium] [e2e/issue.spec.ts] …`: the specs, against the daemon built in the checkout (`README.md` says
  how). From an agentloft tab: `env -u AGENTLOFT_TOKEN`. On a Mac no `--trace on` with WebKit: its pictures crash the login session.
- `e2e/install.spec.ts` installs the last commit, so commit before it says anything of a change.
- `types` reads agentloft's types at `../agentloft`, whatever `AGENTLOFT` says.
- Pictures, after the look changed: `../agentloft/scripts/render-plugin-cards scripts/card.svg card.png` and `node scripts/test.mjs picture`.

## Rules

- `http.js` calls only the addresses it lists, all by GET; no other file has a `fetch` (`test/http.test.mjs`).
- The token goes only to the person's site and to `api.atlassian.com`: no redirect is followed with it (`test/http.test.mjs`, `test/issues.test.mjs`).
- What Jira sends is written by strangers: it reaches a page only as a tree with listed elements, attributes and values, and never as HTML
  (`test/adf.test.mjs`, `test/draw.test.mjs`, `e2e/issue.spec.ts`).
- No token, address or word of an issue is in a log or an error; the storage has the list, the marks, the keys of issues that were opened and no whole issue (`e2e/jira.spec.ts`).
- A limit of Jira's stops every request until it is over, and then it goes on by itself (`test/limit.test.mjs`, `test/source.test.mjs`).
- An open issue is its account and its number together (`keyOf` in `issues.js`), the view's `key`. One that a mail named first is called by its key in the place of the number, then and later, so that it has one view and one
  set of notes (`names.js`); it is read by its number all the same (`test/mails.test.mjs`). Which one a page shows is asked
  of the host by its placement, never of the page, so another Jira's issue of the same number never gets there or to an agent
  (`test/issues.test.mjs`, `deno-test/main_test.ts`).
- What was asked for earlier never replaces what was read later: one read of an issue at a time, and a change of the settings ends the look there
  is. A look reads issues for two minutes at most, and the next one begins with those that are left (`test/source.test.mjs`).
- A picture stands in a text only when one file alone can be meant, since Jira names it there by its file name. Else its name stands there and
  the files are shown below (`test/document.test.mjs`).
- A link whose words name another host says where it goes. `www.` alone is no other host.
- With another site or email nothing of the last one is shown, kept or answered (`test/account.test.mjs`, `test/issues.test.mjs`).
- No test reaches Atlassian or uses a real account, and every issue in them is made up. No private data in this repository.
- No link out of this folder may be in it (`node_modules` included): agentloft then refuses to link it.
