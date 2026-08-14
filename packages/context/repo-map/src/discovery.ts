/**
 * Spawn-backed workspace file listing through the packaged ripgrep binary.
 *
 * Discovery runs `rg --files --null --path-separator /` as an ordinary foreground spawn through the
 * subprocess seam — never a shell — so a sandboxed deployment confines it in
 * the same execution world as the model-facing search tools. The binary ships
 * inside the npm package, and no shell layer exists between the argv vector
 * and ripgrep. The caller owns deadlines: this module combines the caller
 * signal with its own timeout controller and classifies causes itself, the
 * same split the subprocess seam documents.
 *
 * @module @deepseek-ai/dsh-repo-map/discovery
 */

import type { SubprocessHandle, SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import type { SubprocessOutcome, SubprocessSpawnSpec } from '@deepseek-ai/dsh-subprocess'
import { RepoMapError } from './errors.ts'

/** Fixed terminate-escalation grace period for one listing spawn (ms). */
export const DISCOVERY_GRACE_MS = 3_000
/** Fixed cap in bytes on the retained stderr diagnostic tail. */
export const DISCOVERY_STDERR_MAX_BYTES = 64 * 1024

/** One workspace-listing request. */
export interface DiscoveryOptions {
  /** Working directory the listing resolves paths against. */
  cwd: string
  /** Ripgrep `-g '!<glob>'` exclusions. */
  exclude: readonly string[]
  /** Pass `--hidden` so ripgrep lists hidden entries (ignore rules still apply). */
  includeHidden: boolean
  /** Cap in bytes on the complete raw stdout this call will parse. */
  rawOutputMaxBytes: number
  /** Deadline in milliseconds for the complete spawn. */
  spawnTimeoutMs: number
  /** Caller cancellation; fires the terminate escalation on the process tree. */
  signal?: AbortSignal
}

let rgPathPromise: Promise<string> | undefined

/**
 * The packaged ripgrep binary path, resolved lazily once per process.
 *
 * `@vscode/ripgrep` resolves its platform package at module evaluation, so a
 * static import would turn a missing platform package into a failure of the
 * whole Loader composition. Resolving at the call boundary keeps that failure
 * at the first listing call.
 *
 * @returns the packaged binary's absolute path; the memoized promise rejects
 *   when the platform package cannot be resolved.
 */
export function resolveRgPath(): Promise<string> {
  rgPathPromise ??= import('@vscode/ripgrep').then(module => module.rgPath)
  return rgPathPromise
}

function stderrExcerpt(stderrText: string, truncated: boolean): string {
  const text = stderrText.trim()
  if (text.length === 0) return ''
  return truncated ? `${text} [stderr truncated]` : text
}

/**
 * Classify a nonzero-exit listing into the package error vocabulary. There is
 * no shell layer, so a launch failure rejects at spawn and never appears as an
 * exit code.
 * @param exitCode - the closed process's exit code.
 * @param stderrText - the retained stderr tail.
 * @param stderrTruncated - whether the subprocess seam dropped stderr bytes.
 * @returns the classified failure.
 */
export function classifyRunFailure(exitCode: number, stderrText: string, stderrTruncated: boolean): RepoMapError {
  const stderr = stderrExcerpt(stderrText, stderrTruncated)
  if (/error parsing glob/i.test(stderr)) {
    return new RepoMapError(`repo-map: an exclusion glob was rejected by ripgrep: ${stderr}`, 'REPO_MAP_FAILED')
  }
  return new RepoMapError(`repo-map: workspace listing failed (exit ${exitCode})${stderr.length > 0 ? `: ${stderr}` : ''}`, 'REPO_MAP_FAILED')
}

/**
 * Split complete raw stdout into workdir-relative file paths on the NUL bytes
 * ripgrep emits under `--null`, preserving every other byte of a name.
 * @param stdout - complete raw listing output.
 * @returns the parsed path list, without the empty entry the terminating NUL yields.
 */
export function parseFileList(stdout: string): string[] {
  return stdout.split('\0').filter(path => path.length > 0)
}

/**
 * List workspace files through the packaged ripgrep binary with a plain argv
 * vector and return the complete parsed path list.
 *
 * Exit semantics: exit 0 is success with results, exit 1 is success with zero
 * results (an empty list), anything else throws a {@link RepoMapError}. A
 * truncated stdout fails as `REPO_MAP_OUTPUT_OVERFLOW` instead of parsing a
 * silently-partial listing. `--no-config` is prepended so a host
 * `RIPGREP_CONFIG_PATH` cannot inject a preprocessor; `--null` makes path
 * boundaries unambiguous for names containing newlines or carriage returns,
 * and `--path-separator /` makes ripgrep print `/`-separated paths on every
 * platform so a literal backslash stays a filename byte.
 *
 * @param subprocess - the subprocess service the plugin resolved.
 * @param options - cwd, exclusions, caps, deadline, and caller signal.
 * @returns the complete workdir-relative path list, empty on zero results.
 */
export async function discoverPaths(
  subprocess: SubprocessRuntime,
  options: DiscoveryOptions,
): Promise<string[]> {
  if (options.signal?.aborted) {
    throw new RepoMapError('repo-map: workspace listing was aborted before completion (caller cancellation)', 'REPO_MAP_ABORTED')
  }
  const controller = new AbortController()
  let timedOut = false
  const onAbort = (): void => {
    controller.abort(options.signal?.reason)
  }
  if (options.signal !== undefined) options.signal.addEventListener('abort', onAbort, { once: true })
  // The deadline and the abort relay stay armed for the complete run, not just
  // the spawn: the seam escalates on the controller signal while `done` pends.
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort(new Error('repo-map listing deadline'))
  }, options.spawnTimeoutMs)
  let handle: SubprocessHandle
  let outcome: SubprocessOutcome
  try {
    const argv = [
      await resolveRgPath().catch((error: unknown) => {
        throw new RepoMapError('repo-map: could not resolve the packaged ripgrep binary', 'REPO_MAP_LAUNCH_FAILED', { cause: error })
      }),
      '--no-config',
      '--files',
      '--null',
      '--path-separator',
      '/',
      ...options.includeHidden ? ['--hidden'] : [],
      ...options.exclude.flatMap(glob => ['-g', `!${glob}`]),
    ]
    try {
      handle = subprocess.spawn({
        argv,
        cwd: options.cwd,
        stdio: {
          stdin: 'ignore',
          stdout: { maxBytes: options.rawOutputMaxBytes },
          stderr: { maxBytes: DISCOVERY_STDERR_MAX_BYTES },
        },
        graceMs: DISCOVERY_GRACE_MS,
        signal: controller.signal,
      } satisfies SubprocessSpawnSpec)
    } catch (error: unknown) {
      if (options.signal?.aborted) {
        throw new RepoMapError('repo-map: workspace listing was aborted before completion (caller cancellation)', 'REPO_MAP_ABORTED')
      }
      /* v8 ignore start -- the deadline fires only during `resolveRgPath`, a race fake timers cannot interleave. */
      // oxlint-disable-next-line typescript/no-unnecessary-condition
      if (timedOut) {
        throw new RepoMapError(`repo-map: workspace listing exceeded the ${options.spawnTimeoutMs}ms deadline`, 'REPO_MAP_TIMEOUT')
      }
      /* v8 ignore stop */
      throw new RepoMapError('repo-map: workspace listing could not start (ripgrep launch failed)', 'REPO_MAP_LAUNCH_FAILED', { cause: error })
    }
    try {
      outcome = await handle.done
    } catch (error: unknown) {
      // The seam rejects `done` only for spawn-level failures, which settle
      // before the deadline can fire; caller aborts surface as killed outcomes
      // instead, so no abort or deadline re-classification happens here.
      throw new RepoMapError('repo-map: workspace listing could not start (ripgrep launch failed)', 'REPO_MAP_LAUNCH_FAILED', { cause: error })
    }
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', onAbort)
  }
  if (options.signal?.aborted) {
    throw new RepoMapError('repo-map: workspace listing was aborted before completion (caller cancellation)', 'REPO_MAP_ABORTED')
  }
  // oxlint-disable-next-line typescript/no-unnecessary-condition
  if (timedOut) {
    throw new RepoMapError(`repo-map: workspace listing exceeded the ${options.spawnTimeoutMs}ms deadline`, 'REPO_MAP_TIMEOUT')
  }
  const stdout = handle.collected.stdout?.readFrom(0)
  const stderr = handle.collected.stderr?.readFrom(0)
  if (stdout === undefined || stderr === undefined) {
    throw new RepoMapError('repo-map: workspace listing produced no collected output streams', 'REPO_MAP_FAILED')
  }
  if (outcome.signal !== null || outcome.exitCode === null) {
    throw new RepoMapError(`repo-map: workspace listing was killed by signal ${outcome.signal ?? '(unknown)'}`, 'REPO_MAP_FAILED')
  }
  if (outcome.exitCode !== 0 && outcome.exitCode !== 1) {
    throw classifyRunFailure(outcome.exitCode, stderr.text, stderr.lossy)
  }
  if (stdout.lossy) {
    throw new RepoMapError(
      `repo-map: workspace listing produced more raw output than the ${options.rawOutputMaxBytes}-byte cap`,
      'REPO_MAP_OUTPUT_OVERFLOW',
    )
  }
  return outcome.exitCode === 1 ? [] : parseFileList(stdout.text)
}
