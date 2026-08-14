import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import TokenMeter from '@deepseek-ai/dsh-token-meter'
import * as repoMap from '@deepseek-ai/dsh-repo-map'
import { resolveConfig } from '../src/config.ts'

async function mount(config: repoMap.Config): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(TokenMeter)
  await ctx.plugin(repoMap, config)
  return ctx
}

describe('repo-map config', () => {
  it('resolves defaults', () => {
    expect(resolveConfig({})).toEqual({
      enabled: true,
      maxTokens: 1000,
      exclude: [],
      includeHidden: false,
      spawnTimeoutMs: 30_000,
      rawOutputMaxBytes: 5_000_000,
    })
  })

  it('resolves explicit fields and copies the exclusion list', () => {
    const exclude = ['dist/**']
    const resolved = resolveConfig({
      enabled: false,
      maxTokens: 7,
      exclude,
      includeHidden: true,
      spawnTimeoutMs: 9,
      rawOutputMaxBytes: 11,
    })
    expect(resolved).toEqual({
      enabled: false,
      maxTokens: 7,
      exclude: ['dist/**'],
      includeHidden: true,
      spawnTimeoutMs: 9,
      rawOutputMaxBytes: 11,
    })
    exclude.push('vendor/**')
    expect(resolved.exclude).toEqual(['dist/**'])
  })

  it.each([
    [{ maxTokens: 0 }],
    [{ maxTokens: 1.5 }],
    [{ maxTokens: Number.POSITIVE_INFINITY }],
    [{ maxTokens: Number.NaN }],
    [{ spawnTimeoutMs: 0 }],
    [{ spawnTimeoutMs: -5 }],
    [{ rawOutputMaxBytes: -1 }],
    [{ rawOutputMaxBytes: 0.5 }],
  ])('rejects invalid config %j at plugin load', async (config) => {
    const ctx = new Context()
    await ctx.plugin(TokenMeter)
    await expect(ctx.plugin(repoMap, config)).rejects.toThrow()
    await ctx.fiber.dispose()
  })

  it('mounts with enabled: false and disposes cleanly', async () => {
    const ctx = await mount({ enabled: false })
    await ctx.fiber.dispose()
  })
})
