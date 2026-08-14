import { describe, expect, it } from 'vitest'
import { compareBytewise, normalizeDisplayPath, rankPaths, scorePath } from '../src/ranking.ts'

describe('compareBytewise', () => {
  it('orders, equalizes, and reverses bytewise', () => {
    expect(compareBytewise('a.txt', 'b.txt')).toBe(-1)
    expect(compareBytewise('b.txt', 'a.txt')).toBe(1)
    expect(compareBytewise('a.txt', 'a.txt')).toBe(0)
  })
})

describe('normalizeDisplayPath', () => {
  it('preserves a literal backslash as a filename byte', () => {
    expect(normalizeDisplayPath('back\\slash.ts')).toBe('back\\slash.ts')
  })

  it('drops empty and dot segments', () => {
    expect(normalizeDisplayPath('./src//lib/util.ts')).toBe('src/lib/util.ts')
  })

  it('keeps a lone file name unchanged', () => {
    expect(normalizeDisplayPath('README.md')).toBe('README.md')
  })

  it('scores an empty display path as zero', () => {
    expect(scorePath('')).toBe(0)
  })
})

describe('scorePath', () => {
  it('prefers shallower paths at equal relevance', () => {
    expect(scorePath('util.ts')).toBeGreaterThan(scorePath('deep/util.ts'))
  })

  it('boosts manifest and instruction basenames', () => {
    expect(scorePath('package.json')).toBeGreaterThan(scorePath('deep/index.ts'))
    expect(scorePath('README.md')).toBeGreaterThan(scorePath('deep/index.ts'))
    expect(scorePath('LICENSE')).toBeGreaterThan(scorePath('deep/index.ts'))
    expect(scorePath('AGENTS.md')).toBeGreaterThan(scorePath('deep/index.ts'))
    expect(scorePath('CLAUDE.md')).toBeGreaterThan(scorePath('deep/index.ts'))
    expect(scorePath('tsconfig.json')).toBeGreaterThan(scorePath('deep/index.ts'))
  })

  it('boosts source-like directories and penalizes test-like directories', () => {
    expect(scorePath('src/util.ts')).toBeGreaterThan(scorePath('tests/util.ts'))
    expect(scorePath('lib/util.ts')).toBeGreaterThan(scorePath('spec/util.ts'))
    expect(scorePath('packages/core/a.ts')).toBeGreaterThan(scorePath('fixtures/a.ts'))
  })

  it('matches directory names case-insensitively', () => {
    expect(scorePath('SRC/util.ts')).toBe(scorePath('src/util.ts'))
    expect(scorePath('Tests/util.ts')).toBe(scorePath('tests/util.ts'))
  })

  it('penalizes dependency and build directories below plain files', () => {
    expect(scorePath('deep/plain.ts')).toBeGreaterThan(scorePath('node_modules/x/y.ts'))
    expect(scorePath('deep/plain.ts')).toBeGreaterThan(scorePath('dist/bundle.js'))
    expect(scorePath('deep/plain.ts')).toBeGreaterThan(scorePath('.git/config'))
  })

  const manifestPairs: readonly (readonly [string, string])[] = [
    ['python/sdk/pyproject.toml', 'python/sdk/src/dsh/__init__.py'],
    ['setup.py', 'src/dsh/__init__.py'],
    ['native/landlock-run/Cargo.toml', 'native/landlock-run/src/lib.rs'],
    ['go.mod', 'src/main.go'],
    ['pom.xml', 'src/main/java/com/example/Main.java'],
    ['build.gradle', 'src/main/java/com/example/Main.java'],
    ['build.gradle.kts', 'src/main/kotlin/Main.kt'],
    ['composer.json', 'src/App.php'],
    ['Gemfile', 'lib/foo.rb'],
    ['Package.swift', 'Sources/Foo/Foo.swift'],
    ['mix.exs', 'lib/foo.ex'],
    ['pubspec.yaml', 'lib/main.dart'],
  ]

  it.each(manifestPairs)('boosts the %s project manifest above its own source file %s', (manifest, source) => {
    expect(scorePath(manifest)).toBeGreaterThan(scorePath(source))
  })

  it('boosts build and container instruction files above source and toolchain configs', () => {
    expect(scorePath('Dockerfile')).toBeGreaterThan(scorePath('src/main.ts'))
    expect(scorePath('Makefile')).toBeGreaterThan(scorePath('src/main.c'))
    expect(scorePath('CMakeLists.txt')).toBeGreaterThan(scorePath('src/main.c'))
    expect(scorePath('Dockerfile')).toBeGreaterThan(scorePath('tsconfig.json'))
    expect(scorePath('Makefile')).toBeGreaterThan(scorePath('tsconfig.json'))
  })

  it('matches manifest basenames case-insensitively', () => {
    expect(scorePath('Dockerfile')).toBe(scorePath('dockerfile'))
    expect(scorePath('Makefile')).toBe(scorePath('makefile'))
    expect(scorePath('pyproject.toml')).toBe(scorePath('PYPROJECT.TOML'))
    expect(scorePath('Cargo.toml')).toBe(scorePath('CARGO.TOML'))
    expect(scorePath('package.json')).toBe(scorePath('PACKAGE.JSON'))
  })
})

describe('rankPaths', () => {
  it('orders by score descending and breaks ties bytewise ascending', () => {
    expect(rankPaths(['src/deep/util.ts', 'package.json', 'README.md', 'src/util.ts'])).toEqual([
      'package.json',
      'README.md',
      'src/util.ts',
      'src/deep/util.ts',
    ])
  })

  it('keeps a backslash name distinct from a slash-separated path', () => {
    expect(rankPaths(['src\\a.ts', 'src/a.ts'])).toEqual(['src/a.ts', 'src\\a.ts'])
  })

  it('is independent of input order', () => {
    const paths = ['tests/x.ts', 'doc/a.md', 'src/z.ts', 'package.json', 'src/a.ts']
    expect(rankPaths([...paths].reverse())).toEqual(rankPaths(paths))
  })

  it('breaks score ties bytewise ascending regardless of input order', () => {
    expect(rankPaths(['c.txt', 'a.txt', 'b.txt'])).toEqual(['a.txt', 'b.txt', 'c.txt'])
    expect(rankPaths(['b.txt', 'c.txt', 'a.txt'])).toEqual(['a.txt', 'b.txt', 'c.txt'])
    expect(rankPaths(['b.txt', 'a.txt'])).toEqual(['a.txt', 'b.txt'])
  })

  it('ranks a mixed-ecosystem workspace manifests-first', () => {
    expect(rankPaths([
      'python/sdk/src/dsh/__init__.py',
      'native/landlock-run/Cargo.toml',
      'package.json',
      'python/sdk/pyproject.toml',
      'go.mod',
      'README.md',
      'native/landlock-run/src/lib.rs',
    ])).toEqual([
      'go.mod',
      'package.json',
      'README.md',
      'native/landlock-run/Cargo.toml',
      'python/sdk/pyproject.toml',
      'native/landlock-run/src/lib.rs',
      'python/sdk/src/dsh/__init__.py',
    ])
  })

  it('never drops entries', () => {
    const paths = ['a', 'b', 'c', 'node_modules/x', 'dist/y', 'tests/z']
    expect(rankPaths(paths)).toHaveLength(paths.length)
  })
})
