/**
 * Package-owned discovery failure vocabulary.
 * @module @deepseek-ai/dsh-repo-map/errors
 */

import { HarnessError } from '@deepseek-ai/dsh-llm'

/**
 * Stable, machine-routable codes for workspace-listing failures:
 * `REPO_MAP_LAUNCH_FAILED` — the spawn could not start or its outcome
 * rejected; `REPO_MAP_TIMEOUT` — the configured listing deadline fired;
 * `REPO_MAP_ABORTED` — caller cancellation cut the listing short;
 * `REPO_MAP_FAILED` — a nonzero exit or signal kill; and
 * `REPO_MAP_OUTPUT_OVERFLOW` — raw output exceeded the configured cap.
 */
export type RepoMapErrorCode =
  | 'REPO_MAP_LAUNCH_FAILED'
  | 'REPO_MAP_TIMEOUT'
  | 'REPO_MAP_ABORTED'
  | 'REPO_MAP_FAILED'
  | 'REPO_MAP_OUTPUT_OVERFLOW'

/** Typed workspace-listing failure chaining the original rejection as `cause`. */
export class RepoMapError extends HarnessError {
  override readonly code: RepoMapErrorCode

  constructor(message: string, code: RepoMapErrorCode, options?: ErrorOptions) {
    super(message, code, options)
    this.code = code
  }
}

/**
 * Coerce an unknown rejection into a loggable message.
 * @param error - a thrown value of unknown type.
 * @returns the error's message, or the string form of a non-Error throw.
 */
export function describeFailure(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
