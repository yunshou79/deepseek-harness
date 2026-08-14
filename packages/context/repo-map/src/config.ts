/**
 * Configuration normalization for the workspace-layout snapshot.
 * @module @deepseek-ai/dsh-repo-map/config
 */

import z from '@deepseek-ai/schemastery'

/** Default heuristic token budget for one rendered workspace map. */
export const DEFAULT_MAX_TOKENS = 1000
/** Default deadline for one file-listing spawn in milliseconds. */
export const DEFAULT_SPAWN_TIMEOUT_MS = 30_000
/** Default cap in bytes on the complete raw `rg --files` stdout. */
export const DEFAULT_RAW_OUTPUT_MAX_BYTES = 5_000_000

/** User-facing workspace-map configuration. */
export interface Config {
  /** Mount the plugin; false leaves the workspace map disabled. */
  enabled?: boolean
  /** Heuristic token budget for the complete injected map message. */
  maxTokens?: number
  /** Ripgrep `-g '!<glob>'` exclusions on top of ripgrep's default ignore rules. */
  exclude?: string[]
  /** Include hidden files and directories (ignore rules still apply). */
  includeHidden?: boolean
  /** Deadline for one file-listing spawn in milliseconds. */
  spawnTimeoutMs?: number
  /** Cap in bytes on the complete raw `rg --files` stdout. */
  rawOutputMaxBytes?: number
}

/** Normalized workspace-map configuration. */
export interface ResolvedConfig {
  enabled: boolean
  maxTokens: number
  exclude: string[]
  includeHidden: boolean
  spawnTimeoutMs: number
  rawOutputMaxBytes: number
}

export const Config: z<Config> = z.object({
  enabled: z.boolean().default(true),
  maxTokens: z.number().step(1).min(1).default(DEFAULT_MAX_TOKENS),
  exclude: z.array(z.string()).default([]),
  includeHidden: z.boolean().default(false),
  spawnTimeoutMs: z.number().step(1).min(1).default(DEFAULT_SPAWN_TIMEOUT_MS),
  rawOutputMaxBytes: z.number().step(1).min(1).default(DEFAULT_RAW_OUTPUT_MAX_BYTES),
})

/**
 * Resolve defaults and copy the exclusion list.
 * @param config - user-facing plugin configuration.
 * @returns normalized runtime configuration.
 */
export function resolveConfig(config: Config): ResolvedConfig {
  return {
    enabled: config.enabled ?? true,
    maxTokens: config.maxTokens ?? DEFAULT_MAX_TOKENS,
    exclude: [...(config.exclude ?? [])],
    includeHidden: config.includeHidden ?? false,
    spawnTimeoutMs: config.spawnTimeoutMs ?? DEFAULT_SPAWN_TIMEOUT_MS,
    rawOutputMaxBytes: config.rawOutputMaxBytes ?? DEFAULT_RAW_OUTPUT_MAX_BYTES,
  }
}
