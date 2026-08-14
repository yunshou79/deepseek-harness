import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'

vi.mock('@vscode/ripgrep', () => ({
  get rgPath(): never {
    throw new Error('platform package missing')
  },
}))

import { discoverPaths, resolveRgPath } from '../src/discovery.ts'
import { FakeSubprocess } from './harness.ts'

const OPTIONS = {
  cwd: '/tmp/repo',
  exclude: [],
  includeHidden: false,
  rawOutputMaxBytes: 1000,
  spawnTimeoutMs: 5_000,
} as const

describe('packaged ripgrep resolution failure', () => {
  it('rejects resolveRgPath with the platform failure', async () => {
    await expect(resolveRgPath()).rejects.toThrow('platform package missing')
  })

  it('classifies the resolution failure as a launch failure and memoizes the rejection', async () => {
    const ctx = new Context()
    await ctx.plugin(FakeSubprocess)
    const subprocess = ctx.subprocess as FakeSubprocess
    await expect(discoverPaths(subprocess, OPTIONS)).rejects.toMatchObject({
      code: 'REPO_MAP_LAUNCH_FAILED',
      message: expect.stringContaining('could not resolve') as string,
    })
    await expect(discoverPaths(subprocess, OPTIONS)).rejects.toMatchObject({
      code: 'REPO_MAP_LAUNCH_FAILED',
    })
    expect(subprocess.spawns).toHaveLength(0)
    await ctx.fiber.dispose()
  })
})
