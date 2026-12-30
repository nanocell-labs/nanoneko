# 架构设计

[English](./architecture.md)

本文档定义 **nanoneko** 的系统架构、运行时模型、安全边界、协议工具面与打包分发设计。`nanoneko` 是基于 **Nanocell** 构建的 Google Antigravity 原生插件。

规范领域术语请参见 [`GLOSSARY.md`](../GLOSSARY.md)，关键架构权衡记录请参见 [`docs/adr/`](./adr/)。

## 1. 系统定位与总体拓扑

`nanoneko` 为 **Antigravity App** 与 **Antigravity CLI** 提供免容器、亚毫秒级沙箱执行与 Programmatic Tool Calling（PTC）编排能力，并在桌面端与 CLI 保持完整功能对等：

- **与原生工具并行共存**：`nanoneko` 不强行劫持或替代 Antigravity 原生工具，而是作为增强型并行沙箱与 PTC 引擎协同工作。
- **明确的 Native Execution 边界**：依赖宿主机本地工具链、编译器或系统守护进程的构建任务（`cargo`、`dotnet`/`msbuild`、`xcodebuild`、原生 `gcc`/`clang`、`docker`、GPU/CUDA）必须留在 **Native Execution**（`run_command`），不在沙箱内执行。
- **进程外 MCP-to-PTC Hub**：Antigravity 插件以独立进程运行，不提供进程内钩子或反向 RPC 来从插件内调用 Antigravity 自带工具（详见 [ADR-0001](./adr/0001-out-of-process-mcp-ptc-hub.md)）。因此 `nanoneko` 通过本地 `stdio` MCP Server 承载 Nanocell 运行时，让 PTC 程序在沙箱内编排 VFS/Shell 原语、可选 WASI 0.3 工具箱、策略受控 HTTP 以及 **Federated MCP Server**（`ptc.<server>.*`）。
- **Desktop / CLI 对等**：全部核心功能均通过标准 MCP 纯文本 + `structuredContent` 与 MCP Elicitation 交付，不依赖仅桌面端可用的 Sidecar 或专属前端面板。

```text
+-------------------------------------------------------------------+
|               Google Antigravity (App / CLI)                      |
|  内置工具（Native Execution）       |  插件：nanoneko              |
|  read_file / edit_file / run_command|  - rules/AGENTS.md          |
|  search_web / browser_* / subagents |  - skills/* + agents/*      |
|                                     |  - hooks.json (SessionStart)|
+-------------------------------------+-----------------------------+
                                      | stdio MCP (nanoneko_sandbox)
                                      v
+-------------------------------------------------------------------+
|                nanoneko MCP Server (Node.js / TS)                 |
| Eager: ptc, exec | Lazy: ptc_discover, snapshot, mount, session,  |
|                          monitor（+ UI 能力门控 app-only 工具）    |
|  - SessionManager（按 rootConversationId 绑定）                    |
|  - SandboxTelemetryCollector -> 每进程 Telemetry Snapshot          |
|  - 共享管理服务层（config / toolbox / mcp）                        |
|  - MountLayout + PathMapper + buildMirroredPolicy（单一 Overlay）  |
|  - AccessGrantStore（MCP Elicitation + Hard-Deny 黑名单）          |
|  - NetworkPolicyManager（allow / ask / bypass / deny）            |
|  - McpFederationHub + 外部 Handoff Ledger                         |
+-----------------------+---------------------------+---------------+
                        |                           |
                        v                           v
          +---------------------------+   +-----------------------+
          |   Nanocell Core Sandbox   |   |  Federated MCP Hub    |
          | - QuickJS-NG + Oxc (TS/JS)|   |  stdio / Streamable   |
          | - Monty (Python 3)        |   |  HTTP 下游 MCP 服务    |
          | - Brush Bash 5 + WASI 0.3 |   |  -> ptc.<server>.*    |
          | - 事务型 SQLite VFS        |   +-----------------------+
          +-------------+-------------+
                        | 懒加载升级（runtime: 'os' / auto）
                        v
          +---------------------------+
          |   可选 OS Sandbox          |
          | - Native: Seatbelt / bwrap|
          | - Wasm-Linux: Rust N-API  |
          |   (crates/nanocell-os)    |
          +---------------------------+
```

## 2. Antigravity 原生插件结构

构建脚本将插件产物输出至 `dist/plugin/`，严格遵循 Antigravity 原生清单规范（`https://antigravity.google/schemas/v1/plugin.json`）并通过 `agy plugin validate --strict` 校验：

