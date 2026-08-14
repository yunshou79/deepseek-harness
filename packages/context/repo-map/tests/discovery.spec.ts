import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { discoverPaths, parseFileList, DISCOVERY_GRACE_MS, DISCOVERY_STDERR_MAX_BYTES } from '../src/discovery.ts'
import { FakeSubprocess } from './harness.ts'

const SIGNAL = new AbortController().signal

async function mount(): Promise<{ ctx: Context; subprocess: FakeSubprocess }> {
  const ctx = new Context()
  await ctx.plugin(FakeSubprocess)
  const subprocess = ctx.subprocess as FakeSubprocess
  return { ctx, subprocess }
}

const BASE_OPTIONS = {
  cwd: '/tmp/repo',
  exclude: [],
  includeHidden: false,
  rawOutputMaxBytes: 1000,
  spawnTimeoutMs: 5_000,
  signal: SIGNAL,
} as const

describe('parseFileList', () => {
  it('splits on NUL and drops the empty entry the terminating NUL yields', () => {
    expect(parseFileList('a.ts\0b.ts\0')).toEqual(['a.ts', 'b.ts'])
  })

  it('preserves control characters and backslashes inside a name', () => {
    expect(parseFileList('weird\nname.ts\0tail\r.ts\0back\\slash.ts\0')).toEqual([
      'weird\nname.ts',
      'tail\r.ts',
      'back\\slash.ts',
    ])
  })

  it('returns an empty list for empty output', () => {
    expect(parseFileList('')).toEqual([])
  })
})

