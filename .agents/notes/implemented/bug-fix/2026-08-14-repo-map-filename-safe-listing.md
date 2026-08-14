# Agent Note: NUL-safe workspace file listing for the repo map

Status: implemented

English | [中文](2026-08-14-repo-map-filename-safe-listing.zh.md)

## Problem

Discovery parsed `rg --files` stdout by splitting on newline and stripping a trailing carriage return from each line. ripgrep prints one path per line by default, so that parse is safe only when no filename contains a newline, ends in a carriage return, or — through ranking's display normalization — a literal backslash. Unix and macOS allow all three bytes in filenames (only `/` and NUL are reserved). The failure modes were silent corruption: a newline name split into two bogus paths, a carriage-return-suffixed name lost its final byte, and `normalizeDisplayPath`'s backslash-to-`/` rewrite turned `a\b.ts` into `a/b.ts`, colliding with a distinct file.

## Decision

- `discoverPaths` appends `--null` and `--path-separator /` to the argv, and `parseFileLines` becomes `parseFileList`, splitting on NUL with no newline or carriage-return handling. NUL is the one byte no filename can contain, so it is an unambiguous path delimiter. `--path-separator /` makes ripgrep print `/`-separated paths on every platform, so the ranking module no longer guesses that a backslash is a separator.
- `normalizeDisplayPath` drops only empty and `.` segments; a backslash is now a filename byte, preserved verbatim. The `rawOutputMaxBytes`/`lossy` semantics are unchanged: NUL is one byte, and a lossy capture still fails loud as `REPO_MAP_OUTPUT_OVERFLOW` before any parse, so a truncated trailing path is never emitted.

## Alternatives considered

- **Platform-aware backslash-to-`/` normalization.** Rejected. It reintroduces `process.platform` into a pure, deterministic function and breaks the macOS/Linux test matrix; `--path-separator /` moves the concern to ripgrep, where it belongs.
- **Keep the backslash-to-`/` rewrite and accept `a\b.ts` mangling.** Rejected. It silently collapses two distinct files into one display form.
- **Continue newline parsing.** Rejected. It cannot represent a newline-containing name at all.

## Consequences

- Filenames containing a newline, a carriage return, or a backslash round-trip verbatim through discovery, ranking, and display.
- A newline inside a filename still renders across a line break in the line-oriented map text (parsed correctly, displayed ambiguously); recorded in the package README's Known Limitations.
- The public export `parseFileLines` is renamed `parseFileList`; there are no in-repo consumers outside the package.

## Testing

- Unit: `parseFileList` NUL splitting and control-character/backslash preservation; the argv assertion pins `--null --path-separator /`; `normalizeDisplayPath` and `rankPaths` pin backslash preservation and non-collapse.
- Real: `discovery-real.spec.ts` creates `weird\nname.ts`, `tail\r.ts`, and `back\slash.ts` and asserts the real ripgrep binary round-trips all three verbatim.
- Snapshot: the headless fixture adds `back\slash.ts` to pin backslash preservation through the assembled Loader.

## Related

- [Deterministic budgeted workspace-map context plugin](../feature/2026-08-14-repo-map-workspace-snapshot.md)
- [Multilingual project-manifest ranking](2026-08-14-repo-map-multilingual-manifest-ranking.md)
