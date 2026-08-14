# Agent Note: 工作区地图的项目清单多语言排序

Status: implemented

[English](2026-08-14-repo-map-multilingual-manifest-ranking.md) | 中文

## Problem

工作区地图的基名加分只照顾了评分器开发时所在的生态。`scorePath` 给 `package.json`（+8）和 `tsconfig*.json`（+3）加分，其他一概不加，于是在非 JavaScript 子项目里，项目清单反而排在它自己的源码文件**后面**——与 JavaScript 生态正好相反。用交付的函数在真实仓库路径上实测：

| 路径 | 分数 | 同项目 src 文件 | 分数 |
|---|---|---|---|
| `package.json` | 8 | `src/index.ts` | 2 |
| `python/sdk/pyproject.toml` | −2 | `python/sdk/src/dsh/__init__.py` | −1 |
| `native/landlock-run/Cargo.toml` | −2 | `native/landlock-run/src/lib.rs` | 0 |
| `go.mod`、`pom.xml`、`build.gradle`、`CMakeLists.txt`、`Makefile`、`Dockerfile` | 0 | — | — |

Python 一组在本仓库真实存在（`python/sdk/pyproject.toml` 及其 `src/dsh/` 树）；Rust 一组展示任何未收录清单的同类形态。清单是模型对子项目的第一导航地标，把它排在自身源码之下会误导模型对项目身份位置的判断。

## Decision

`packages/context/repo-map/src/ranking.ts` 的 `BASENAME_BOOSTS` 变为带文档、分层的表。跨主流生态的项目清单与 `package.json` 同列 +8（`pyproject.toml`、`setup.py`、`Cargo.toml`、`go.mod`、`pom.xml`、`build.gradle`、`build.gradle.kts`、`composer.json`、`Gemfile`、`Package.swift`、`mix.exs`、`pubspec.yaml`）；构建与容器指令文件并入仓库指令层 +6（`Dockerfile`、`Makefile`、`CMakeLists.txt`）；工具链配置保持 +3（`tsconfig*.json`）。所有条目都不区分大小写匹配，沿用 `README`/`LICENSE` 先例。

机制不变：排序仍是对单条规范化路径的纯函数、config-free、确定性评分，同分按字节序决胜。`scorePath`、`rankPaths`、`normalizeDisplayPath`、`compareBytewise` 的签名与导出不变；发现、渲染、注入与 `Config` 面零改动。纯 JavaScript 工作区因为新条目都不会命中，产出与之前逐字节相同。

## Alternatives considered

**从发现结果检测存在的清单类型、只给这些类型加权。** 拒绝。它让 `rankPaths` 变成两遍、破坏使评分器可替换的单路径纯度，而且同样无法区分"流浪"的非属主清单（存在一个 vendored `Cargo.toml` 就说明 `Cargo.toml` 存在）——这恰是静态表的唯一真实失效形态。单语言工作区里缺席的类型根本不会出现，检测在那里是空操作。

**新增生态或清单加权的 `Config` 旋钮。** 拒绝。地图刻意 config-free，让同一工作区在每次运行、每个平台排序一致；没有用户证据要求按仓库调参，缺陷应由更好的词表修复，而不是新旋钮。

**所有新基名统一 +8。** 拒绝。构建与容器指令文件描述的是如何构建或运行，而非项目是什么；复用既有的 8/6/3 权重让词表与既有层级对称。

**维持仅 JavaScript 的词表。** 在真实路径上实测出反转后拒绝。人工维护清单的做法有成熟先例：Aider 的仓库地图以优先级清单排序根文件，覆盖同一批主流清单（[repository-map pattern](https://raw.githubusercontent.com/agentpatterns-ai/website/refs/heads/main/context-engineering/repository-map-pattern.md)、[Aider repository mapping](https://deepwiki.com/Aider-AI/aider/4.1-repository-mapping-system)）。

## Consequences

覆盖到的每个生态的优先级反转都被消除：`python/sdk/pyproject.toml`（+6）现在排在 `python/sdk/src/dsh/__init__.py`（−1）之前，等效的 Rust 布局会让 `Cargo.toml` 排在 `src/lib.rs` 之前。JavaScript/TypeScript 工作区逐字节不受影响；确定性、纯度与 config-free 契约保持不变。

词表是人工维护清单而非解析器：锁文件与依赖锁定文件（`package-lock.json`、`Cargo.lock`、`go.sum`、`requirements.txt`）以及未收录生态的清单刻意不加分，已写入包 README 的 Known Limitations。非 JavaScript 工作区的模型可见顺序会变化，因此 keyless 无头快照场景现在种入一个 Python 清单并钉住它排在自身 src 文件之上。

## Testing

单元测试以（清单，其 src 文件）成对用例钉住每个清单层级、构建指令层对源码文件与工具链配置的高低关系、新基名的大小写不敏感匹配，以及混合生态的 `rankPaths` 顺序。组装级无头快照在 fixture 中新增 `pyproject.toml` 与 `src/dsh/__init__.py`，断言清单排在 src 文件之前且 `package.json` 保持字节序领先。既有 JavaScript 排序断言原样通过。
