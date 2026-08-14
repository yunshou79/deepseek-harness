/**
 * Loader fixture that creates the root agent for the repo-map snapshot.
 * @module repo-map-agent
 */

import type { Context } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session'

/** Fixture plugin name. */
export const name = 'repo-map-agent'
/** Services that must exist before the fixture creates its agent. */
export const inject = ['agents', 'agentLoop']

/**
 * Create the snapshot agent in the driver's working directory and bind its
 * handle to this fixture's lifetime.
 * @param ctx - settled agent and loop services from the Loader tree.
 * @returns after the root agent is published.
 */
export async function apply(ctx: Context): Promise<void> {
  const handle = await ctx.agents.create({
    sessionId: SessionId('repo-map-snapshot'),
    meta: { cwd: process.cwd() },
    agentOptions: { provider: 'deepseek-official', model: 'deepseek-v4-flash' },
  })
  ctx.effect(() => () => handle.dispose(), 'repo-map-agent.handle')
}
