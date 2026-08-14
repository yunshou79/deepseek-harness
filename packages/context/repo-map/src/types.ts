/**
 * Durable producer facts for one workspace-layout snapshot.
 * @module @deepseek-ai/dsh-repo-map/types
 */

import type { ContextSnapshotSection } from '@deepseek-ai/dsh-llm'

/**
 * Source facts for a repo-map message: a `snapshot`-form context carrying one
 * section named `repo-map` whose text is the rendered map. The form's
 * supersede semantics make a later snapshot from the same producer replace an
 * earlier one, though the plugin emits at most one snapshot per agent.
 */
export interface RepoMapSource {
  kind: 'repo-map'
  form: 'snapshot'
  sections: readonly ContextSnapshotSection[]
}

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'repo-map': RepoMapSource
  }
}
