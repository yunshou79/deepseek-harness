# Agent Note: Deterministic budgeted workspace-map context plugin

Status: implemented

English | [中文](2026-08-14-repo-map-workspace-snapshot.zh.md)

## Problem

The model-facing context a dsh agent sees is assembled per request from the session log, workspace instruction files, and tool calls. Before this change, the model learned the *layout* of the workspace only by spending its own tool-call round trips on `glob`, `grep`, and LSP navigation — the same probes every session repeats, at full latency and token cost, with no budget and no deterministic ordering. Retrieval quality depended entirely on which probes the model happened to choose. Closed-source assistants (Cursor, Copilot, Windsurf) ship proactive repository indexing as table stakes; the open-source equivalent with the best cost-to-value ratio is Aider's deterministic, token-budgeted repository map.

## Decision

A new context-group package, [`@deepseek-ai/dsh-repo-map`](../../../../packages/context/repo-map/README.md), injects a **workspace-layout snapshot** as model-visible context:

- **Discovery is spawn-backed, not a filesystem contract.** `rg --files` runs the packaged ripgrep binary through the subprocess seam — the same execution world as the model-facing `glob`/`grep` tools — so sandboxed deployments confine it identically, `.gitignore` semantics come from ripgrep, and the `fs` provider contract stays free of a listing operation.
- **Ranking is deterministic and heuristic.** Pure path scoring (manifest and instruction basenames boost, source-like directories boost, test/build directories penalize, depth penalizes) with bytewise tie-breaking; input order never leaks into output, and duplicate display paths collapse.
- **Rendering is budgeted.** Entries enter in rank order while the complete message stays within `maxTokens` under the token-meter heuristic; an omission footer reports the dropped count, and an unaffordable header injects nothing.
- **Injection is once per agent.** The plugin folds the map into the first admitted request after the claimed batch (a `snapshot`-form `user/message` with source kind `repo-map` and one `repo-map` section), keeps it pending in the inbox through rejected or empty first entries, and suppresses duplicates once the map is durable on the conversation surface.
- **Failure is silent to the model.** A missing subprocess backend, an empty listing, a discovery failure, cancellation, or an unaffordable budget injects nothing and logs a warning; the turn proceeds.

## Alternatives considered

### Why not an embeddings index?

Continue-style local embeddings plus reranking solve "find semantically similar code", not "where does this code live". A vector index needs an embedding model, an index store, incremental invalidation, and a rerank stage before it outperforms a budgeted file listing for navigation — and the retrieval-quality measurement that would justify that investment does not exist yet.

### Why not tree-sitter symbol extraction (Aider's full repo map)?

Symbol-aware ranking is the next increment, not the first one. A path-only map needs no language-grammar dependency, works for every file type uniformly, and still removes the repeated `glob`/`grep` round trips that dominate discovery cost. The ranking module is a pure function, so a symbol-aware scorer can replace it without touching discovery, rendering, or injection.

### Why not extend the `fs` provider contract with directory listing?

The `tool-fs-search` precedent deliberately keeps discovery out of the filesystem seam: search is a process-backed ripgrep workflow so filesystem backends (sandboxed, remote, project-scoped) stay free of a universal listing contract. The map inherits that boundary by spawning through `ctx.subprocess`.

### Why inject only once per agent?

A continuously refreshed map would re-render model-visible text mid-session, invalidating the KV-cache prefix and competing with workspace instructions for the model's attention. One session-start snapshot matches how agents actually consume layout information; refresh is recorded as deferred work below.

## Consequences

- **The request prefix stays stable.** The map is appended once per agent and re-derived verbatim from the durable log on later requests, so DeepSeek's provider-side prefix caching keeps reuse across steps.
- **Discovery cost is one bounded spawn per agent.** `spawnTimeoutMs`, `rawOutputMaxBytes`, and the omission budget bound it; failures degrade to no map rather than a broken turn.
- **The map is model-visible, so it is logged.** The `repo-map` source kind joins `MessageSourceMap`, the `snapshot` form carries the rendered section, and replay/snapshots pin it like any other context.
- **It stays opt-in.** The package ships outside the default bundles; a deployment mounts it beside `dsh-token-meter` and a subprocess backend in `cordis.yml`. The keyless headless snapshot scenario pins the assembled map byte-for-byte.

## Deferred

- Mid-session refresh on workspace changes (file watcher or tool-touch driven).
- Symbol-aware ranking (tree-sitter) behind the same ranking module.
- A retrieval-quality evaluation over the repository-level task corpus that would justify embeddings.

## Related

- [Multilingual project-manifest ranking](../bug-fix/2026-08-14-repo-map-multilingual-manifest-ranking.md) extends the basename vocabulary beyond the JavaScript ecosystem.
- [NUL-safe workspace file listing](../bug-fix/2026-08-14-repo-map-filename-safe-listing.md) makes discovery parse NUL-delimited, `/`-separated paths so no filename byte is corrupted.