```text
dist/plugin/
├── plugin.json                        # Antigravity 原生插件清单（name: "nanoneko"）
├── README.md                          # 插件说明页（Antigravity UI 展示）
├── assets/
│   └── logo.svg                       # 1:1 方形图标（兼容浅色与深色主题）
├── mcp_config.json                    # server key 为 "sandbox"（"command": "node"，使用 ${PLUGIN_ROOT} / ${PLUGIN_DATA}）
├── hooks.json                         # SessionStart 钩子（相对路径："node ./scripts/session-start.mjs"）
├── rules/
│   └── AGENTS.md                      # 精简（< 2 KB）常驻规则，声明边界与用法
├── skills/
│   ├── nanoneko-ptc/SKILL.md          # QuickJS/Monty PTC 编排与渐进发现指南
│   ├── nanoneko-sandbox/SKILL.md      # Staged CoW、快照回滚、OS Sandbox 与挂载审批
│   └── nanoneko-handoff/SKILL.md      # Antigravity MCP 接管、释放与安全卸载恢复
├── agents/
│   └── sandbox-worker.md              # 可选纯沙箱自定义 Agent（禁用 run_command 与宿主文件写入）
└── scripts/
    ├── mcp-server.mjs                 # 打包后的 MCP Server 入口
    ├── session-start.mjs              # SessionStart 钩子脚本
    ├── statusline.mjs                 # 零外部依赖的 CLI statusLine 渲染脚本
    └── nanoneko-ctl.mjs               # 本地管理 CLI（status、statusline、handoff、install、uninstall）
```

- `mcp_config.json` 使用 `"command": "node"`，以便在宿主机缺少 `node` 时自动回退到 Antigravity Desktop App 内置 Node.js；同时配置 `timeoutSeconds: 600`，并将 `ptc`、`exec` 标记为 `eager: true`。
- 插件不打包 `sidecars/`，因为 Antigravity CLI 与工作区插件均不运行 Sidecar。

## 3. 执行运行时与技术栈

`nanoneko` 使用 TypeScript / Node.js（`>=22.18.0`）构建，基于 `@nanocell/core`（通过 `@nanocell/native` 直接内嵌纯 Rust `crates/nanocell-os`，无需 Node.js JSPI）、`@nanocell/harness-runtime` 的模块化原语以及 `@modelcontextprotocol/sdk`。

### 直接组合 `createNanocell`

`@nanocell/harness-runtime` 中的 `HarnessCell` 硬编码了 `os: false`，因此 `nanoneko` 不直接封装 `HarnessCell`，而是直接调用 `createNanocell({ workDir, homeDir, os, limits, policy, plugins })`，再组合导出的 `MountLayout`、`PathMapper`、`buildMirroredPolicy` 与 `AccessGrantStore`（详见 [ADR-0002](./adr/0002-typescript-runtime-and-direct-nanocell-composition.md)）。

### Core Sandbox 与可选 OS Sandbox

- **Core Sandbox**（默认运行层，约 28 MiB 私有内存，零虚拟机冷启动）：
  - **QuickJS-NG + Oxc**：进程内 TypeScript/JavaScript 执行（约 0.6 ms），内置 `ptc.*`、VFS 标准库与策略受控 `fetch`/`axios`。
  - **Monty**：进程内 Python 3 微虚拟机（约 0.1 ms），内置 `ptc.*`、VFS 标准库与策略受控 `requests`/`urllib3`/`urllib`。
  - **Brush Bash 5 + WASI 0.3 工具链**：纯 Rust WASI 0.3 CLI 工具集（`coreutils`、`rg`、`sed`、`awk`、`jq`、`find`、`tar`、`curl`、`wget`、`xh`、只读 `git` 以及进程内 `node`/`python3` 桥接），基于 Wasmtime 与 Cranelift AOT 缓存执行。
  - **可选 WASI ToolPack**：`@nanocell/toolbox-office`（PDF/XLSX/DOCX/PPTX/图表/图像）、`@nanocell/toolbox-typst`、第三方 npm 包或本地 `nanocell-toolbox.toml` 目录均安装在插件目录之外的 `~/.config/nanoneko/toolboxes/`，按需同时注册 CLI 命令与类型化 WASI 0.3 WIT **PTC Tool**。
