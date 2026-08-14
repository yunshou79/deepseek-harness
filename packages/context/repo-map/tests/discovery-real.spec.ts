import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { discoverPaths, resolveRgPath } from '../src/discovery.ts'

let ctx: Context | undefined
let workdir: string | undefined

afterEach(async () => {
  await ctx?.fiber.dispose()
  ctx = undefined
  if (workdir !== undefined) await rm(workdir, { recursive: true, force: true })
  workdir = undefined
})

async function subprocess(): Promise<SubprocessRuntime> {
  ctx = new Context()
  await ctx.plugin(LocalSubprocessRuntime)
  return ctx.subprocess
}

const BASE_OPTIONS = {
  exclude: [] as string[],
  includeHidden: false,
  rawOutputMaxBytes: 1_000_000,
  spawnTimeoutMs: 30_000,
} as const

describe('discoverPaths with the real ripgrep binary', () => {
  it('lists workspace files and honors .gitignore', async () => {
    workdir = await mkdtemp(join(tmpdir(), 'dsh-repo-map-real-'))
    await mkdir(join(workdir, '.git'), { recursive: true })
    await writeFile(join(workdir, '.gitignore'), 'ignored/\n*.log\n')
    await writeFile(join(workdir, 'README.md'), 'readme')
    await writeFile(join(workdir, 'app.log'), 'log')
    await mkdir(join(workdir, 'src'), { recursive: true })
    await writeFile(join(workdir, 'src/index.ts'), 'export {}')
    await mkdir(join(workdir, 'ignored'), { recursive: true })
    await writeFile(join(workdir, 'ignored/secret.txt'), 'secret')

    const paths = await discoverPaths(await subprocess(), { ...BASE_OPTIONS, cwd: workdir })
    expect(paths).toEqual(expect.arrayContaining(['README.md', 'src/index.ts']))
    expect(paths).not.toContain('ignored/secret.txt')
    expect(paths).not.toContain('app.log')
  })

  it('applies configured exclusion globs', async () => {
    workdir = await mkdtemp(join(tmpdir(), 'dsh-repo-map-real-'))
    await writeFile(join(workdir, 'README.md'), 'readme')
    await mkdir(join(workdir, 'notes'), { recursive: true })
    await writeFile(join(workdir, 'notes/guide.md'), 'guide')

    const paths = await discoverPaths(await subprocess(), {
      ...BASE_OPTIONS,
      cwd: workdir,
      exclude: ['notes/**'],
    })
    expect(paths).toEqual(['README.md'])
  })

  it('excludes hidden entries by default and includes them with the flag', async () => {
    workdir = await mkdtemp(join(tmpdir(), 'dsh-repo-map-real-'))
    await writeFile(join(workdir, 'visible.txt'), 'visible')
    await writeFile(join(workdir, '.hidden.txt'), 'hidden')

    const hiddenOut = await discoverPaths(await subprocess(), { ...BASE_OPTIONS, cwd: workdir })
    expect(hiddenOut).toEqual(['visible.txt'])

    const hiddenIn = await discoverPaths(await subprocess(), {
      ...BASE_OPTIONS,
      cwd: workdir,
      includeHidden: true,
    })
    expect(hiddenIn).toEqual(expect.arrayContaining(['visible.txt', '.hidden.txt']))
  })

  it('returns an empty list for an empty directory', async () => {
    workdir = await mkdtemp(join(tmpdir(), 'dsh-repo-map-real-'))
    await expect(discoverPaths(await subprocess(), { ...BASE_OPTIONS, cwd: workdir })).resolves.toEqual([])
  })

  it('round-trips filenames containing newlines, carriage returns, and backslashes', async () => {
    workdir = await mkdtemp(join(tmpdir(), 'dsh-repo-map-real-'))
    await writeFile(join(workdir, 'weird\nname.ts'), 'newline')
    await writeFile(join(workdir, 'tail\r.ts'), 'carriage')
    await writeFile(join(workdir, 'back\\slash.ts'), 'backslash')

    const paths = await discoverPaths(await subprocess(), { ...BASE_OPTIONS, cwd: workdir })
    expect(paths).toHaveLength(3)
    expect(paths).toEqual(expect.arrayContaining(['weird\nname.ts', 'tail\r.ts', 'back\\slash.ts']))
  })

  it('memoizes the packaged binary path', async () => {
    const first = await resolveRgPath()
    const second = await resolveRgPath()
    expect(second).toBe(first)
    expect(first).toContain('rg')
  })
})
