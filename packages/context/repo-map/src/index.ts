/**
 * Workspace-layout snapshot context plugin.
 *
 * The plugin computes one deterministic, token-budgeted file listing per agent
 * at its first admitted request and folds it into that request as a
 * `snapshot`-form context message with source kind `repo-map`. Discovery runs
 * the packaged ripgrep binary through the subprocess seam — the same execution
 * world as the model-facing search tools — so sandboxed deployments confine it
 * like any tool spawn. The map is a session-start snapshot: it is never
 * refreshed, and discovery failures or empty workspaces inject nothing, so a
 * missing subprocess backend or a broken listing can never block a turn.
 *
 * @module @deepseek-ai/dsh-repo-map
 */

import type { Context } from '@deepseek-ai/cordis'
import { isDeepStrictEqual } from 'node:util'
import type { Agent, PreStepDecision } from '@deepseek-ai/dsh-agent'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { UserMessage } from '@deepseek-ai/dsh-session'
import type { TokenMeter } from '@deepseek-ai/dsh-token-meter'
import { Config, resolveConfig, type ResolvedConfig } from './config.ts'
import { discoverPaths } from './discovery.ts'
import { describeFailure } from './errors.ts'
import { rankPaths } from './ranking.ts'
import { renderMap } from './render.ts'

export { Config }
export { classifyRunFailure, discoverPaths, parseFileList, resolveRgPath, DISCOVERY_GRACE_MS } from './discovery.ts'
export type { DiscoveryOptions } from './discovery.ts'
export { compareBytewise, normalizeDisplayPath, rankPaths, scorePath } from './ranking.ts'
export { MAP_HEADER, renderMap } from './render.ts'
export type { RenderedMap, RenderMapOptions } from './render.ts'
export { describeFailure } from './errors.ts'
export type { RepoMapErrorCode } from './errors.ts'
export type { RepoMapSource } from './types.ts'

/** Cordis plugin name. */
export const name = 'repo-map'
/** Required services; `ctx.subprocess` stays optional and disables the map. */
export const inject = ['tokenMeter']

function samePayload(left: UserMessage, right: UserMessage): boolean {
  return isDeepStrictEqual(left.content, right.content)
    && isDeepStrictEqual(left.source, right.source)
}

/**
 * Load the workspace-map context plugin.
 * @param ctx - plugin context with the token-meter service and agent events.
 * @param config - validated user-facing configuration.
 */
export function apply(ctx: Context, config: Config): void {
  const resolved: ResolvedConfig = resolveConfig(config)
  if (!resolved.enabled) return
  const mapCache = new WeakMap<Agent, Promise<UserMessage | undefined>>()
  let warnedMissingSubprocess = false

  function isRepoMap(message: UserMessage): boolean {
    return message.source.kind === 'repo-map'
  }

  async function computeMap(agent: Agent, signal: AbortSignal): Promise<UserMessage | undefined> {
    const cached = mapCache.get(agent)
    if (cached !== undefined) return cached
    const subprocess = ctx.get('subprocess')
    if (subprocess === undefined) {
      if (!warnedMissingSubprocess) {
        ctx.logger.warn('repo-map: no ctx.subprocess backend loaded; workspace map disabled')
        warnedMissingSubprocess = true
      }
      const settled = Promise.resolve(undefined)
      mapCache.set(agent, settled)
      return settled
    }
    const cwd = agent.session.header.cwd ?? process.cwd()
    const meter: TokenMeter = ctx.tokenMeter
    const promise = discoverPaths(subprocess, {
      cwd,
      exclude: resolved.exclude,
      includeHidden: resolved.includeHidden,
      rawOutputMaxBytes: resolved.rawOutputMaxBytes,
      spawnTimeoutMs: resolved.spawnTimeoutMs,
      signal,
    }).then((paths) => {
      if (paths.length === 0) return undefined
      const ranked = rankPaths(paths)
      const price = (text: string): number => meter.estimateMessage(createUserMessage({
        content: [{ type: 'text', text }],
        source: { kind: 'plugin', plugin: name },
      }))
      const rendered = renderMap(ranked, { maxTokens: resolved.maxTokens, price })
      if (rendered === undefined) return undefined
      return createUserMessage({
        content: [{ type: 'text', text: rendered.text }],
        source: {
          kind: 'repo-map',
          form: 'snapshot',
          sections: [{ name: 'repo-map', text: rendered.text }],
        },
      })
    }).catch((error: unknown) => {
      if (signal.aborted) return undefined
      ctx.logger.warn(`repo-map: workspace map build failed: ${describeFailure(error)}`)
      return undefined
    })
    mapCache.set(agent, promise)
    return promise
  }

  function hasRepoMapOnSurface(agent: Agent, desired: UserMessage): boolean {
    return agent.session.surface.nodes.some((seq) => {
      const event = agent.session.events[seq]
      return event?.type === 'user/message' && samePayload(event.data, desired)
    })
  }

  function syncInbox(agent: Agent, claimed: readonly UserMessage[], desired: UserMessage | undefined): void {
    const pending = agent.inbox.nextStep.filter(isRepoMap)
    const alreadySupplied = desired !== undefined && (
      claimed.some(message => samePayload(message, desired))
      || hasRepoMapOnSurface(agent, desired)
    )
    const reusable = desired !== undefined && pending.some(message => samePayload(message, desired))
    for (const message of pending) agent.inbox.remove(message.id)
    if (desired === undefined || alreadySupplied || reusable) return
    agent.inbox.prepend('next-step', desired)
  }

  ctx.on('agent/pre-step', async (
    { agent, messages, step, signal },
    next,
  ): Promise<PreStepDecision> => {
    const decision = await next()
    const desired = await computeMap(agent, signal)
    signal.throwIfAborted()
    // The map is computed once per agent, so a later step must not fold a
    // second copy once the first one is durable on the conversation surface.
    const pending = desired !== undefined && hasRepoMapOnSurface(agent, desired) ? undefined : desired
    // An empty first entry owns a no-step turn; keep context pending instead
    // of turning it into a standalone request. Later entries may be tool continuations.
    if (decision.kind === 'reject' || (step === 1 && decision.messages.length === 0)) {
      syncInbox(agent, messages, pending)
      return decision
    }
    // A proceeding step settles the pending context: it either enters below as
    // `pending`, or its payload is already covered by the batch, so nothing stays pending.
    for (const message of agent.inbox.nextStep.filter(isRepoMap)) agent.inbox.remove(message.id)
    if (pending === undefined || decision.messages.some(message => samePayload(message, pending))) {
      return decision
    }
    // Fold the context right after the claimed batch, so the direct prompt
    // precedes it and the driver-appended runtime context follows it.
    const lastClaimedIndex = decision.messages.findLastIndex(message => messages.includes(message))
    const entered = decision.messages.toSpliced(lastClaimedIndex + 1, 0, pending)
    return { kind: 'enter', messages: entered }
  })
}