- **OS Sandbox**（仅在显式指定 `runtime: 'os'` 或触发自动升级时懒加载启动，默认 `backend: 'auto'`）：
  - macOS / Linux 下 `'auto'` 优先选择低开销的 `NativeOsSandboxRuntime`（`sandbox-exec` / `bwrap`，约 10 ms）。
  - Windows 下（`NativeOsSandboxRuntime` 无原生驱动）或显式配置 `backend: 'wasm-os'` 时，按需懒加载 `@nanocell/native` 内置的纯 Rust `crates/nanocell-os`（`NativeRustOsSandbox`，基于 Wasmtime 52 + Cranelift JIT 运行 `@nanocell/unkernel`，通过 9P2000.L 直连 `SharedVfs`/`PolicyVfs` 与 SLiRP `NetworkPolicy`），在 Node.js 22.18+ 上免 JSPI 开箱即用。
  - 可在配置中通过 `os.enabled = false` 彻底关闭。

### 资源与输出上限

| 限额项 | 默认值 | 说明 |
| --- | --- | --- |
| 单 WASI 工具内存上限 | `256 MiB` | 应用于单次 WASI 工具调用 |
| QuickJS 堆上限 | `64 MiB` | 单次 PTC 执行隔离 |
| 工具输出截断上限 | `1 MiB` | 对齐 Antigravity 1 MiB 持久化工具结果上限 |
| 执行超时 | `60 s`（最大 `600 s`） | 对齐 `mcp_config.json` `timeoutSeconds: 600` |
| 临时 `/tmp` 内存配额 | `64 MiB` / `4096` nodes | 纯内存 VFS，永不落盘 |

## 4. MCP 工具面设计

Antigravity 自动将插件 MCP 服务器命名为 `<plugin-name>_<server-key>`。插件名为 `nanoneko`、server key 为 `sandbox` 时，服务器标识为 `nanoneko_sandbox`，Eager 工具直接暴露为 `mcp_nanoneko_sandbox_<tool>`。

### Eager 核心工具（`eager: true` 且 `_meta["antigravity/alwaysLoad"]: true`）

1. **`ptc`**：双重定位的 TypeScript/JavaScript（QuickJS-NG + Oxc）与 Python 3（Monty）PTC 运行时——既承担本地多文件批处理与结构化解析转换，也编排 `ptc.*` 工具目录：受策略约束的本地原语 `ptc.preset.{exec,grep,glob,diff,requestMount}`（仅当 `[ptc] allow_overlay_commit = true` 时额外暴露 `commit`/`discard`）、已启用 WASI **ToolPack** WIT 接口以及 **Federated MCP Server**。支持 `language: 'ts' | 'js' | 'py'`、可选 `cwd`、`timeoutMs`、`atomic`、`sessionId`、`workspace` 与 `requestNetworkDomains`。
2. **`exec`**：在当前 **Session** 中执行 Bash 5 / WASI 0.3 管道（或显式 **OS Sandbox** 命令）。支持 `runtime: 'auto' | 'bash' | 'os'`、`cwd`、`stdin`、`env`、`timeoutMs`、`atomic`、`rollbackOnNonZeroExit`、`requestNetworkDomains`、`sessionId` 与 `workspace`。

### Lazy 管理工具（按需通过 `call_mcp_tool` 调用）

3. **`ptc_discover`**：在不执行客体代码的前提下渐进发现 `ptc.*` 目录——支持 `all`、`list(namespace)`、`search(query, limit?, namespace?)`（由 Nanocell 原生 Rust BM25 引擎驱动）、`stubs(namespace, language)`。
4. **`snapshot`**：管理 **Composite Snapshot** 与 **Overlay**——支持 `create`、`list`、`diff`、`rollback`、`commit`、`discard`。
5. **`mount`**：管理 **Host Mount** 与 **Mount Grant**——支持 `list`、`request`（对工作区外路径触发 MCP Elicitation 审批）、`unmount`。
6. **`session`**：查看与调整 **Session** 状态——支持 `info`、`reset`、`set_sync_mode`（`auto-commit` | `staged-cow`）、`set_network_mode`（`allow` | `ask` | `bypass` | `deny`）、`set_os_backend`（`auto` | `native` | `wasm-os` | `off`）与 `handoff_status`。
7. **`monitor`**：**Sandbox Console** / **Sandbox Monitor** 入口（支持空参数 `{}`）——返回可读纯文本状态摘要与结构化跨进程遥测，并为 Antigravity App **MCP Apps** 声明 `ui://nanoneko/monitor.html`（`aux_pane` 共享单标签 `tabKey: "resourceUri"` 与 `global` 全页，标题为 `Sandbox Console`，默认拒绝 `csp: {}`）。单一页面包含 4 个选项卡：`监视`（保持原只读 **Sandbox Monitor** 零设计改动）、`MCP 服务器`、`扩展工具包` 与 `设置`。4 个内部 app-only 工具（`monitor_poll`、`console_config`、`console_mcp`、`console_toolbox`）同时受 `_meta.ui.visibility: ["app"]` 与服务端 `io.modelcontextprotocol/ui` 能力检查双重门控，对非 UI CLI 客户端与 LLM 模型既不暴露也拒绝调用（详见 [ADR-0004](./adr/0004-official-surface-sandbox-observability.md) 与 [ADR-0006](./adr/0006-sandbox-console-and-unified-extension-management.md)）。

