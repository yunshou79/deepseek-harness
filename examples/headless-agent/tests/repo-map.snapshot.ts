/**
 * Assembled-app regression for the repo-map workspace snapshot: the real
 * Loader boots the hermetic spine plus repo-map over a fixture workspace, the
 * replay adapter serves one deterministic turn, and the persisted log pins the
 * injected map byte-for-byte.
 * @module repo-map-snapshot
 */

import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { normalizeSessionLog, scrubRequestHeaders, type NormalizeContext } from '@deepseek-ai/dsh-acp-snapshot'
import { LOADER_SMOKE_TEST_TIMEOUT_MS, runLoaderSmoke } from '@deepseek-ai/dsh-loader-smoke'

const fixtureDir = join(dirname(fileURLToPath(import.meta.url)), 'repo-map-snapshots')
const replayFixture = join(fixtureDir, 'replay.jsonl')
const replayOverride = join(fixtureDir, 'replay.override.json')
const sessionExpected = join(fixtureDir, 'session.expected.jsonl')
const configPath = fileURLToPath(new URL('../repo-map.cordis.snapshot.yml', import.meta.url))
const binScript = fileURLToPath(new URL('./fixtures/headless-driver.ts', import.meta.url))
const tsconfigPath = fileURLToPath(new URL('../../../tsconfig.json', import.meta.url))
const sessionId = 'repo-map-snapshot'
const refreshing = process.env.DSH_SNAPSHOT === 'refresh'

interface JsonObject {
  [key: string]: unknown
}

describe('repo-map headless snapshot', () => {
  it('injects a deterministic workspace map before the first replayed request', async () => {
    let cwd = ''
    const result = await runLoaderSmoke({
      label: 'repo-map headless snapshot',
      tempDirPrefix: 'dsh-repo-map-',
      binScript,
      libBinScript: binScript,
      configPath,
      binArgs: [configPath, 'Acknowledge the workspace map with exactly MAP_OK.'],
      tsconfigPath,
      env: {
        DSH_SNAPSHOT_FILE: replayFixture,
        DSH_SNAPSHOT_OVERRIDE: replayOverride,
      },
      prepare: async (runCwd) => {
        cwd = runCwd
        await mkdir(join(runCwd, '.git'), { recursive: true })
        await writeFile(join(runCwd, '.gitignore'), 'ignored/\n')
        await writeFile(join(runCwd, 'README.md'), 'fixture readme\n')
        await writeFile(join(runCwd, 'package.json'), '{}\n')
        await writeFile(join(runCwd, 'pyproject.toml'), '[project]\n')
        await mkdir(join(runCwd, 'docs'), { recursive: true })
        await writeFile(join(runCwd, 'docs/architecture.md'), '# Architecture\n')
        await mkdir(join(runCwd, 'src/lib'), { recursive: true })
        await mkdir(join(runCwd, 'src/dsh'), { recursive: true })
        await writeFile(join(runCwd, 'src/index.ts'), 'export {}\n')
        await writeFile(join(runCwd, 'src/lib/util.ts'), 'export {}\n')
        await writeFile(join(runCwd, 'src/dsh/__init__.py'), '"""dsh package."""\n')
        await mkdir(join(runCwd, 'tests'), { recursive: true })
        await writeFile(join(runCwd, 'tests/util.spec.ts'), 'export {}\n')
        await writeFile(join(runCwd, 'back\\slash.ts'), 'backslash\n')
        await mkdir(join(runCwd, 'ignored'), { recursive: true })
        await writeFile(join(runCwd, 'ignored/secret.txt'), 'secret\n')
      },
      inspect: async () => {
        const files = await readdir(join(cwd, '.sessions'), { recursive: true })
        const jsonl = files.find(file => file.endsWith('.jsonl'))
        if (jsonl === undefined) throw new Error('repo-map snapshot produced no persisted session log')
        const normalization: NormalizeContext = { sessionIds: [sessionId], cwd }
        const session = scrubRequestHeaders(normalizeSessionLog(await readFile(join(cwd, '.sessions', jsonl), 'utf8'), normalization))
        if (refreshing) await writeFile(sessionExpected, session)
        expect(session).toBe(await readFile(sessionExpected, 'utf8'))

        const records = session.trimEnd().split('\n').map(line => JSON.parse(line) as JsonObject)
        const maps = records.filter((record) => {
          const source = (record.data as { source?: { kind?: string } } | undefined)?.source
          return record.type === 'user/message' && source?.kind === 'repo-map'
        })
        expect(maps).toHaveLength(1)
        const blocks = (maps[0]!.data as { content: Array<{ type: string; text: string }> }).content
        const text = blocks.filter(block => block.type === 'text').map(block => block.text).join('')
        expect(text).toContain('README.md')
        expect(text).toContain('src/index.ts')
        expect(text).toContain('pyproject.toml')
        expect(text).toContain('src/dsh/__init__.py')
        expect(text).toContain('back\\slash.ts')
        expect(text).not.toContain('ignored/secret.txt')
        expect(text.indexOf('README.md')).toBeLessThan(text.indexOf('src/index.ts'))
        // The multilingual manifest tier pins the measured priority inversion:
        // pyproject.toml must outrank its own src file, and the bytewise tie
        // with package.json keeps the JS manifest first.
        expect(text.indexOf('pyproject.toml')).toBeLessThan(text.indexOf('src/dsh/__init__.py'))
        expect(text.indexOf('package.json')).toBeLessThan(text.indexOf('pyproject.toml'))
      },
    })

    expect(result.stderr).toBe('')
    const records = result.stdout.trimEnd().split('\n').map(line => JSON.parse(line) as JsonObject)
    expect(records.at(-1)).toMatchObject({
      type: 'result',
      output: 'MAP_OK',
    })
  }, LOADER_SMOKE_TEST_TIMEOUT_MS)
})
