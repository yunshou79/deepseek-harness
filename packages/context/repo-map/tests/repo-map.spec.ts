import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Fiber } from '@deepseek-ai/cordis'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { agentEvents } from '@deepseek-ai/dsh-agent'
import type { Agent, PreStepDecision } from '@deepseek-ai/dsh-agent'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import TokenMeter from '@deepseek-ai/dsh-token-meter'
import * as repoMap from '@deepseek-ai/dsh-repo-map'
import { MAP_HEADER } from '../src/render.ts'
import { MockAdapter, textResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import { FakeSubprocess } from './harness.ts'

const FILES = 'README.md\0src/index.ts\0'
/** The expected ranked, budgeted map text for the default fixture listing. */
const MAP_TEXT = `${MAP_HEADER}\nREADME.md\nsrc/index.ts`

interface Harness {
  ctx: Context
  fiber: Fiber
  subprocess: FakeSubprocess | undefined
  warnings: string[]
}

async function mount(options: { config?: repoMap.Config; subprocess?: boolean } = {}): Promise<Harness> {
  const ctx = new Context()
  const warnings: string[] = []
  ctx.logger.warn = ((message: unknown) => { warnings.push(String(message)) }) as typeof ctx.logger.warn
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(TokenMeter)
  let subprocess: FakeSubprocess | undefined
  if (options.subprocess !== false) {
    await ctx.plugin(FakeSubprocess)
    subprocess = ctx.subprocess as FakeSubprocess
    subprocess.handler = () => ({ outcome: { exitCode: 0, signal: null }, stdout: { text: FILES } })
  }
  const fiber = await ctx.plugin(repoMap, options.config ?? {})
  await ctx.plugin(AgentLoop, { agents: [] })
  return { ctx, fiber, subprocess, warnings }
}

function task(text: string) {
  return createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } })
}

function requestText(request: GenerateOptions): string {
  return request.messages
    .flatMap(message => message.content)
    .filter(block => block.type === 'text')
    .map(block => block.text)
    .join('\n')
}

function repoMapEvents(agent: Agent): SessionEvent[] {
  return agent.session.events.filter(event => (
    event.type === 'user/message' && event.data.source.kind === 'repo-map'
  ))
}