所有工具均同时输出可读纯文本 `content` 与类型化 `structuredContent`，保证 CLI 与 App 体验完整一致。

## 5. 会话绑定、4 层挂载与单一 Overlay 不变量

### 自动工作区绑定

全局插件的 `stdio` MCP 进程启动时 `cwd` 为插件目录，因此 `nanoneko` 采用双通道绑定工作区：

1. **`SessionStart` 钩子（`hooks.json`）**：从 Antigravity 传入的 stdin 读取 `rootConversationId`（旧版回退 `conversationId`）、`workspacePaths` 与 `cwd`，将绑定信息写入 `${PLUGIN_DATA}/sessions/<id>.json`，并输出双通道 protojson：4 行极简高信号模型可见 `systemMessage`（含会话绑定、当前活跃 `ptc.*` 命名空间与精准路由触发词），以及仅在检测到未移交非 OAuth Antigravity MCP 服务器时才输出的零模型 token `metadata.user_markdown` 移交提示。使用 `rootConversationId` 可使主会话与其子代理共享同一 **Session**。
2. **工具参数显式兜底**：所有 MCP 工具均支持可选 `sessionId` 与 `workspace` 参数，即使钩子被禁用或在多工作区场景下也可正常运作。

### 4 层挂载拓扑

| 层级 | 客体路径 | 模式 | 行为说明 |
| --- | --- | --- | --- |
| **1. 主工作区** | `~/workspace`（`/home/agent/workspace`） | `cow` | 主 `workspacePaths[0]`；开启双向镜像软链（`<hostPath>` 与 `/host/<posixPath>`），确保宿主路径（含 Windows `D:\...` -> `/mnt/d/...`）解析到同一规范 VFS 路径 |
| **2. 多根工作区** | `/host/<posixHostPath>` | `cow` | 其余 `workspacePaths[1..]`，同样建立镜像软链 |
| **3. 临时 `/tmp`** | `/tmp` | `memory` | 有配额限制的内存 VFS（`64 MiB` / `4096` nodes），不落盘、不进入 **Overlay** diff |
| **4. 扩展宿主挂载** | `/host/<posixHostPath>` | `ro` / `cow` | 仅限显式配置预授权或运行时 **Mount Grant**（`AccessGrantStore` + MCP Elicitation；文件请求自动提升至父目录） |

默认**绝不**挂载宿主机根目录 `/`（`mountHostRoot`）与 `~/.gemini/antigravity*`；只读挂载 `~/.agents/skills` 为可选配置项。

### 单一 Overlay 不变量（Single-Overlay Invariant）

为防止工作区与外部目录存在路径包含时产生重复文件视图或双份 CoW commit 冲突（详见 [ADR-0003](./adr/0003-layered-mounting-and-external-handoff-ledger.md)）：

- **子路径 / 重复路径请求**：若请求目录等于或位于已挂载目录内部，直接复用现有挂载（需要写权限时原地 `ro -> cow` 升级），返回规范子路径，绝不叠加第二个挂载点。
- **包裹已挂载工作区的父路径请求**：当新授权的外部目录是已挂载工作区的祖先目录时（例如工作区为 `/repo/apps/web`，外部授权 `/repo`），挂载 `/repo` 到 `/host/repo` 后立即在 `/host/repo/apps/web` 上绑定 **Alias Mount**（`cell.mountAlias('/host/repo/apps/web', '/home/agent/workspace')`）。最长前缀匹配保证两条路径访问同一份权威 **Overlay**，且快照/diff/commit 自动排除 **Alias Mount**。
- **互相包含的多根 `workspacePaths`**：经 `realpath` 规范化后按由浅入深顺序去重并建立 **Alias Mount** 对齐。

