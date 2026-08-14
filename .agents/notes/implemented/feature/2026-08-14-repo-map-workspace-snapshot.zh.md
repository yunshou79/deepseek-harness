# Agent Note: 确定性预算化工作区地图上下文插件

Status: implemented

[English](2026-08-14-repo-map-workspace-snapshot.md) | 中文

## Problem

dsh 代理可见的模型上下文按请求从会话日志、工作区指令文件和工具调用中组装。在本变更之前，模型只能靠自己的工具调用往返（`glob`、`grep`、LSP 导航）来了解工作区的**布局**——每个会话都重复同样的探测，付出完整延迟与 token 成本，没有预算，也没有确定性顺序。检索质量完全取决于模型恰好选择了哪些探测。闭源助手（Cursor、Copilot、Windsurf）把主动式仓库索引当作标配；开源阵营中性价比最高的是 Aider 的确定性、token 预算化仓库地图。

## Decision

新增 context 组包 [`@deepseek-ai/dsh-repo-map`](../../../../packages/context/repo-map/README.md)，以模型可见上下文的形式注入**工作区布局快照**：

- **发现走子进程，不扩文件系统契约。** `rg --files` 通过 subprocess 缝运行打包的 ripgrep 二进制——与模型可见的 `glob`/`grep` 工具同一执行世界——因此沙箱部署对其施加相同的约束，`.gitignore` 语义来自 ripgrep，`fs` 提供者契约无需目录列举操作。
- **排序确定且基于启发式。** 纯路径评分（清单与指令文件基名加分、源码类目录加分、测试/构建类目录扣分、深度扣分），同分按字节序决胜；输入顺序永不泄漏到输出，重复显示路径折叠为一条。
- **渲染受预算约束。** 条目按排名顺序进入，直到完整消息在 token-meter 启发式下不超过 `maxTokens`；省略页脚报告被丢弃的数量，页眉都放不下时则不注入任何内容。
- **每个代理只注入一次。** 插件在首个被接纳请求中将地图折入已认领批次之后（`snapshot` 形态的 `user/message`，来源 kind 为 `repo-map`，含一个 `repo-map` 分节）；在首个条目被拒绝或为空时把地图暂存在收件箱；一旦地图已持久化在会话面上，便抑制重复注入。
- **失败对模型静默。** 缺少 subprocess 后端、空列举、发现失败、取消或预算不足时，不注入任何内容并记录警告；回合照常继续。

## Alternatives considered

### Why not an embeddings index?

Continue 式本地 embedding 加重排解决的是"找语义相似的代码"，而不是"代码在哪里"。向量索引需要 embedding 模型、索引存储、增量失效和重排阶段，其导航收益才能超过一份预算化文件清单——而支撑这笔投入的检索质量评测尚不存在。

### Why not tree-sitter 符号抽取（Aider 完整仓库地图）？

符号感知排序是下一步增量，而不是第一步。纯路径地图无需语言语法依赖，对所有文件类型一视同仁，并且已经消除了支配发现成本的一轮轮 `glob`/`grep` 往返。排序模块是纯函数，符号感知评分器可以替换它而不触碰发现、渲染或注入。

### Why not 扩展 `fs` 提供者契约加目录列举？

`tool-fs-search` 先例刻意把发现挡在文件系统缝之外：搜索是进程背书的 ripgrep 工作流，让文件系统后端（沙箱、远程、项目域）不必背负通用列举契约。地图通过 `ctx.subprocess` 派生，继承了同一边界。

### Why 每个代理只注入一次？

持续刷新的地图会在会话中途重写模型可见文本，击穿 KV-cache 前缀，并与工作区指令争夺模型注意力。会话起点的一次快照符合代理实际消费布局信息的方式；刷新已记为下方延期项。

## Consequences

- **请求前缀保持稳定。** 地图每个代理只追加一次，后续请求从持久日志逐字重派生，DeepSeek 的提供方侧前缀缓存在各步之间持续复用。
- **发现成本是每个代理一次有界派生。** `spawnTimeoutMs`、`rawOutputMaxBytes` 与省略预算约束它；失败降级为无地图，而非坏掉的回合。
- **地图模型可见，因此已落日志。** `repo-map` 来源 kind 加入 `MessageSourceMap`，`snapshot` 形态携带渲染后的分节，回放与快照像任何上下文一样钉死它。
- **保持 opt-in。** 包默认不进发布组合；部署在 `cordis.yml` 中将其与 `dsh-token-meter` 和 subprocess 后端并列挂载。无密钥 headless 快照场景逐字节钉死组装后的地图。

## Deferred

- 工作区变化时的会话中刷新（文件监视器或工具触碰驱动）。
- 同一排序模块背后的符号感知排序（tree-sitter）。
- 能证明 embedding 投入价值的仓库级任务语料检索质量评测。

## Related

- [项目清单多语言排序](../bug-fix/2026-08-14-repo-map-multilingual-manifest-ranking.md) 将基名词表扩展到 JavaScript 生态之外。
- [NUL 安全文件列举](../bug-fix/2026-08-14-repo-map-filename-safe-listing.md) 让发现阶段解析 NUL 分隔、`/` 分隔的路径，从而不损坏任何文件名字节。
