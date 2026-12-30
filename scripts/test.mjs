#!/usr/bin/env node
// The plugin's tests, with the tools of the agentloft checkout (testkit/agentloft.mjs finds it):
//
//   node scripts/test.mjs            node, deno, lint and types
//   node scripts/test.mjs node       one of them; also `deno`, `lint`, `types`
//   node scripts/test.mjs e2e …      the specs in e2e/, in browsers; what follows goes to Playwright
//   node scripts/test.mjs picture    no test: draws screenshot.png again

import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { AGENTLOFT, PLUGIN } from '../testkit/agentloft.mjs'

const [what = 'all', ...more] = process.argv.slice(2)
const deno = join(AGENTLOFT, 'target/runtime/deno')
const modules = join(AGENTLOFT, 'client/node_modules')

function needs(file, how) {
  if (existsSync(file)) return
  console.error(`${file} is missing: ${how}, in ${AGENTLOFT}.`)
  process.exit(1)
}

function run(command, ...args) {
  console.log(`> ${[command, ...args].join(' ')}`)
  const { status, error } = spawnSync(command, args, { cwd: PLUGIN, stdio: 'inherit' })
  if (error) console.error(error.message)
  if (status !== 0) process.exit(status ?? 1)
}

const suites = {
  node: () => run(process.execPath, '--test', 'test/'),
  deno: () => {
    needs(deno, 'run scripts/fetch-deno')
    const dir = mkdtempSync(join(tmpdir(), 'jira-deno-'))
    process.on('exit', () => rmSync(dir, { recursive: true, force: true }))
    const map = (name, imports) => {
      writeFileSync(join(dir, name), JSON.stringify({ imports: { 'agentloft:plugin': pathToFileURL(join(AGENTLOFT, 'sdk/src/plugin/index.ts')).href, ...imports } }))
      return `--import-map=${join(dir, name)}`
    }
    const at = (path) => pathToFileURL(join(PLUGIN, path)).href
    const closed = ['--no-config', '--no-remote', '--no-npm']
    run(deno, 'check', ...closed, map('real.json', {}), 'backend/main.ts')
    // Jira's stand-in in the place of backend/atlassian.js.
    run(deno, 'test', ...closed, map('stand-in.json', { [at('backend/atlassian.js')]: at('testkit/jira/atlassian.js') }), '--allow-read=.', 'deno-test/')
  },
  lint: () => {
    needs(deno, 'run scripts/fetch-deno')
    run(deno, 'lint', 'backend', 'deno-test')
    needs(join(modules, 'oxlint'), 'run pnpm install')
    run(process.execPath, join(modules, 'oxlint/bin/oxlint'), '--deny-warnings', 'e2e', 'testkit', 'scripts')
  },
  types: () => {
    needs(join(modules, 'typescript'), 'run pnpm install')
    run(process.execPath, join(modules, 'typescript/bin/tsc'), '--noEmit', '-p', 'e2e')
  },
  picture: () => {
    process.env.PICTURE = '1'
    suites.e2e('--project=chromium')
  },
  e2e: (...only) => {
    const cli = join(modules, '@playwright/test/cli.js')
    needs(cli, 'run pnpm install')
    const bin = process.env.AGENTLOFT_BIN_DIR ?? join(AGENTLOFT, 'target/debug')
    for (const name of ['agentloft-daemon', 'aloft', 'stand-in-agent']) {
      needs(join(bin, name), 'run pnpm -C client build, then cargo build -p agentloft-daemon -p aloft -p stand-in-agent')
    }
    run(process.execPath, cli, 'test', '-c', 'e2e', ...only, ...more)
  },
}

if (what === 'all') for (const name of ['node', 'deno', 'lint', 'types']) suites[name]()
else if (suites[what]) suites[what]()
else {
  console.error(`No suite “${what}”: node, deno, lint, types, e2e, picture.`)
  process.exit(1)
}
