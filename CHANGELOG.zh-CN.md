# 更新日志

[English](./CHANGELOG.md) | 简体中文

本文件记录 `nanoneko` 的所有重要变更。

格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本（Semantic Versioning）](https://semver.org/lang/zh-CN/)。

## [0.3.0] - 2026-12-30

### 新增

- **Antigravity App 统一四选项卡 Sandbox Console（`监视` | `MCP 服务器` | `扩展工具包` | `设置`）**：
  - 将 `ui://nanoneko/monitor.html`（`monitor` 工具，`aux_pane` + `global`，零外部 CDN `csp: {}`，EN / 简体中文）升级为四选项卡 **Sandbox Console**，原只读 **Sandbox Monitor** 选项卡布局与样式保持零修改。
  - 新增受 `_meta.ui.visibility: ["app"]` 与服务端 `io.modelcontextprotocol/ui` 能力双重隔离的 app-only 管理工具（`console_config`、`console_mcp`、`console_toolbox` 及 `monitor_poll`），对非 UI CLI 客户端与模型彻底隐藏并拒绝调用。
  - 新增 **Federated MCP Server** 活跃会话热重连（`McpFederationHub.rebindAllSessions`）及空闲态保护的 **ToolPack** 重载（`SessionManager.reloadIdleSessions`，自动保护执行中及含未提交 CoW 更改的会话）。
- **持久化 ToolPack 仓库、原子配置写回与 100% CLI 对等（`nanoneko-ctl`）**：
  - 新增 `config.toml` 规范序列化、往返校验与原子写回（`src/config/writer.ts`）以及 `[ui] locale` 持久化配置。
  - 新增位于 `~/.config/nanoneko/toolboxes/` 的持久化 **ToolPack** 仓库（内置官方 `@nanocell/toolbox-office` 与 `@nanocell/toolbox-typst` 目录，支持第三方 `--ignore-scripts` npm 包与本地 `nanocell-toolbox.toml` 目录），提供手动检查更新与原子校验升级（`abi = "wasip3"`、WASI 0.3 Component layer 1、SHA-256、受保护命令防覆写、失败自动回滚与过滤漂移告警）。
  - 新增 `nanoneko-ctl config {list|get|set|unset|reset|path}`、`nanoneko-ctl toolbox {list|install|update|uninstall|enable|disable|config}`、扩展 `nanoneko-ctl mcp {status|discover|adopt|release|restore|add|remove|enable|disable|test}`，`nanoneko-ctl install` 增加 TTY 交互式官方 **ToolPack** 安装引导（支持 `--toolboxes` / `--no-toolboxes`），`nanoneko-ctl doctor` 同步报告 ToolPacks 与可移交 MCP 状态。
- **双重定位 PTC 本地原语与 L1 上下文引导**：
  - 默认注册 4 个受 `PolicyVfs` 与 `NetworkPolicyMode` 约束的本地原语（`ptc.preset.exec`、`ptc.preset.grep`、`ptc.preset.glob`、`ptc.preset.diff`），并新增默认关闭的 `[ptc] allow_overlay_commit = false` 配置项以按需开启 `commit`/`discard`（受 Workspace Trust 严格保护，禁止未信任仓库提权）。
  - 升级 `SessionStart` 钩子为双通道输出（4 行高信号模型可见 `systemMessage` + 零模型 token 的 `metadata.user_markdown` 可移交 MCP 提示），并重构 L1 工具描述、`AGENTS.md`、`nanoneko-ptc` 技能与 `sandbox-worker` 提示词。

### 变更

- **上游 `@nanocell/core@^0.4.4`、纯 Rust OS Sandbox 与原生 Rust BM25 搜索**：
  - 升级 `@nanocell/core` 至 `^0.4.4`（含二期直编译 `KWIR` 原生 JIT、9P2000.L 属主修复、WASI 0.3 `metadata_hash` / `sed -i` 修复、Bash `networkBlockedTargets` 透传以及 QuickJS/Monty/WIT PTC 运行时修复）、`@nanocell/toolbox` 至 `0.3.14`，移除废弃的 `@nanocell/runtime-wasm-os` 与 Node.js JSPI 门禁（`engines.node >= 22.18.0`），将 `ptc_discover(action: "search")` 切换至原生 Rust BM25 引擎，透传 `NANOCELL_ROOT_DIR` 并支持 `toolboxes.*.commands` 筛选。

### 修复

- **`ask` 模式拦截域名上报、Windows ToolPack 安装器、工具桩路径与硬拒绝默认规则**：
  - 在 PTC、Core Bash（`curl`/`wget`/`xh`）与 OS Sandbox 执行结果中合并 Nanocell `NetworkBlockTracker` 的结构化 `networkBlockedTargets` 与 stderr 诊断，使 `ask` 模式在 WASI CLI stderr 未打印域名时仍稳定输出 `Blocked domains:`。
  - 在 Windows 上通过 `process.execPath` 直接调用 `npm-cli.js`（`shell: false`）执行 ToolPack 安装，消除 Node.js 24+ 下 `nanoneko-ctl toolbox install` 的 `DEP0190` 弃用告警。
  - 向 `ptc_discover(action: "all")` 传入真实路径 `session.cell.ptcToolsDir`（`/home/agent/nanocell/tools`）以兼容 QuickJS `fs` 与 Monty `Path`，并确保即使覆盖 `NANONEKO_CONFIG_DIR` 时仍始终硬拒绝 `~/.config/nanoneko/handoff.json`。
- **Sandbox Console 主题下拉菜单、宿主字号同步与选项卡数量即时刷新**：
  - 将设置页、MCP 传输方式与 ToolPack 预设中的所有原生 `<select>` 统一替换为支持视口安全定位与底部自动向上翻转的主题自定义下拉组件，彻底消除 Windows 暗色模式下的白底白字弹出层问题。
  - 接入 MCP Apps / Antigravity 宿主字体变量（`--font-text-*`、`--font-heading-sm-size`）并将默认字号提升至 `14px`/`13px`/`12px`；在 `monitor` 与 `monitor_poll` 中附带轻量 `consoleCounts`（`{ mcp, toolboxes }`）以实现面板打开即自动展示并实时刷新选项卡数量，同时润色了简体中文 MCP 界面文案。

## [0.2.0] - 2026-12-27

### 新增

- **双端官方只读 Sandbox Monitor（Antigravity App + CLI）**：
  - **跨进程共享 Telemetry Snapshot**：每个存活的 `nanoneko` MCP Server 在 `~/.config/nanoneko/telemetry/instances/<pid>.json` 发布瞬时、严格脱敏的每进程原子快照（事件驱动节流落盘、低频空闲心跳、退出自删与失效 PID 清理），无需后台常驻守护进程，零本地端口监听。
  - **运行状态、资源占用与实时调用观测**：统一采集 **Core Sandbox** / **OS Sandbox** 运行状态、**Workspace Sync Mode**、**Network Policy Mode** 临时授权域名、**Federated MCP Server** 连接健康度、进程级内存与 CPU（`rss`、`heapUsed`、`arrayBuffers`、滚动 CPU%）、CoW **Overlay** 精确脏文件计数（`+a ~m -d`）、**Composite Snapshot** 数量、**Host Mount** / **Alias Mount** 数量、`/tmp` 字节与节点配额占比、执行中 `ptc`/`exec` 调用（含 `bash -> os` 自动升级与 MCP Elicitation 等待提示）以及 `@nanocell/wasi-host` `AuditEvent` 实时审计流，并对单行摘要中的凭据与密钥自动打码。
  - **Antigravity App 官方 MCP Apps 面板（`monitor` + `monitor_poll`）**：新增 Lazy 工具 `monitor`，通过单文件、零外部 CDN、默认拒绝 CSP 的 `ui://nanoneko/monitor.html` 同时提供 `aux_pane`（共享单标签 `tabKey: "resourceUri"`）与 `global` 全页视图——支持左右分栏与上下分区拖拽调整、跟随宿主深浅色主题的自定义下拉菜单、自适应轮询（活跃 `500 ms` / 空闲 `2500 ms` / 页面隐藏暂停）以及 BCP-47 双语资源表（`en-US` / `zh-CN`）。仅在客户端 `initialize` 声明 `io.modelcontextprotocol/ui` 时动态暴露 `visibility: ["app"]` 的 `monitor_poll`，保持 Antigravity CLI 工具目录零轮询开销。
  - **Antigravity CLI 可逆 Status Line Chain 与终端实时监视（`nanoneko-ctl`）**：新增 `nanoneko-ctl status [--watch [ms]] [--json] [--session <id>]` 及 `nanoneko-ctl statusline install|uninstall|status`，通过插件目录外账本 `~/.config/nanoneko/statusline-chain.json` 安全链式包裹既有 `statusLine` 脚本（如用量监视器），底层采用零外部依赖的 `scripts/statusline.mjs`（`neko` 三档宽度自适应输出）。`nanoneko-ctl install` 在交互 TTY 下询问是否启用（支持 `--statusline` / `--no-statusline`），`nanoneko-ctl uninstall` 默认自动还原原状态栏配置（支持 `--keep-statusline` 跳过）。
- **领域模型与架构文档同步**：
  - 在 `GLOSSARY.md` 中固化 **Sandbox Monitor**、**Telemetry Snapshot** 与 **Status Line Chain** 术语，新增 [ADR-0004](./docs/adr/0004-official-surface-sandbox-observability.md)，并同步更新中英文 `README`、架构文档与插件规则。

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
