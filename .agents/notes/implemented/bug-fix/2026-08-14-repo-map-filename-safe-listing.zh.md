# Agent Note: 工作区地图的 NUL 安全文件列举

Status: implemented

[English](2026-08-14-repo-map-filename-safe-listing.md) | 中文

## Problem

发现阶段通过按换行切分 `rg --files` 的 stdout、并剥掉每行行尾的回车来解析路径。ripgrep 默认每行打印一个路径，因此只有当文件名不含换行、不以回车结尾、且（经排序的显示规范化）不含字面反斜杠时，这种解析才安全。Unix 与 macOS 允许这三种字节出现在文件名里（仅 `/` 与 NUL 是保留字节）。失效形态都是静默损坏：含换行的名字被切成两条伪路径、以回车结尾的名字丢失最后一个字节、`normalizeDisplayPath` 的反斜杠转 `/` 改写把 `a\b.ts` 变成 `a/b.ts`，与另一个真实文件相撞。

## Decision

- `discoverPaths` 在 argv 中追加 `--null` 与 `--path-separator /`，`parseFileLines` 改名为 `parseFileList`，改为按 NUL 切分、不做换行或回车处理。NUL 是文件名不可能包含的唯一字节，因此是无歧义的路径分隔符。`--path-separator /` 让 ripgrep 在所有平台都以 `/` 分隔打印路径，排序模块不再猜测反斜杠是分隔符。
- `normalizeDisplayPath` 只丢弃空段与 `.` 段；反斜杠现在是文件名字节，原样保留。`rawOutputMaxBytes`/`lossy` 语义不变：NUL 占一字节，lossy 捕获仍在解析前响亮地以 `REPO_MAP_OUTPUT_OVERFLOW` 失败，因此被截断的尾路径永远不会被产出。

## Alternatives considered

- **按平台区分的反斜杠转 `/` 规范化。** 拒绝。它把 `process.platform` 重新引入纯的、确定性函数，并破坏 macOS/Linux 测试矩阵；`--path-separator /` 把这件事交还给 ripgrep。
- **保留反斜杠转 `/` 改写、接受 `a\b.ts` 被改坏。** 拒绝。它把两个不同的文件静默折叠为一个显示形态。
- **继续按换行解析。** 拒绝。它根本无法表示含换行的名字。

## Consequences

- 含换行、回车或反斜杠的文件名在发现、排序与显示中逐字节原样往返。
- 文件名中的换行在按行显示的地图文本里仍会跨行渲染（解析正确、显示有歧义）；已写入包 README 的 Known Limitations。
- 公开导出 `parseFileLines` 改名为 `parseFileList`；包外没有在仓库内的消费方。

## Testing

- 单元：`parseFileList` 的 NUL 切分与控制字符/反斜杠保留；argv 断言钉住 `--null --path-separator /`；`normalizeDisplayPath` 与 `rankPaths` 钉住反斜杠保留与不折叠。
- 真实：`discovery-real.spec.ts` 创建 `weird\nname.ts`、`tail\r.ts` 与 `back\slash.ts`，断言真实 ripgrep 二进制把三者逐字节原样返回。
- 快照：无头 fixture 新增 `back\slash.ts`，把反斜杠保留钉进组装级 Loader。

## Related

- [Deterministic budgeted workspace-map context plugin](../feature/2026-08-14-repo-map-workspace-snapshot.md)
- [Multilingual project-manifest ranking](2026-08-14-repo-map-multilingual-manifest-ranking.md)
