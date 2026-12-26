# 更新日志

[English](./CHANGELOG.md) | 简体中文

本文件记录 `nanoneko` 的所有重要变更。

格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本（Semantic Versioning）](https://semver.org/lang/zh-CN/)。

## [Unreleased]

## [0.1.2] - 2026-12-26

### 新增

- **原子 VFS 回滚状态回报（`exec` 与 `ptc`）**：
  - 在 `PtcExecResult` 与 `ShellExecResult` 中新增 `rolledBack?: boolean` 字段，当原子执行（`atomic: true`）或 `auto-commit` 失败触发 VFS 回滚时，在格式化工具输出中明确回报 `VFS rollback: atomic rollback applied.`。

### 变更

- **安装、升级与卸载指引**：
  - 更新 `README.md`、`README.zh-CN.md`、架构文档与内置 `nanoneko-handoff` 技能，推荐通过 `npm`、`pnpm` 或 Vite+（`vp`）全局安装，并补充升级与完整卸载流程。
- **Vite+ 开发工具链与 `@nanocell/harness-runtime` `0.3.2`**：
  - 将测试、类型感知 Lint（Oxlint + `tsrs`）、代码格式化（Oxfmt）及插件脚本打包（`vite-plus/pack`，移除 `esbuild`）统一迁移至 Vite+（`vite-plus@1.12.0`）。
  - 将 `@nanocell/harness-runtime` 升级至 `^0.3.2`。

### 修复

- **挂载内符号链接规范化与 `auto-commit` Overlay 恢复**：
  - 在 `commitToHost` 前将合法的挂载内绝对符号链接（含镜像别名）规范化为相对路径，为 `auto-commit` 同步包裹执行前快照回滚，并清理失败命令残留的越界符号链接，避免被拒绝的写入污染并锁死后续 **Session** 调用。
- **通过 `NativeWasmEngine` 支持 PTC 子进程执行**：
  - 将 `execPtc` 的 Python（Monty）与 TypeScript/JavaScript（QuickJS）执行统一路由至 `NativeWasmEngine`，由 Rust `CoreExecutor` 提供共享 `PolicyVfs` 与已加载工具箱的沙箱 `subprocess` 运行能力。

## [0.1.1] - 2026-12-25

### 变更

- **Node.js `>=24.20.0` 运行时门槛与必选 OS Sandbox 依赖**：
  - 将 `engines.node` 由 `>=22.18.0` 收紧至 `>=24.20.0`（同步将 esbuild 构建目标更新为 `node24`），确保支持的 Node.js 24.20+ LTS 与 Node.js 26 LTS 均默认开启 WebAssembly JSPI。
  - 将 `@nanocell/runtime-wasm-os` 由 `optionalDependencies` 提升为必选 `dependencies`，确保 `npx @nanocell/agy-nanoneko install` 始终完整打包 `unkernel` Wasm-Linux **OS Sandbox** 运行时，避免升级 Node.js 后需要卸载重装插件。
  - 测试工具链迁移至 Vitest v5（`^5.1.2`）与 Vite 8（`^8.4.6`），CI 矩阵更新为 Linux 与 Windows 双平台的 Node.js 24 与 Node.js 26。

### 修复

- **`nanoneko-ctl doctor` OS Sandbox 降级诊断**：回退至 **Core Sandbox** 时准确区分缺失 WebAssembly JSPI 支持与缺失 `@nanocell/runtime-wasm-os` 依赖包。
- **README 安装命令块**：移除 `README.md` 与 `README.zh-CN.md` 安装命令代码块中的行内注释，方便直接复制运行。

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
