# @deepseek-ai/dsh-repo-map

[English](README.md) | 中文

工作区布局上下文插件：在每个代理首个被接纳请求时，计算一份确定性、token 预算化的工作区文件清单，并以来源 kind 为 `repo-map` 的 `snapshot` 形态上下文消息折入该请求。发现通过 subprocess 缝运行打包的 ripgrep 二进制（`@vscode/ripgrep`）——与模型可见的搜索工具同一执行世界——因此沙箱部署对其施加与工具派生相同的约束。设计理由见 [repo-map Agent Note](../../../.agents/notes/implemented/feature/2026-08-14-repo-map-workspace-snapshot.md)。

## Config

| 键 | 类型 | 默认 | 含义 |
|---|---|---|---|
| `enabled` | boolean | `true` | 挂载插件；false 时禁用工作区地图。 |
| `maxTokens` | 正整数 | `1000` | 完整注入地图消息的启发式 token 预算，以 `ctx.tokenMeter.estimateMessage` 计价。 |
| `exclude` | string[] | `[]` | 在 ripgrep 默认忽略规则之上追加的 `-g '!<glob>'` 排除项。 |
| `includeHidden` | boolean | `false` | 传 `--hidden` 使 ripgrep 列举隐藏条目（忽略规则仍然生效）。 |
| `spawnTimeoutMs` | 正整数 | `30000` | 单次文件列举派生的毫秒期限。 |
| `rawOutputMaxBytes` | 正整数 | `5000000` | 完整原始 `rg --files` stdout 的字节上限。 |

## Behavior

- **发现**在会话 cwd 以裸 argv 向量（无 shell 层）派生 `rg --no-config --files --null --path-separator /` 并解析完整 NUL 分隔的 stdout；退出码 1 表示空列举，输出截断与其他失败抛出本包的 `RepoMapError` 错误码（`REPO_MAP_ABORTED`、`REPO_MAP_TIMEOUT`、`REPO_MAP_FAILED`、`REPO_MAP_LAUNCH_FAILED`、`REPO_MAP_OUTPUT_OVERFLOW`）。
- **排序**以无配置启发式给规范化显示路径评分——跨主流生态的项目清单基名（`package.json`、`pyproject.toml`、`Cargo.toml`、`go.mod`、`pom.xml`、`build.gradle`、`composer.json`、`Gemfile`、`Package.swift`、`mix.exs`、`pubspec.yaml`、`setup.py` 等）获最高加分，构建/容器指令文件（`Dockerfile`、`Makefile`、`CMakeLists.txt`）与仓库指令（`README`、`LICENSE`、`AGENTS.md`、`CLAUDE.md`）次之，工具链配置（`tsconfig*.json`）小幅加分（完整表见 `ranking.ts`）；源码类目录（`src`、`lib`、`packages`、`docs` 等）加分，测试/构建目录扣分，深度扣分——同分按字节序决胜。输入顺序永不泄漏到输出，重复显示路径折叠为一条。
- **预算**按排名顺序渲染条目，直到完整消息在 token meter 固定启发式下不超过 `maxTokens`；页脚报告省略数量，页眉放不下时不注入任何内容。
- **注入**每个代理在首个被接纳请求前仅发生一次；被拒绝或为空的条目让地图暂存于收件箱，已在会话面上持久化的地图绝不折叠第二次。
- **失败语义**保证回合存活：缺少 subprocess 后端、空列举、发现失败、取消或预算不足时，不注入任何内容并记录警告。

## Composition

`dsh-repo-map` 要求 `ctx.tokenMeter`，机会式读取 `ctx.subprocess`（缺少后端时以每进程一次警告禁用地图）：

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

在被认领的用户批次之后注入一条 `user/message`，其来源为 `{ kind: 'repo-map', form: 'snapshot', sections: [{ name: 'repo-map', text }] }`。分节文本是排序且预算化后的清单；省略页脚仅在预算裁剪条目时出现，空工作区或预算放不下时完全不注入消息。

##### Verbatim template

```markdown
Workspace layout snapshot (most relevant first):
<ranked display paths, one per line, highest relevance first>
... and N more files omitted (token budget).
```

#### Token effect

有界：完整注入消息在 `ctx.tokenMeter.estimateMessage` 计价下不超过 `maxTokens`，后续请求从持久日志重派生同一消息，不再追加第二份。

#### KV Cache effect

在既有可复用前缀之后追加：地图每个代理仅进入一次、位于被认领批次之后，其位置与内容跨步稳定，因此提供方侧前缀缓存持续复用。

## Known Limitations and Deferred Work

- **仅会话起点快照**——地图不会在会话中刷新；工作区变化在下个会话才可见。
- **路径排序是启发式而非语义**——无符号抽取或 tree-sitter 解析；符号感知评分器日后可替换排序模块。
- **词表为人工维护**——基名表覆盖主流生态的项目清单与构建/容器文件，不覆盖每个生态，锁文件与依赖锁定文件（`package-lock.json`、`Cargo.lock`、`go.sum`、`requirements.txt` 等）不加分。
- **尚无检索质量评测**——地图降低导航成本，但其对仓库级任务成功率的贡献未度量；embedding 索引需要先有这项度量。
- **按行显示的地图文本**——含换行的文件名会解析为一条排名条目，但在地图文本中跨行渲染。
