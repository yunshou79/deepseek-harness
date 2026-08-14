/**
 * Deterministic relevance ranking for discovered workspace paths.
 *
 * Ranking is pure and locale-independent: discovery emits `/`-separated
 * paths, so a backslash is a filename byte rather than a separator. Scoring
 * uses depth plus config-free segment and basename heuristics (project-manifest
 * basenames rank highest, then build/container and repository instruction
 * files, then toolchain configs), and ties break on bytewise path order, so
 * the same workspace produces the same ordering on every platform and run.
 * Lower-ranked paths are the ones the render budget drops first.
 *
 * @module @deepseek-ai/dsh-repo-map/ranking
 */

const BOOST_DIRS = new Set(['.github', 'apps', 'bin', 'docs', 'examples', 'lib', 'packages', 'scripts', 'src', 'tools'])
const PENALTY_DIRS = new Set(['__tests__', '.git', 'build', 'coverage', 'dist', 'fixtures', 'node_modules', 'out', 'spec', 'target', 'test', 'tests'])
const BASENAME_BOOSTS: readonly (readonly [RegExp, number])[] = [
  // Project manifests: the project-identity file of each mainstream
  // ecosystem, symmetric with package.json.
  [/^package\.json$/i, 8],
  [/^pyproject\.toml$/i, 8],
  [/^setup\.py$/i, 8],
  [/^cargo\.toml$/i, 8],
  [/^go\.mod$/i, 8],
  [/^pom\.xml$/i, 8],
  [/^build\.gradle(\.kts)?$/i, 8],
  [/^composer\.json$/i, 8],
  [/^gemfile$/i, 8],
  [/^package\.swift$/i, 8],
  [/^mix\.exs$/i, 8],
  [/^pubspec\.yaml$/i, 8],
  // Build and container instruction files: how the project builds or runs.
  [/^dockerfile$/i, 6],
  [/^makefile$/i, 6],
  [/^cmakelists\.txt$/i, 6],
  // Repository instruction files.
  [/^readme/i, 6],
  [/^license/i, 6],
  [/^agents\.md$/i, 6],
  [/^claude\.md$/i, 6],
  // Toolchain config files.
  [/^tsconfig.*\.json$/, 3],
]
const DIR_BOOST = 3
const DIR_PENALTY = 6
const DEPTH_PENALTY = 1

/**
 * Normalize one discovered path for display and ranking: empty or `.`
 * segments drop, so a leading `./` or duplicated separators cannot split one
 * logical path into two display forms. A backslash is a filename byte, not a
 * separator (discovery passes `--path-separator /`), so it is preserved.
 * @param path - one path as ripgrep printed it.
 * @returns the normalized display path.
 */
export function normalizeDisplayPath(path: string): string {
  return path.split('/')
    .filter(segment => segment !== '' && segment !== '.')
    .join('/')
}

/**
 * Score one normalized display path: shallower paths and paths under
 * source-like or documentation-like directories rank higher, test- and
 * build-like directories rank lower, and project-manifest basenames get the
 * top boost, build/container and repository instruction files the next, and
 * toolchain configs a small boost. The score only orders; it never excludes.
 * @param path - normalized display path.
 * @returns the deterministic relevance score.
 */
export function scorePath(path: string): number {
  const segments = normalizeDisplayPath(path).split('/')
  /* v8 ignore next -- normalizeDisplayPath always yields at least one segment. */
  const basename = segments.at(-1) ?? ''
  let score = 0
  score -= Math.max(0, segments.length - 1) * DEPTH_PENALTY
  for (const segment of segments.slice(0, -1)) {
    const key = segment.toLowerCase()
    if (BOOST_DIRS.has(key)) score += DIR_BOOST
    if (PENALTY_DIRS.has(key)) score -= DIR_PENALTY
  }
  for (const [pattern, weight] of BASENAME_BOOSTS) {
    if (pattern.test(basename)) score += weight
  }
  return score
}

/**
 * Compare two display paths bytewise, locale-independently.
 * @param left - one display path.
 * @param right - the other display path.
 * @returns `-1`, `0`, or `1` as `left` sorts before, equal to, or after `right`.
 */
export function compareBytewise(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

/**
 * Rank discovered paths for rendering: score descending, then normalized
 * bytewise path ascending. The input order never leaks into the output, and
 * paths that normalize to one display form collapse to one entry.
 * @param paths - discovered paths in any order.
 * @returns the ranked normalized display paths.
 */
export function rankPaths(paths: readonly string[]): string[] {
  return [...new Set(paths.map(normalizeDisplayPath))]
    .sort((left, right) => {
      const scoreDelta = scorePath(right) - scorePath(left)
      if (scoreDelta !== 0) return scoreDelta
      return compareBytewise(left, right)
    })
}
