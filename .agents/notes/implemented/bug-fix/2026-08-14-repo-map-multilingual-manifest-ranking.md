# Agent Note: Multilingual project-manifest ranking for the workspace map

Status: implemented

English | [中文](2026-08-14-repo-map-multilingual-manifest-ranking.zh.md)

## Problem

The workspace map's basename boosts favored the ecosystem the scorer was developed against. `scorePath` boosted `package.json` (+8) and `tsconfig*.json` (+3) but nothing else, so in a non-JavaScript subproject the project manifest ranked *below* its own source files — the opposite of the JavaScript case. Measured with the shipped function on real repository paths:

| Path | Score | Same-project src file | Score |
|---|---|---|---|
| `package.json` | 8 | `src/index.ts` | 2 |
| `python/sdk/pyproject.toml` | −2 | `python/sdk/src/dsh/__init__.py` | −1 |
| `native/landlock-run/Cargo.toml` | −2 | `native/landlock-run/src/lib.rs` | 0 |
| `go.mod`, `pom.xml`, `build.gradle`, `CMakeLists.txt`, `Makefile`, `Dockerfile` | 0 | — | — |

The Python pair is real in this repository (`python/sdk/pyproject.toml` and its `src/dsh/` tree); the Rust pair shows the same shape for any unlisted manifest. A manifest is the model's first navigation landmark for a subproject, so ranking it below its own sources misleads the model about where a project's identity lives.

## Decision

`BASENAME_BOOSTS` in `packages/context/repo-map/src/ranking.ts` becomes a documented, tiered table. Project manifests across mainstream ecosystems join `package.json` at +8 (`pyproject.toml`, `setup.py`, `Cargo.toml`, `go.mod`, `pom.xml`, `build.gradle`, `build.gradle.kts`, `composer.json`, `Gemfile`, `Package.swift`, `mix.exs`, `pubspec.yaml`); build and container instruction files join the repository-instruction tier at +6 (`Dockerfile`, `Makefile`, `CMakeLists.txt`); toolchain configs stay at +3 (`tsconfig*.json`). Entries match case-insensitively, following the `README`/`LICENSE` precedent.

The mechanism is unchanged: ranking stays a pure, config-free, deterministic function of one normalized path with bytewise tie-breaking. `scorePath`, `rankPaths`, `normalizeDisplayPath`, and `compareBytewise` keep their signatures and exports; discovery, rendering, injection, and the `Config` surface are untouched. A JavaScript-only workspace produces the byte-identical ordering it produced before, because none of the new patterns match there.

## Alternatives considered

**Detect present manifest types from the discovered set and boost only those.** Rejected. It makes `rankPaths` two-pass and breaks the one-path purity that makes the scorer swappable, and it cannot distinguish a stray non-owner manifest (a vendored `Cargo.toml` implies `Cargo.toml` present) — the static table's only real-world failure mode. In a single-language workspace the absent types never appear, so detection is a no-op there.

**Add an ecosystem or manifest-boost `Config` knob.** Rejected. The map is deliberately config-free so the same workspace orders identically on every run and platform, and no user evidence demands per-repo tuning; the defect is fixed by a better table, not a new knob.

**Give every new basename the uniform +8.** Rejected. Build and container instruction files describe how to build or run, not what the project is; reusing the shipped 8/6/3 weights keeps the vocabulary symmetric with the existing tiers.

**Keep the JavaScript-only table.** Rejected after measuring the inversion on real paths. The curated-manifest approach is established prior art: Aider's repository map ranks root files with a priority list covering the same mainstream manifests ([repository-map pattern](https://raw.githubusercontent.com/agentpatterns-ai/website/refs/heads/main/context-engineering/repository-map-pattern.md), [Aider repository mapping](https://deepwiki.com/Aider-AI/aider/4.1-repository-mapping-system)).

## Consequences

The priority inversion is eliminated for every covered ecosystem: `python/sdk/pyproject.toml` (+6) now ranks above `python/sdk/src/dsh/__init__.py` (−1), and an equivalent Rust layout ranks `Cargo.toml` above `src/lib.rs`. JavaScript/TypeScript workspaces are unaffected byte-for-byte, and determinism, purity, and the config-free contract are preserved.

The vocabulary is a curated list, not a parser: lockfiles and dependency-pin files (`package-lock.json`, `Cargo.lock`, `go.sum`, `requirements.txt`) and manifests of unlisted ecosystems deliberately get no boost, recorded in the package README's Known Limitations. Model-visible ordering changes for non-JavaScript workspaces, so the keyless headless snapshot scenario now seeds a Python manifest and pins it above its own src file.

## Testing

Unit tests pin each manifest tier as a (manifest, its src file) pair, the build-instruction tier against source files and toolchain configs, case-insensitive matching of the new basenames, and a mixed-ecosystem `rankPaths` ordering. The assembled headless snapshot extends its fixture with `pyproject.toml` and `src/dsh/__init__.py` and asserts the manifest outranks the src file while `package.json` keeps the bytewise lead. The pre-existing JavaScript-ordering assertions pass unchanged.