### Workspace Sync Mode

- **`auto-commit`（默认）**：每次成功执行后自动将 CoW **Overlay** 变更提交回宿主 **Workspace**，确保 Antigravity 原生 `read_file`/`edit_file`、**Native Execution** 构建（`cargo`/`dotnet` 等）与 Diff 审查始终看到最新文件；仍支持单次 `atomic: true` 回滚与显式 **Composite Snapshot**。
- **`staged-cow`（可选）**：变更保留在 **Overlay** 内，直到显式调用 `snapshot(action: "commit")` 提交或 `discard` 丢弃，适用于高隔离实验。

### Hard-Deny 与敏感文件默认防护

所有访问规则通过 `buildMirroredPolicy` 同步镜像至规范路径与全部软链/挂载别名：

- **永久 Hard-Deny 宿主机路径**（即使弹窗也绝不可授权）：`~/.ssh`、`~/.gnupg`、`~/.aws`、`~/.kube`、`~/.git-credentials`、`~/.gemini/antigravity`、`~/.gemini/antigravity-cli`、`~/.config/nanoneko/handoff.json`。
- **工作区敏感文件默认拒绝**（可在用户配置中显式覆盖）：`.env`、`.env.*`（放行 `.env.example`/`.env.sample`/`.env.template`）、`*.pem`、`*.key`。

## 6. 网络策略模式（Network Policy Mode）

沙箱客体出网（QuickJS `fetch`/`axios`、Monty `requests`/`urllib`、WASI `curl`/`wget`/`xh` 及 OS Sandbox 网络）由 4 种 **Network Policy Mode** 控制，底层基于 Nanocell `NetworkPolicy`（内置 DNS 钉扎防重绑定与 `NetworkBlockTracker`）：

| 模式 | 行为 |
| --- | --- |
| **`allow`** *（默认）* | 允许公网 HTTP/HTTPS 出站（`allowNetwork: true`），同时默认开启 SSRF 防护（`blockPrivateNetworks: true`，阻止回环、RFC 1918 私网、链路本地与云元数据 IP，除非显式加白名单）。 |
| **`ask`** | 启动时 `defaultDeny: true`（预配置 `allowDomains`/`allowCidrs` 放行）。命中拦截域名或主动申请域名时，通过 **MCP Elicitation** 向用户请求当前 **Session** 级授权（无交互环境 fail-closed）。 |
| **`bypass`** | 完全放行出网（`allowNetwork: true`、`blockPrivateNetworks: false`），适用于访问本机 `127.0.0.1` 或内网服务。 |
| **`deny`** | 彻底关闭客体出网（`allowNetwork: false`）；宿主侧通过 `PtcToolBus` 执行的 **Federated MCP Server** 调用不受影响。 |

## 7. MCP-to-PTC Hub 与可逆 MCP Handoff

`nanoneko` 作为 MCP Client 连接下游 MCP 服务器（`stdio` 与 Streamable HTTP），通过 `cell.ptc.registerMcp(...)` 注册进 Nanocell `PtcToolBus`。QuickJS 与 Monty 脚本可通过 `ptc.all()`、`ptc.search(query)`、`ptc.list(namespace)` 与 `await ptc.<server>.<tool>(args)` 按需渐进发现并编程调用。

### 显式配置与可选接管

- **显式配置**：在 `~/.config/nanoneko/config.toml` 的 `[mcp.servers.<name>]` 中声明的下游 MCP 服务器将自动接入 PTC。
- **可选 MCP Handoff**：支持将 `~/.gemini/config/mcp_config.json` 或 `<workspace>/.agents/mcp_config.json` 中的已有服务器导入 `nanoneko` PTC，并可选在 Antigravity 配置中将其设为 `"disabled": true`，避免双进程冲突与工具列表冗余。
- **排除项**：Antigravity Marketplace 托管 OAuth 的插件不纳入接管，保持在 Antigravity 原生运行。

### 外部 Handoff Ledger 与安全卸载

由于 Antigravity 不提供插件卸载钩子，`nanoneko` 将 **Handoff Ledger** 持久化保存在插件目录之外的 `~/.config/nanoneko/handoff.json`，记录每个接管项的原配置文件路径、服务器名与接管前的 `disabled` 状态：

