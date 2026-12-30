// The made-up shop's Jira, for the specs, the screenshot and trying things out: one issue with everything in it, and some beside it.

import { change, comment, doc, file, issue, LENA, link, MAREK, mention, node, p, picture, SAM, text } from './issues.js'

const cell = (type, words) => node(type, [p(words)])
const row = (type, ...words) => node('tableRow', words.map((w) => cell(type, w)))
const item = (...content) => node('listItem', content)

/** The date so many days from now, as Jira writes a due date. */
export const day = (now, days) => new Date(now + days * 86_400_000).toISOString().slice(0, 10)

/** @param {number} now @param {{ files?: Record<string, string> }} [o] pictures in base64, by attachment (501, 502) */
export function harbor(now, { files = {} } = {}) {
  const c = (...a) => comment(now, ...a)
  const h = (...a) => change(now, ...a)
  return {
    files,
    issues: [
      issue(now, 212, {
        summary: 'Checkout retries answer twice', status: 'In progress', priority: 'High', type: 'Bug', created: 4_300, duedate: day(now, 10), labels: ['payments', 'customers'],
        description: doc(
          p('When a payment is slow, the shop asks again and the customer gets ', text('two receipts', 'strong'), '. It happens with cards that need a code.'),
          node('heading', [text('To see it')], { level: 2 }),
          node('orderedList', [item(p('Put a blanket in the basket.')), item(p('Pay with the test card ', text('4000 0027 6000 3184', 'code'), '.')), item(p('Wait 30 seconds before you type the code.'))]),
          node('panel', [p('Do not turn the retry off in the live shop: orders get lost without it.')], { panelType: 'warning' }),
          node('table', [row('tableHeader', 'Card', 'Answers', 'Receipts'), row('tableCell', 'Visa with a code', '2', '2'), row('tableCell', 'Visa', '1', '1')]),
          p('The rules are in ', link('the payment notes', 'https://docs.harbor.example/payments'), '.'),
          node('expand', [node('codeBlock', [text('10:02:11 POST /pay 504\n10:02:41 POST /pay 200\n10:02:42 POST /pay 200')], { language: 'text' })], { title: 'The log' }),
        ),
        comments: [
          c(SAM, 2_900, 'I will look at it after the release.'),
          c(LENA, 2_600, doc(p('Two customers wrote about it today. ', node('status', undefined, { text: 'WAITING FOR A FIX', color: 'yellow' })))),
          c(MAREK, 45, doc(p(mention(SAM), ' I can reproduce it with a 30 s timeout, logs attached.'), picture('receipts.png'), node('taskList', [node('taskItem', [text('Find the second request')], { state: 'DONE' }), node('taskItem', [text('Send one key with both')], { state: 'TODO' })]))),
        ],
        changes: [h(LENA, 2_500, { priority: ['Medium', 'High'] }), h(LENA, 75, { status: ['To do', 'In progress'] })],
        attachment: [file(now, 501, 'receipts.png', { size: 48_200, ago: 46 }), file(now, 502, 'basket.png', { size: 21_800 }), file(now, 503, 'pay.log', { size: 2_300, mimeType: 'text/plain' })],
      }),
      issue(now, 208, { summary: 'Prices of the spring list', status: 'Done', type: 'Story', assignee: MAREK, reporter: SAM, changes: [h(LENA, 130, { status: ['In review', 'Done'] })] }),
      issue(now, 215, { summary: 'The lamp’s page is slow on a phone', status: 'To do', priority: 'Low', created: 200 }),
      issue(now, 190, { summary: 'Move the photos to the new storage', status: 'In review', watched: true, assignee: MAREK, comments: [c(MAREK, 2_900, 'Half of them are there.')] }),
      issue(now, 219, { summary: 'What goes into the newsletter', status: 'To do', type: 'Task', assignee: LENA, comments: [c(LENA, 300, doc(p(mention(SAM), ' may we show the lamp before it ships?')))] }),
    ],
  }
}