describe('discoverPaths failure classification', () => {
  it('assembles the plain argv vector with exclusions and flags', async () => {
    const { ctx, subprocess } = await mount()
    subprocess.handler = () => ({ outcome: { exitCode: 1, signal: null } })
    await discoverPaths(subprocess, {
      ...BASE_OPTIONS,
      exclude: ['dist/**', '*.min.js'],
      includeHidden: true,
    })
    const spec = subprocess.spawns[0]!
    expect(spec.argv.slice(1)).toEqual(['--no-config', '--files', '--null', '--path-separator', '/', '--hidden', '-g', '!dist/**', '-g', '!*.min.js'])
    expect(spec.argv[0]).toContain('rg')
    expect(spec.cwd).toBe('/tmp/repo')
    expect(spec.graceMs).toBe(DISCOVERY_GRACE_MS)
    expect(spec.stdio).toEqual({
      stdin: 'ignore',
      stdout: { maxBytes: BASE_OPTIONS.rawOutputMaxBytes },
      stderr: { maxBytes: DISCOVERY_STDERR_MAX_BYTES },
    })
    expect(spec.signal).toBeDefined()
    await ctx.fiber.dispose()
  })

  it('returns an empty list on exit 1 (zero results)', async () => {
    const { ctx, subprocess } = await mount()
    await expect(discoverPaths(subprocess, BASE_OPTIONS)).resolves.toEqual([])
    await ctx.fiber.dispose()
  })

  it('parses a successful listing in order', async () => {
    const { ctx, subprocess } = await mount()
    subprocess.handler = () => ({
      outcome: { exitCode: 0, signal: null },
      stdout: { text: 'README.md\0src/index.ts\0' },
    })
    await expect(discoverPaths(subprocess, BASE_OPTIONS)).resolves.toEqual(['README.md', 'src/index.ts'])
    await ctx.fiber.dispose()
  })

  it('classifies a rejected exclusion glob', async () => {
    const { ctx, subprocess } = await mount()
    subprocess.handler = () => ({
      outcome: { exitCode: 2, signal: null },
      stderr: { text: 'error parsing glob: [invalid' },
    })
    await expect(discoverPaths(subprocess, BASE_OPTIONS)).rejects.toMatchObject({
      code: 'REPO_MAP_FAILED',
      message: expect.stringContaining('error parsing glob') as string,
    })
    await ctx.fiber.dispose()
  })

  it('classifies any other nonzero exit with the stderr excerpt', async () => {
    const { ctx, subprocess } = await mount()
    subprocess.handler = () => ({
      outcome: { exitCode: 3, signal: null },
      stderr: { text: 'listing exploded' },
    })
    await expect(discoverPaths(subprocess, BASE_OPTIONS)).rejects.toMatchObject({
      code: 'REPO_MAP_FAILED',
      message: expect.stringContaining('listing exploded') as string,
    })
    await ctx.fiber.dispose()
  })

  it('classifies a nonzero exit without a stderr excerpt and marks truncation', async () => {
    const { ctx, subprocess } = await mount()
    subprocess.handler = () => ({
      outcome: { exitCode: 3, signal: null },
      stderr: { text: '' },
    })
    const bare = await discoverPaths(subprocess, BASE_OPTIONS).then(
      () => undefined,
      (error: unknown) => error as { code?: string; message: string },
    )
    expect(bare).toMatchObject({ code: 'REPO_MAP_FAILED' })
    expect(bare!.message).toBe('repo-map: workspace listing failed (exit 3)')
    subprocess.handler = () => ({
      outcome: { exitCode: 3, signal: null },
      stderr: { text: 'boom', lossy: true },
    })
    await expect(discoverPaths(subprocess, BASE_OPTIONS)).rejects.toMatchObject({
      code: 'REPO_MAP_FAILED',
      message: expect.stringContaining('boom [stderr truncated]') as string,
    })
    await ctx.fiber.dispose()
  })

  it('classifies a signal kill with an unknown signal name', async () => {
    const { ctx, subprocess } = await mount()
    subprocess.handler = () => ({ outcome: { exitCode: null, signal: null } })
    await expect(discoverPaths(subprocess, BASE_OPTIONS)).rejects.toMatchObject({
      code: 'REPO_MAP_FAILED',
      message: expect.stringContaining('(unknown)') as string,
    })
    await ctx.fiber.dispose()
  })

  it('classifies a signal kill', async () => {
    const { ctx, subprocess } = await mount()
    subprocess.handler = () => ({ outcome: { exitCode: null, signal: 'SIGKILL' } })
    await expect(discoverPaths(subprocess, BASE_OPTIONS)).rejects.toMatchObject({
      code: 'REPO_MAP_FAILED',
      message: expect.stringContaining('SIGKILL') as string,
    })
    await ctx.fiber.dispose()
  })

  it('classifies a synchronous spawn failure', async () => {
    const { ctx, subprocess } = await mount()
    subprocess.syncThrow = true
    await expect(discoverPaths(subprocess, BASE_OPTIONS)).rejects.toMatchObject({
      code: 'REPO_MAP_LAUNCH_FAILED',
      message: expect.stringContaining('could not start') as string,
    })
    await ctx.fiber.dispose()
  })

  it('classifies a spawn-level rejection', async () => {
    const { ctx, subprocess } = await mount()
    subprocess.handler = () => ({ reject: new Error('infrastructure failure') })
    await expect(discoverPaths(subprocess, BASE_OPTIONS)).rejects.toMatchObject({
      code: 'REPO_MAP_LAUNCH_FAILED',
      message: expect.stringContaining('could not start') as string,
    })
    await ctx.fiber.dispose()
  })

  it('classifies a caller abort before the spawn', async () => {
    const { ctx, subprocess } = await mount()
    const controller = new AbortController()
    controller.abort()
    await expect(discoverPaths(subprocess, { ...BASE_OPTIONS, signal: controller.signal }))
      .rejects.toMatchObject({ code: 'REPO_MAP_ABORTED' })
    expect(subprocess.spawns).toHaveLength(0)
    await ctx.fiber.dispose()
  })

  it('classifies a caller abort that lands between the pre-check and the spawn', async () => {
    const { ctx, subprocess } = await mount()
    const controller = new AbortController()
    await discoverPaths(subprocess, BASE_OPTIONS).catch(() => {})
    // The memoized binary path resolves in a microtask, so the abort fires
    // after the pre-check but before spawn re-arms — the local impl's
    // sync-throw contract classifies it.
    const listing = discoverPaths(subprocess, { ...BASE_OPTIONS, signal: controller.signal })
    controller.abort()
    await expect(listing).rejects.toMatchObject({ code: 'REPO_MAP_ABORTED' })
    expect(subprocess.spawns).toHaveLength(1)
    await ctx.fiber.dispose()
  })

  it('classifies a caller abort during the run', async () => {
    const { ctx, subprocess } = await mount()
    const controller = new AbortController()
    subprocess.handler = spec => ({
      outcome: new Promise((resolve) => {
        spec.signal?.addEventListener('abort', () => { resolve({ exitCode: null, signal: 'SIGTERM' }) }, { once: true })
      }),
    })
    const listing = discoverPaths(subprocess, { ...BASE_OPTIONS, signal: controller.signal })
    await vi.waitFor(() => { expect(subprocess.spawns).toHaveLength(1) })
    controller.abort()
    await expect(listing).rejects.toMatchObject({ code: 'REPO_MAP_ABORTED' })
    expect(subprocess.handles[0]!.terminated).toBe(true)
    await ctx.fiber.dispose()
  })

  it('classifies the listing deadline distinctly from caller aborts', async () => {
    const { ctx, subprocess } = await mount()
    subprocess.handler = spec => ({
      outcome: new Promise((resolve) => {
        spec.signal?.addEventListener('abort', () => { resolve({ exitCode: null, signal: 'SIGTERM' }) }, { once: true })
      }),
    })
    await expect(discoverPaths(subprocess, { ...BASE_OPTIONS, spawnTimeoutMs: 15 }))
      .rejects.toMatchObject({ code: 'REPO_MAP_TIMEOUT' })
    expect(subprocess.handles[0]!.terminated).toBe(true)
    await ctx.fiber.dispose()
  })

  it('classifies truncated raw output', async () => {
    const { ctx, subprocess } = await mount()
    subprocess.handler = () => ({
      outcome: { exitCode: 0, signal: null },
      stdout: { text: 'a.ts\0', lossy: true },
    })
    await expect(discoverPaths(subprocess, BASE_OPTIONS)).rejects.toMatchObject({
      code: 'REPO_MAP_OUTPUT_OVERFLOW',
      message: expect.stringContaining('1000-byte cap') as string,
    })
    await ctx.fiber.dispose()
  })

  it('classifies missing collected streams', async () => {
    const { ctx, subprocess } = await mount()
    subprocess.handler = () => ({ outcome: { exitCode: 0, signal: null }, dropReaders: true })
    await expect(discoverPaths(subprocess, BASE_OPTIONS)).rejects.toMatchObject({
      code: 'REPO_MAP_FAILED',
      message: expect.stringContaining('no collected output streams') as string,
    })
    await ctx.fiber.dispose()
  })
})