- **变更门禁**：禁止 Agent 回合内未经确认静默修改 Antigravity `mcp_config.json`；接管/释放只能通过 `nanoneko-ctl` CLI 执行，或在 MCP 工具调用中经 **MCP Elicitation** 获得用户显式确认。
- **管理与恢复命令**：
  - `nanoneko-ctl mcp adopt <name> [--workspace <path>] [--disable-agy]`
  - `nanoneko-ctl mcp release <name>`
  - `nanoneko-ctl mcp restore`（依据 **Handoff Ledger** 一键恢复全部已禁用项）
  - `nanoneko-ctl uninstall`（先执行 `mcp restore`，再调用 `agy plugin uninstall nanoneko`）

## 8. 配置分层与工作区信任

| 路径 | 职责 | 信任与优先级 |
| --- | --- | --- |
| `~/.config/nanoneko/config.toml`（或 `$NANONEKO_CONFIG`） | 用户全局配置（执行与 PTC 含 `ptc.allow_overlay_commit`、OS Sandbox 后端、网络策略、预授权挂载、直配 Federated MCP、可选 WASI ToolPack、界面语言） | 完全受信任的用户配置（`nanoneko-ctl` 与 **Sandbox Console** 共用并原子写回的单一事实源） |
| `~/.config/nanoneko/toolboxes/`（或 `$NANONEKO_TOOLBOXES_DIR`） | 持久化 WASI 0.3 **ToolPack** 安装仓库 | 位于 `${PLUGIN_ROOT}` 之外，跨插件升级保留；安装与升级强制执行 `abi = "wasip3"` / layer 1 / SHA-256 / 受保护命令校验，失败自动回滚 |
| `<workspace>/.agents/nanoneko.toml` | 可选项目级配置 | 信任门控：收紧类规则（同步模式、额外 `deny`、`deny`/`ask` 网络、关闭 `ptc.allow_overlay_commit`）自动生效；可执行 `stdio` MCP、额外宿主挂载、可选 ToolPack 或开启 `ptc.allow_overlay_commit` 须经用户显式信任 |
| `~/.config/nanoneko/handoff.json` | 持久化 **Handoff Ledger** | 位于插件目录之外，跨升级与卸载保留 |
| `~/.config/nanoneko/statusline-chain.json` | 持久化 **Status Line Chain** 账本 | 位于插件目录之外，记录原有 Antigravity CLI `statusLine` 以便原子还原 |
| `${PLUGIN_DATA}/sessions/` | 临时 `SessionStart` 会话工作区绑定与运行日志 | 插件内部运行态管理 |
| `~/.config/nanoneko/telemetry/instances/` | 瞬时每进程原子 **Telemetry Snapshot** | 在 App、CLI 与 `nanoneko-ctl` 之间共享；严格脱敏的运行态快照，退出自删并自动清理陈旧 PID/TTL |

## 9. 构建、校验与分发

`agy plugin install` 仅复制插件目录而不会执行 `npm install`，而 `@nanocell/native` 包含分平台 `.node` 原生扩展、`@nanocell/toolbox` 包含 WASI `.wasm` 组件。

- **干净源码仓**：Git 仅跟踪 TypeScript 源码、插件清单/规则/技能/代理、文档与测试，不提交 `node_modules/`、`.node` 或 `.wasm` 二进制。
- **构建与校验**：`pnpm build` 编译并组装 `dist/plugin/`；本地与 CI 均通过 `agy plugin validate --strict ./dist/plugin` 校验。
- **双分发路径**：
  1. **npm / pnpm / Vite+ 全局包（`@nanocell/agy-nanoneko`）**：通过 `npm install -g @nanocell/agy-nanoneko`、`pnpm add -g @nanocell/agy-nanoneko` 或 `vp install -g @nanocell/agy-nanoneko` 全局安装，在 `PATH` 中提供 `nanoneko-ctl`（别名 `nanoneko`），方便查看版本、升级与卸载。`nanoneko-ctl install` 自动准备当前平台的 `@nanocell/*` 运行时依赖并调用 `agy plugin install`；`nanoneko-ctl uninstall` 先恢复全部 **MCP Handoff** 记录再卸载插件，随后使用 `npm uninstall -g`、`pnpm remove -g` 或 `vp uninstall -g` 移除全局包。
  2. **离线发布包（GitHub Releases）**：GitHub Releases 提供各平台的离线 `.zip` 完整包（`darwin-arm64`、`linux-x64`、`win32-x64`）及 `SHA256SUMS.txt`；解压到 `nanoneko` 目录后运行 `agy plugin install ./nanoneko` 即可安装。
