# nanoneko（纳米猫）

**面向 Google Antigravity 的轻量级 Nanocell 沙箱与 Programmatic Tool Calling（PTC）插件。**

[English](./README.md) | 简体中文

`nanoneko` 将 [Nanocell](https://github.com/nanocell-labs/nanocell) 的免容器、亚毫秒级沙箱与 PTC 编程调用能力以原生插件形式引入 **Antigravity App** 与 **Antigravity CLI**，并在桌面端与命令行保持完整功能对等。

## 安装与快速开始

### 方式一：通过 npm（`npx`）安装

自动组装当前平台的 `@nanocell/*` 运行时依赖并安装至 Antigravity（App 与 CLI 同步）：

```bash
npx @nanocell/agy-nanoneko install
```

### 方式二：从 GitHub Releases 直接安装预打包插件

前往 [GitHub Releases](https://github.com/nanocell-labs/nanoneko/releases) 下载对应平台的插件压缩包（`nanoneko-<version>-<platform>.zip`，提供 `linux-x64`、`darwin-arm64`、`win32-x64`），直接安装：

```bash
agy plugin install ./nanoneko-<version>-<platform>.zip
```

### 方式三：从源码构建与安装

安装依赖、构建插件产物并运行测试：

```bash
pnpm install
pnpm build
pnpm test
```

严格校验构建产物是否符合 Antigravity 原生插件规范：

```bash
agy plugin validate --strict ./dist/plugin
```

本地安装至 Antigravity（App 与 CLI 自动同步）：

```bash
agy plugin install ./dist/plugin
```

### 管理命令（`nanoneko-ctl`）

通过 `npx @nanocell/agy-nanoneko`（或插件内嵌的 `scripts/nanoneko-ctl.mjs`）执行环境自检、**MCP Handoff** 管理与安全卸载：

```bash
npx @nanocell/agy-nanoneko doctor
npx @nanocell/agy-nanoneko mcp adopt <server-name> --disable-agy
npx @nanocell/agy-nanoneko mcp restore
npx @nanocell/agy-nanoneko uninstall
```

## 核心能力

- **进程内多语言 PTC 运行时（`ptc`）**：在 **Core Sandbox** 中直接运行 TypeScript/JavaScript（**QuickJS-NG + Oxc**）与 Python 3（**Monty**）编排脚本，通过 `ptc.all()`、`ptc.search()`、`ptc.list()` 渐进式发现并组合调用工具，避免多轮中间结果撑爆上下文窗口。
- **免容器 POSIX Shell 与 WASI 0.3 工具链（`exec`）**：亚毫秒级 Bash 5（`Brush`）管道与纯 Rust WASI 0.3 工具集（`coreutils`、`rg`、`sed`、`awk`、`jq`、`find`、`tar`、`curl`、`wget`、`xh`、只读 `git`），支持按需扩展 `@nanocell/toolbox-office` 与 `@nanocell/toolbox-typst`。
- **可选 OS Sandbox 懒加载升级**：当遇到完整 CPython / Node 依赖或 Linux 用户态命令时，按需升级至 **OS Sandbox**（默认 `backend: 'auto'`——macOS `sandbox-exec` / Linux `bwrap`，Windows 或 Node.js 24.20+ JSPI 下支持 `unkernel` Wasm-Linux）。
- **事务型 SQLite VFS 与 CoW 工作区隔离**：通过 `SessionStart` 钩子自动挂载会话 **Workspace**，以 **Alias Mount** 强制单一 Overlay 不变量防重叠文件重复；支持 **Composite Snapshot** 存档/原子回滚、默认 `auto-commit` 同步模式（与原生构建无缝协同）及可选 `staged-cow` 隔离实验模式。
- **MCP-to-PTC Hub 与可逆 MCP Handoff**：聚合下游 `stdio` / Streamable HTTP MCP 服务为 **Federated MCP Server**（`ptc.<server>.*`）；支持按需接管用户 Antigravity `mcp_config.json` 中的服务器并禁用原注册项，通过插件目录外的 **Handoff Ledger**（`~/.config/nanoneko/handoff.json`）保障分离或卸载时一键无损恢复。
- **分层安全护栏**：宿主机敏感凭证目录永久 Hard-Deny、工作区敏感文件默认保护、外部目录 **Mount Grant** 走 MCP Elicitation 交互审批，以及 4 种 **Network Policy Mode**（默认 `allow` 公网放行 + SSRF 私网防护，另支持 `ask`、`bypass`、`deny`）。

## 执行边界

`nanoneko` 与 Antigravity 原生工具并行共存：

- **交给 `nanoneko`**：多步 PTC 脚本编排、大数据过滤聚合、下游 MCP 组合调用、跨平台 WASI Bash 管道与 CoW 快照实验。
- **保留在 Native Execution（`run_command`）**：依赖宿主机原生工具链的构建与系统守护进程（`cargo`、`dotnet`/`msbuild`、`xcodebuild`、原生 `gcc`/`clang`、`docker`、GPU/CUDA）。

## MCP 工具面（`nanoneko_sandbox`）

| 工具名 | 加载策略 | 用途 |
| --- | --- | --- |
| `ptc` | Eager（常驻直调） | 运行 TS/JS（QuickJS）或 Python（Monty）PTC 脚本，调用 `ptc.*` 与 VFS |
| `exec` | Eager（常驻直调） | 运行 Bash 5 / WASI 0.3 管道（支持按需升级至 **OS Sandbox**） |
| `ptc_discover` | Lazy（按需发现） | 搜索与查看已注册 `ptc.*` 命名空间与类型声明 |
| `snapshot` | Lazy（按需发现） | 创建、查看、diff、回滚、提交或丢弃 **Composite Snapshot** 与 **Overlay** |
| `mount` | Lazy（按需发现） | 查看、通过 MCP Elicitation 申请或卸载扩展 **Host Mount** |
| `session` | Lazy（按需发现） | 查看/重置 **Session**，切换同步模式、网络模式与 OS Sandbox 后端 |

## 文档索引

- [架构设计文档（简体中文）](./docs/architecture.zh-CN.md) | [Architecture Specification (English)](./docs/architecture.md)
- [领域词汇表（GLOSSARY.md）](./GLOSSARY.md)
- [更新日志（简体中文）](./CHANGELOG.zh-CN.md) | [Changelog (English)](./CHANGELOG.md)
- [仓库工程规范（AGENTS.md）](./AGENTS.md)
- 架构决策记录（英文）：
  - [ADR-0001：进程外 MCP-to-PTC Hub 架构](./docs/adr/0001-out-of-process-mcp-ptc-hub.md)
  - [ADR-0002：TypeScript 运行时与 `createNanocell` 直接组合](./docs/adr/0002-typescript-runtime-and-direct-nanocell-composition.md)
  - [ADR-0003：分层挂载、单一 Overlay 不变量与外部 Handoff Ledger](./docs/adr/0003-layered-mounting-and-external-handoff-ledger.md)

## 环境要求

- **Google Antigravity**（Desktop App 和/或 `agy` CLI）
- **Node.js `>=24.20.0`**（支持 Node.js 26 LTS 与 24.20+ LTS，默认开启 WebAssembly JSPI 以支持 `unkernel` Wasm-Linux **OS Sandbox**）
- **pnpm `>=10`**（本地开发构建）

## 许可证

[MIT](./LICENSE)
