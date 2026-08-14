# @deepseek-ai/dsh-repo-map

English | [中文](README.zh.md)

A workspace-layout context plugin: it computes one deterministic, token-budgeted file listing per agent at the first admitted request and folds it into that request as a `snapshot`-form context message with source kind `repo-map`. Discovery runs the packaged ripgrep binary (`@vscode/ripgrep`) through the subprocess seam — the same execution world as the model-facing search tools — so sandboxed deployments confine it like any tool spawn. The design rationale is the [repo-map Agent Note](../../../.agents/notes/implemented/feature/2026-08-14-repo-map-workspace-snapshot.md).

## Config

| Key | Type | Default | Meaning |
|---|---|---|---|
| `enabled` | boolean | `true` | Mount the plugin; false leaves the workspace map disabled. |
| `maxTokens` | positive integer | `1000` | Heuristic token budget for the complete injected map message, priced with `ctx.tokenMeter.estimateMessage`. |
| `exclude` | string[] | `[]` | Ripgrep `-g '!<glob>'` exclusions on top of ripgrep's default ignore rules. |
| `includeHidden` | boolean | `false` | Pass `--hidden` so ripgrep lists hidden entries (ignore rules still apply). |
| `spawnTimeoutMs` | positive integer | `30000` | Deadline for one file-listing spawn in milliseconds. |
| `rawOutputMaxBytes` | positive integer | `5000000` | Cap in bytes on the complete raw `rg --files` stdout. |

## Behavior

- **Discovery** spawns `rg --no-config --files --null --path-separator /` in the session cwd with a plain argv vector (no shell layer) and parses the complete NUL-delimited stdout; exit 1 means an empty listing, truncated output and other failures throw the package's `RepoMapError` codes (`REPO_MAP_ABORTED`, `REPO_MAP_TIMEOUT`, `REPO_MAP_FAILED`, `REPO_MAP_LAUNCH_FAILED`, `REPO_MAP_OUTPUT_OVERFLOW`).
- **Ranking** scores normalized display paths with config-free heuristics — project-manifest basenames across mainstream ecosystems (`package.json`, `pyproject.toml`, `Cargo.toml`, `go.mod`, `pom.xml`, `build.gradle`, `composer.json`, `Gemfile`, `Package.swift`, `mix.exs`, `pubspec.yaml`, `setup.py`, …) get the top boost, build/container instruction files (`Dockerfile`, `Makefile`, `CMakeLists.txt`) and repository instructions (`README`, `LICENSE`, `AGENTS.md`, `CLAUDE.md`) the next, toolchain configs (`tsconfig*.json`) a small boost (full table in `ranking.ts`); source-like directories (`src`, `lib`, `packages`, `docs`, …) boost, test/build directories penalize, depth penalizes — then breaks ties bytewise. Input order never leaks into output, and duplicate display paths collapse.
- **Budgeting** renders entries in rank order while the complete message stays within `maxTokens` under the token meter's fixed heuristic; the footer reports the omission count, and an unaffordable header injects nothing.
- **Injection** happens once per agent before its first admitted request; rejected or empty first entries keep the map pending in the inbox, and a map already durable on the conversation surface is never folded twice.
- **Failure semantics** keep the turn alive: a missing subprocess backend, an empty listing, a discovery failure, cancellation, or an unaffordable budget injects nothing and logs a warning.

## Composition

`dsh-repo-map` requires `ctx.tokenMeter` and reads `ctx.subprocess` opportunistically (a missing backend disables the map with one warning per process):

```yaml
- name: '@deepseek-ai/dsh-subprocess-local'
- name: '@deepseek-ai/dsh-token-meter'
- name: '@deepseek-ai/dsh-repo-map'
  config:
    maxTokens: 1000
```

## Model Experience

### Workspace layout snapshot (request context)

#### What the model sees

One injected `user/message` after the claimed user batch, whose source is `{ kind: 'repo-map', form: 'snapshot', sections: [{ name: 'repo-map', text }] }`. The section text is the ranked, budgeted listing; the omission footer appears only when the budget cut entries, and an empty workspace or an unaffordable budget injects no message at all.

##### Verbatim template

```markdown
Workspace layout snapshot (most relevant first):
<ranked display paths, one per line, highest relevance first>
... and N more files omitted (token budget).
```

#### Token effect

Bounded: the complete injected message stays within `maxTokens` under `ctx.tokenMeter.estimateMessage`, and later requests re-derive the same message from the durable log without appending a second copy.

#### KV Cache effect

Append-only after the existing reusable prefix: the map enters once per agent after the claimed batch, and its position and content are stable across steps, so provider-side prefix caching keeps reuse.

## Known Limitations and Deferred Work

- **Session-start snapshot only** — the map never refreshes mid-session; workspace changes become visible in the next session.
- **Path ranking is heuristic, not semantic** — no symbol extraction or tree-sitter parsing; a symbol-aware scorer can replace the ranking module later.
- **Curated manifest vocabulary** — the basename table covers mainstream project manifests and build/container files, not every ecosystem, and lockfiles and dependency-pin files (`package-lock.json`, `Cargo.lock`, `go.sum`, `requirements.txt`, …) get no boost.
- **No retrieval-quality evaluation yet** — the map improves navigation cost but its contribution to repository-level task success is unmeasured; an embeddings index would need that measurement first.
- **Line-oriented map text** — a filename containing a newline parses as one ranked entry but renders across a line break in the map text.