describe('repo-map plugin', () => {
  it('injects a deterministic budgeted map before the first model request', async () => {
    const { ctx, subprocess, warnings } = await mount()
    const adapter = new MockAdapter([textResponse('ok')])
    ctx.llm.registerAdapter(['mock'], adapter)
    const agent = ctx.agentLoop.create(SessionId('inject'), { provider: 'mock', model: 'mock' }, { cwd: '/repo' })
    agent.followup(task('task one'))
    await agent.whenIdle()

    expect(subprocess!.spawns).toHaveLength(1)
    expect(subprocess!.spawns[0]!.cwd).toBe('/repo')
    expect(adapter.requests).toHaveLength(1)
    const messages = adapter.requests[0]!.messages
    const userIndex = messages.findIndex(message => (
      message.content.some(block => block.type === 'text' && block.text === 'task one')
    ))
    const mapIndex = messages.findIndex(message => message.source.kind === 'repo-map')
    expect(mapIndex).toBeGreaterThan(userIndex)
    expect(messages[mapIndex]!.content).toEqual([{ type: 'text', text: MAP_TEXT }])
    expect(messages[mapIndex]!.source).toMatchObject({
      kind: 'repo-map',
      form: 'snapshot',
      sections: [{ name: 'repo-map', text: MAP_TEXT }],
    })
    expect(repoMapEvents(agent)).toHaveLength(1)
    expect(warnings).toEqual([])
    await ctx.fiber.dispose()
  })

  it('reuses the computed map and never folds a second copy', async () => {
    const { ctx, subprocess } = await mount()
    const adapter = new MockAdapter([textResponse('ok'), textResponse('ok')])
    ctx.llm.registerAdapter(['mock'], adapter)
    const agent = ctx.agentLoop.create(SessionId('reuse'), { provider: 'mock', model: 'mock' }, { cwd: '/repo' })
    agent.followup(task('task one'))
    await agent.whenIdle()
    agent.followup(task('task two'))
    await agent.whenIdle()

    expect(subprocess!.spawns).toHaveLength(1)
    expect(adapter.requests).toHaveLength(2)
    expect(requestText(adapter.requests[1]!)).toContain(MAP_TEXT)
    expect(repoMapEvents(agent)).toHaveLength(1)
    await ctx.fiber.dispose()
  })

  it('injects nothing when the workspace lists no files', async () => {
    const { ctx, subprocess } = await mount()
    subprocess!.handler = () => ({ outcome: { exitCode: 1, signal: null } })
    const adapter = new MockAdapter([textResponse('ok')])
    ctx.llm.registerAdapter(['mock'], adapter)
    const agent = ctx.agentLoop.create(SessionId('empty'), { provider: 'mock', model: 'mock' }, { cwd: '/repo' })
    agent.followup(task('task'))
    await agent.whenIdle()

    expect(subprocess!.spawns).toHaveLength(1)
    expect(requestText(adapter.requests[0]!)).not.toContain(MAP_HEADER)
    expect(repoMapEvents(agent)).toHaveLength(0)
    await ctx.fiber.dispose()
  })

  it('injects nothing when the listing fails and logs a warning', async () => {
    const { ctx, subprocess, warnings } = await mount()
    subprocess!.handler = () => ({ reject: new Error('infrastructure failure') })
    const adapter = new MockAdapter([textResponse('ok')])
    ctx.llm.registerAdapter(['mock'], adapter)
    const agent = ctx.agentLoop.create(SessionId('failure'), { provider: 'mock', model: 'mock' }, { cwd: '/repo' })
    agent.followup(task('task'))
    await agent.whenIdle()

    expect(requestText(adapter.requests[0]!)).not.toContain(MAP_HEADER)
    expect(repoMapEvents(agent)).toHaveLength(0)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('workspace map build failed')
    await ctx.fiber.dispose()
  })

  it('stays silent when the caller cancels mid-listing', async () => {
    const { ctx, subprocess, warnings } = await mount()
    subprocess!.handler = spec => ({
      outcome: new Promise((resolve) => {
        spec.signal?.addEventListener('abort', () => { resolve({ exitCode: null, signal: 'SIGTERM' }) }, { once: true })
      }),
    })
    const agent = ctx.agentLoop.create(SessionId('cancel'), { provider: 'mock', model: 'mock' }, { cwd: '/repo' })
    const controller = new AbortController()
    const preStep = agentEvents(ctx, agent).waterfall(
      'agent/pre-step',
      { messages: [], turn: 1, step: 1, signal: controller.signal },
      async (): Promise<PreStepDecision> => ({ kind: 'enter', messages: [] }),
    )
    await vi.waitFor(() => { expect(subprocess!.spawns).toHaveLength(1) })
    controller.abort()
    await expect(preStep).rejects.toThrow()

    expect(repoMapEvents(agent)).toHaveLength(0)
    expect(warnings).toEqual([])
    expect(subprocess!.handles[0]!.terminated).toBe(true)
    await ctx.fiber.dispose()
  })

  it('disables the map without the subprocess service and warns once per process', async () => {
    const { ctx, subprocess, warnings } = await mount({ subprocess: false })
    expect(subprocess).toBeUndefined()
    const adapter = new MockAdapter([textResponse('ok'), textResponse('ok')])
    ctx.llm.registerAdapter(['mock'], adapter)
    const first = ctx.agentLoop.create(SessionId('no-subprocess'), { provider: 'mock', model: 'mock' }, { cwd: '/repo' })
    first.followup(task('task one'))
    await first.whenIdle()
    const second = ctx.agentLoop.create(SessionId('no-subprocess-2'), { provider: 'mock', model: 'mock' }, { cwd: '/repo' })
    second.followup(task('task two'))
    await second.whenIdle()

    expect(requestText(adapter.requests[0]!)).not.toContain(MAP_HEADER)
    expect(repoMapEvents(first)).toHaveLength(0)
    expect(repoMapEvents(second)).toHaveLength(0)
    expect(warnings).toEqual(['repo-map: no ctx.subprocess backend loaded; workspace map disabled'])
    await ctx.fiber.dispose()
  })

  it('wraps a non-Error spawn rejection in the build-failure warning', async () => {
    const { ctx, subprocess, warnings } = await mount()
    subprocess!.handler = () => ({ reject: 'plain string failure' as unknown as Error })
    const adapter = new MockAdapter([textResponse('ok')])
    ctx.llm.registerAdapter(['mock'], adapter)
    const agent = ctx.agentLoop.create(SessionId('string-reject'), { provider: 'mock', model: 'mock' }, { cwd: '/repo' })
    agent.followup(task('task'))
    await agent.whenIdle()

    expect(repoMapEvents(agent)).toHaveLength(0)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('workspace map build failed')
    expect(warnings[0]).toContain('could not start')
    await ctx.fiber.dispose()
  })

  it('clears a pending map when a proceeding step enters without claiming it', async () => {
    const { ctx } = await mount()
    const adapter = new MockAdapter([textResponse('ok')])
    ctx.llm.registerAdapter(['mock'], adapter)
    const agent = ctx.agentLoop.create(SessionId('proceeding-pending'), { provider: 'mock', model: 'mock' }, { cwd: '/repo' })
    const off = ctx.on('agent/pre-step', async (): Promise<PreStepDecision> => ({ kind: 'reject' }))
    agent.followup(task('rejected task'))
    await agent.whenIdle()
    off()
    expect(agent.inbox.nextStep.some(message => message.source.kind === 'repo-map')).toBe(true)

    const proposed = task('directly entered task')
    const decision = await agentEvents(ctx, agent).waterfall(
      'agent/pre-step',
      { messages: [proposed], turn: 2, step: 1, signal: new AbortController().signal },
      async (): Promise<PreStepDecision> => ({ kind: 'enter', messages: [proposed] }),
    )
    expect(decision.kind).toBe('enter')
    if (decision.kind === 'enter') {
      expect(decision.messages.some(message => message.source.kind === 'repo-map')).toBe(true)
    }
    expect(agent.inbox.nextStep).toHaveLength(0)
    await ctx.fiber.dispose()
  })

  it('injects nothing when the budget cannot fit the header', async () => {
    const { ctx, subprocess } = await mount({ config: { maxTokens: 2 } })
    const adapter = new MockAdapter([textResponse('ok')])
    ctx.llm.registerAdapter(['mock'], adapter)
    const agent = ctx.agentLoop.create(SessionId('tiny-budget'), { provider: 'mock', model: 'mock' }, { cwd: '/repo' })
    agent.followup(task('task'))
    await agent.whenIdle()

    expect(subprocess!.spawns).toHaveLength(1)
    expect(requestText(adapter.requests[0]!)).not.toContain(MAP_HEADER)
    expect(repoMapEvents(agent)).toHaveLength(0)
    await ctx.fiber.dispose()
  })

  it('falls back to the process cwd without a session header cwd', async () => {
    const { ctx, subprocess } = await mount()
    const adapter = new MockAdapter([textResponse('ok')])
    ctx.llm.registerAdapter(['mock'], adapter)
    const agent = ctx.agentLoop.create(SessionId('no-cwd'), { provider: 'mock', model: 'mock' })
    agent.followup(task('task'))
    await agent.whenIdle()

    expect(subprocess!.spawns[0]!.cwd).toBe(process.cwd())
    expect(requestText(adapter.requests[0]!)).toContain(MAP_TEXT)
    await ctx.fiber.dispose()
  })

  it('keeps the map pending through a rejected first entry and enters it on the next', async () => {
    const { ctx, subprocess } = await mount()
    const adapter = new MockAdapter([textResponse('ok')])
    ctx.llm.registerAdapter(['mock'], adapter)
    const agent = ctx.agentLoop.create(SessionId('reject'), { provider: 'mock', model: 'mock' }, { cwd: '/repo' })
    const off = ctx.on('agent/pre-step', async (): Promise<PreStepDecision> => ({ kind: 'reject' }))

    agent.followup(task('rejected task'))
    await agent.whenIdle()
    expect(adapter.requests).toHaveLength(0)
    expect(repoMapEvents(agent)).toHaveLength(0)
    expect(agent.inbox.nextStep.some(message => message.source.kind === 'repo-map')).toBe(true)

    off()
    agent.followup(task('real task'))
    await agent.whenIdle()
    expect(adapter.requests).toHaveLength(1)
    expect(requestText(adapter.requests[0]!)).toContain(MAP_TEXT)
    expect(repoMapEvents(agent)).toHaveLength(1)
    expect(subprocess!.spawns).toHaveLength(1)
    expect(agent.inbox.nextStep).toHaveLength(0)
    await ctx.fiber.dispose()
  })

  it('consumes a claimed pending map on a repeated empty first entry', async () => {
    const { ctx } = await mount()
    const adapter = new MockAdapter([textResponse('ok')])
    ctx.llm.registerAdapter(['mock'], adapter)
    const agent = ctx.agentLoop.create(SessionId('empty-entry'), { provider: 'mock', model: 'mock' }, { cwd: '/repo' })
    const empty = async (): Promise<PreStepDecision> => ({ kind: 'enter', messages: [] })
    const off = ctx.on('agent/pre-step', empty)

    agent.followup(task('first empty'))
    await agent.whenIdle()
    expect(repoMapEvents(agent)).toHaveLength(0)
    expect(agent.inbox.nextStep.some(message => message.source.kind === 'repo-map')).toBe(true)

    agent.followup(task('second empty'))
    await agent.whenIdle()
    // The loop claimed the pending map with the second wake message; the empty
    // decision drops the batch, so nothing durable exists and nothing stays pending.
    expect(repoMapEvents(agent)).toHaveLength(0)
    expect(agent.inbox.nextStep).toHaveLength(0)

    off()
    agent.followup(task('real task'))
    await agent.whenIdle()
    expect(requestText(adapter.requests[0]!)).toContain(MAP_TEXT)
    expect(repoMapEvents(agent)).toHaveLength(1)
    await ctx.fiber.dispose()
  })

  it('drops a pending map on a directly fired empty entry and self-heals on the next', async () => {
    const { ctx } = await mount()
    const adapter = new MockAdapter([textResponse('ok'), textResponse('ok')])
    ctx.llm.registerAdapter(['mock'], adapter)
    const agent = ctx.agentLoop.create(SessionId('direct-empty'), { provider: 'mock', model: 'mock' }, { cwd: '/repo' })
    const off = ctx.on('agent/pre-step', async (): Promise<PreStepDecision> => ({ kind: 'reject' }))

    agent.followup(task('rejected task'))
    await agent.whenIdle()
    off()
    expect(agent.inbox.nextStep.some(message => message.source.kind === 'repo-map')).toBe(true)

    const decision = await agentEvents(ctx, agent).waterfall(
      'agent/pre-step',
      { messages: [], turn: 2, step: 1, signal: new AbortController().signal },
      async (): Promise<PreStepDecision> => ({ kind: 'enter', messages: [] }),
    )
    expect(decision).toEqual({ kind: 'enter', messages: [] })
    // The reusable pending map is consumed rather than left to drift; the
    // memoized computation re-folds it into the next entering step.
    expect(agent.inbox.nextStep).toHaveLength(0)

    agent.followup(task('real task'))
    await agent.whenIdle()
    expect(requestText(adapter.requests[0]!)).toContain(MAP_TEXT)
    expect(repoMapEvents(agent)).toHaveLength(1)
    await ctx.fiber.dispose()
  })

  it('suppresses a duplicate when the map is durable and a later entry is rejected', async () => {
    const { ctx } = await mount()
    const adapter = new MockAdapter([textResponse('ok'), textResponse('ok')])
    ctx.llm.registerAdapter(['mock'], adapter)
    const agent = ctx.agentLoop.create(SessionId('durable-reject'), { provider: 'mock', model: 'mock' }, { cwd: '/repo' })
    agent.followup(task('task one'))
    await agent.whenIdle()
    expect(repoMapEvents(agent)).toHaveLength(1)

    const off = ctx.on('agent/pre-step', async (): Promise<PreStepDecision> => ({ kind: 'reject' }))
    agent.followup(task('rejected task'))
    await agent.whenIdle()
    off()

    expect(repoMapEvents(agent)).toHaveLength(1)
    expect(agent.inbox.nextStep).toHaveLength(0)
    expect(adapter.requests).toHaveLength(1)
    await ctx.fiber.dispose()
  })

  it('removes its listener when the plugin fiber disposes', async () => {
    const { ctx, fiber, subprocess } = await mount()
    const adapter = new MockAdapter([textResponse('ok')])
    ctx.llm.registerAdapter(['mock'], adapter)
    const agent = ctx.agentLoop.create(SessionId('dispose'), { provider: 'mock', model: 'mock' }, { cwd: '/repo' })
    await fiber.dispose()

    agent.followup(task('task'))
    await agent.whenIdle()

    expect(subprocess!.spawns).toHaveLength(0)
    expect(requestText(adapter.requests[0]!)).not.toContain(MAP_HEADER)
    expect(repoMapEvents(agent)).toHaveLength(0)
    await ctx.fiber.dispose()
  })
})
