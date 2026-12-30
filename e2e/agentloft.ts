// What the specs take from the agentloft checkout (testkit/agentloft.mjs finds it). The paths in types are for `scripts/test types`
// and an editor, which read them at `../agentloft`; what runs is loaded from the checkout that was found.

import { load } from '../testkit/agentloft.mjs'

type Fixture = typeof import('../../agentloft/client/e2e/fixture.ts')
type Goals = typeof import('../../agentloft/client/e2e/goals/helpers.ts') &
  typeof import('../../agentloft/client/e2e/goals/agent-helpers.ts') &
  typeof import('../../agentloft/client/e2e/goals/files-helpers.ts') &
  typeof import('../../agentloft/client/e2e/goals/layout-helpers.ts') &
  typeof import('../../agentloft/client/e2e/goals/plugin-helpers.ts')

export type { Daemon } from '../../agentloft/client/e2e/fixture.ts'
export type { Client } from '../../agentloft/sdk/src/client.ts'
export type { PluginId, ProjectId } from '../../agentloft/sdk/src/protocol.gen.ts'
export type { BrowserContext, Frame, Page } from '@playwright/test'

const goals = (name: string) => load(`client/e2e/goals/${name}.ts`) as Promise<Goals>

/** Playwright's own `test`; `test` below is agentloft's, with terminals a spec can read. */
export const { test: plain }: typeof import('@playwright/test') = await load('client/node_modules/@playwright/test/index.mjs')
export const { default: AxeBuilder }: typeof import('@axe-core/playwright') = await load('client/node_modules/@axe-core/playwright/dist/index.mjs')
export const { startDaemon }: Fixture = await load('client/e2e/fixture.ts')
export const { expect, test } = await goals('helpers')
export const { approveBundled, selectText, standInLog, standInSessions } = await goals('agent-helpers')
export const { said } = await goals('files-helpers')
export const { inStrip, ctrlKeysEverywhere, freshProject, topTab } = await goals('layout-helpers')
export const { KNOBS, linkAndApprove, probe, signInTrusted, untilHosts } = await goals('plugin-helpers')
