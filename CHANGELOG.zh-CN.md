# 更新日志

[English](./CHANGELOG.md) | 简体中文

本文件记录 `nanoneko` 的所有重要变更。

格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本（Semantic Versioning）](https://semver.org/lang/zh-CN/)。

## [Unreleased]

## [0.1.0] - 2026-12-24

### 新增

- **Google Antigravity 原生插件（`plugin.json`、`mcp_config.json`、`hooks.json`）**：
  - 在 **Antigravity App** 与 **Antigravity CLI** 中提供完整功能对等，产物严格通过 `agy plugin validate --strict` 校验。
  - 内置零外部依赖的 `SessionStart` 钩子（`scripts/session-start.mjs`），在几乎不增加会话启动延迟的前提下自动绑定 **Session** 与工作区。
  - 内置仓库规则（`rules/AGENTS.md`）、三个插件技能（`nanoneko-ptc`、`nanoneko-sandbox`、`nanoneko-handoff`）及严格沙箱隔离的 `sandbox-worker` 子代理定义。
- **单 MCP 服务（`nanoneko_sandbox`）：2 Eager + 4 Lazy 工具面**：
  - **Eager 工具**：`ptc`（基于 QuickJS-NG + Oxc 的 TS/JS 与基于 Monty 的 Python 3，支持 `ptc.*` 渐进式发现与 VFS 读写）和 `exec`（Bash 5 / WASI 0.3 管道，支持按需懒加载升级至 **OS Sandbox**）。
  - **Lazy 工具**：`ptc_discover`、`snapshot`、`mount`、`session`。
- **基于 `@nanocell/core` 的直接组合运行时与单一 Overlay 挂载**：
  - 直接组合 `createNanocell`，完整保留可选 **OS Sandbox** 支持（默认 `backend: 'auto'`，自动检测 Node.js 24.20+ WebAssembly JSPI 对 `unkernel` 的支持）。
  - 默认以 `auto-commit` **Workspace Sync Mode** 进行工作区 CoW 挂载，同时支持 `staged-cow` 隔离实验与 **Composite Snapshot** 原子回滚。
  - 针对嵌套多根工作区及祖先 **Host Mount** 自动注入 **Alias Mount**，保证同一宿主机目录树始终只由单一 Overlay 托管。
- **分层安全护栏**：
  - 永久硬拒绝宿主机凭证目录（`~/.ssh`、`~/.gnupg`、`~/.aws`、`~/.kube`、`~/.git-credentials`、`~/.gemini/antigravity*`、`~/.config/nanoneko/handoff.json`），默认拦截工作区敏感密钥文件（`.env`、`*.pem`、`*.key`）。
  - 提供 4 种 **Network Policy Mode**（默认 `allow` 公网放行并内置 SSRF 私网拦截，另支持按域名交互授权的 `ask`、`bypass` 与 `deny`）。
  - 支持通过 MCP Elicitation 交互式审批运行时 **Mount Grant** 与按域名出网许可。
- **MCP-to-PTC Hub 与可逆 MCP Handoff（`nanoneko-ctl`）**：
  - 聚合下游 `stdio` 与 Streamable HTTP **Federated MCP Server** 至 `ptc.<server>.*` 命名空间。
  - 通过插件目录外的 **Handoff Ledger**（`~/.config/nanoneko/handoff.json`）接管用户 Antigravity `mcp_config.json` 中的服务器（可选 `--disable-agy`），并在释放或卸载插件时可靠恢复。
  - 提供跨平台发布打包脚本（`scripts/package-release.mjs`）生成包含 `SHA256SUMS.txt` 的各平台自包含 `.zip` 插件包，并支持轻量 npm CLI 分发（`npx @nanocell/agy-nanoneko install`，安装时自动打包当前平台运行时依赖）。
