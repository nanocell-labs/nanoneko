# nanoneko（纳米猫）

**面向 Google Antigravity 的轻量级 Nanocell 沙箱与 Programmatic Tool Calling（PTC）插件。**

[English](./README.md) | 简体中文

`nanoneko` 将 [Nanocell](https://github.com/nanocell-labs/nanocell) 的免容器、亚毫秒级沙箱与 PTC 编程调用能力以原生插件形式引入 **Antigravity App** 与 **Antigravity CLI**，并在桌面端与命令行保持完整功能对等。

## 安装与快速开始

### 推荐方式：通过 npm、pnpm 或 Vite+ 全局安装

通过 npm、pnpm 或 Vite+ 全局安装 `@nanocell/agy-nanoneko`，方便平时查看版本、升级和卸载，同时会在 `PATH` 中提供 `nanoneko-ctl`（别名 `nanoneko`）命令；随后运行 `nanoneko-ctl install`，自动准备好当前平台的 `@nanocell/*` 运行时依赖并安装到 Antigravity（App 与 CLI 自动同步）。

使用 **npm**：

```bash
npm install -g @nanocell/agy-nanoneko
nanoneko-ctl install
```

或使用 **pnpm**：

```bash
pnpm add -g @nanocell/agy-nanoneko
nanoneko-ctl install
```

或使用 **Vite+**（`vp`）：

```bash
vp install -g @nanocell/agy-nanoneko
nanoneko-ctl install
```

检查运行环境和插件安装状态：

```bash
nanoneko-ctl doctor
agy plugin list
```

### 升级

更新全局包后，重新执行一次安装命令即可同步更新插件。

使用 **npm**：

```bash
npm install -g @nanocell/agy-nanoneko@latest
nanoneko-ctl install
```

或使用 **pnpm**：

```bash
pnpm add -g @nanocell/agy-nanoneko@latest
nanoneko-ctl install
```

或使用 **Vite+**（`vp`）：

```bash
vp update -g @nanocell/agy-nanoneko
nanoneko-ctl install
```

### 卸载

先执行 `nanoneko-ctl uninstall`（会自动根据 **Handoff Ledger** 恢复之前接管的 Antigravity MCP 服务器并移除插件），再卸载全局包。

通过 **npm** 安装时：

```bash
nanoneko-ctl uninstall
npm uninstall -g @nanocell/agy-nanoneko
```

通过 **pnpm** 安装时：

```bash
nanoneko-ctl uninstall
pnpm remove -g @nanocell/agy-nanoneko
```

通过 **Vite+**（`vp`）安装时：

```bash
nanoneko-ctl uninstall
vp uninstall -g @nanocell/agy-nanoneko
```

如果是通过 GitHub Releases 离线包或源码安装的（没有全局 CLI），且没有使用过 **MCP Handoff**，直接用 Antigravity CLI 卸载即可：

```bash
agy plugin uninstall nanoneko
```

如果没有全局 CLI，但之前通过 **MCP Handoff** 接管过 MCP 服务器，请先用插件自带脚本恢复配置再卸载。

macOS / Linux：

```bash
node ~/.gemini/config/plugins/nanoneko/scripts/nanoneko-ctl.mjs mcp restore
agy plugin uninstall nanoneko
```

Windows（PowerShell）：

```powershell
node "$HOME/.gemini/config/plugins/nanoneko/scripts/nanoneko-ctl.mjs" mcp restore
agy plugin uninstall nanoneko
```

### 备选方式：从 GitHub Releases 离线安装

适合离线环境或需要用 `SHA256SUMS.txt` 校验文件的场景。从 [GitHub Releases](https://github.com/nanocell-labs/nanoneko/releases) 下载对应平台的完整压缩包（支持 `linux-x64`、`darwin-arm64`、`win32-x64`），解压到 `nanoneko` 文件夹后直接安装：

```bash
agy plugin install ./nanoneko
```

### 备选方式：从源码构建与安装

克隆仓库、安装依赖、构建插件并运行测试（可使用 `pnpm` 或 **Vite+** `vp`）：

```bash
git clone https://github.com/nanocell-labs/nanoneko.git
cd nanoneko
pnpm install
pnpm build
pnpm test
```

校验构建产物是否符合 Antigravity 插件规范：

```bash
agy plugin validate --strict ./dist/plugin
```

安装到本地 Antigravity（App 与 CLI 自动同步）：

```bash
agy plugin install ./dist/plugin
```

### 管理命令（`nanoneko-ctl`）

全局安装后，可直接通过 `nanoneko-ctl`（或简写 `nanoneko`）进行环境诊断、**ToolPack** 扩展安装更新、**Federated MCP Server** 与 **MCP Handoff** 管理以及全局配置维护，与 Antigravity App 的 **Sandbox Console** 保持 100% 功能对等。

查看运行环境、实时 **Sandbox Monitor** 状态和当前 **MCP Handoff** 状态：

```bash
nanoneko-ctl doctor
nanoneko-ctl status --watch
nanoneko-ctl mcp status
```

启用或移除可逆的 Antigravity CLI **Status Line Chain**（自动链式保留既有状态栏脚本，如用量监视器）：

```bash
nanoneko-ctl statusline install
nanoneko-ctl statusline status
nanoneko-ctl statusline uninstall
```

在持久化仓库（`~/.config/nanoneko/toolboxes/`）中安装、检查更新、原子升级或配置可选 WASI 0.3 **ToolPack**：

```bash
nanoneko-ctl toolbox list --available
nanoneko-ctl toolbox install office --preset docs
nanoneko-ctl toolbox update --check
nanoneko-ctl toolbox update --all
nanoneko-ctl toolbox config office --commands pdf,xlsx
```

管理直配 **Federated MCP Server** 与可逆 **MCP Handoff**：

```bash
nanoneko-ctl mcp discover
nanoneko-ctl mcp adopt <server-name> --disable-agy
nanoneko-ctl mcp add <name> --command node --arg ./server.mjs
nanoneko-ctl mcp test <name>
nanoneko-ctl mcp release <server-name>
nanoneko-ctl mcp restore
```

管理 `~/.config/nanoneko/config.toml` 全局偏好设置（执行与 PTC、网络策略、OS Sandbox、安全与信任、界面语言）：

```bash
nanoneko-ctl config list
nanoneko-ctl config set ptc.allow_overlay_commit true
nanoneko-ctl config set ui.locale zh-CN
nanoneko-ctl config reset
```

## 核心能力

- **双重定位 PTC 运行时（`ptc`）**：在 **Core Sandbox** 中直接运行 TypeScript/JavaScript（**QuickJS-NG + Oxc**）与 Python 3（**Monty**），既适合独立多文件批处理与结构化数据转换（内置 `zod`、`yaml`、`toml`、`papaparse`、`dayjs`、`axios`、`requests`、`difflib`、`subprocess`），也支持通过本地受控原语 `ptc.preset.{exec,grep,glob,diff,requestMount}`（及可配置的 `commit`/`discard`）、WASI **ToolPack** WIT 接口与 **Federated MCP Server** 编排调用，并由原生 Rust BM25 引擎驱动 `ptc_discover`。
- **免容器 POSIX Shell 与持久化 WASI 0.3 ToolPack（`exec`）**：亚毫秒级 Bash 5（`Brush`）管道与纯 Rust WASI 0.3 工具集（`coreutils`、`rg`、`sed`、`awk`、`jq`、`find`、`tar`、`sqlite3`、`curl`、`wget`、`xh`、只读 `git`）；通过 `~/.config/nanoneko/toolboxes/` 持久化安装与原子升级 `@nanocell/toolbox-office`、`@nanocell/toolbox-typst`、第三方 npm 包或本地 `nanocell-toolbox.toml` 目录，升级前自动执行 ABI/SHA-256/受保护命令校验，失败自动回滚。
- **可选 OS Sandbox 懒加载升级**：当遇到完整 CPython / Node 依赖或 Linux 用户态命令时，按需升级至 **OS Sandbox**（默认 `backend: 'auto'`——macOS `sandbox-exec` / Linux `bwrap`，或在 Windows/全平台直接通过 `@nanocell/native` 内置纯 Rust `crates/nanocell-os` 运行 Wasm-Linux，无需 Node.js JSPI）。
- **事务型 SQLite VFS 与 CoW 工作区隔离**：通过双通道 `SessionStart` 钩子自动挂载会话 **Workspace**，以 **Alias Mount** 强制单一 Overlay 不变量防重叠文件重复；支持 **Composite Snapshot** 存档/原子回滚、默认 `auto-commit` 同步模式（与原生构建无缝协同）及可选 `staged-cow` 隔离实验模式。
- **MCP-to-PTC Hub 与可逆 MCP Handoff**：聚合下游 `stdio` / Streamable HTTP MCP 服务为 **Federated MCP Server**（`ptc.<server>.*`），支持实时连通测试与热重连；支持接管 Antigravity 非 OAuth `mcp_config.json` 服务器并由插件目录外的 **Handoff Ledger**（`~/.config/nanoneko/handoff.json`）保障无损恢复。
- **分层安全护栏**：宿主机敏感凭证目录永久 Hard-Deny、工作区敏感文件默认保护、Workspace Trust 严格拦截未信任项目提权（含禁止未信任 `.agents/nanoneko.toml` 开启 `ptc.allow_overlay_commit`）、外部目录 **Mount Grant** 走 MCP Elicitation 审批，以及 4 种 **Network Policy Mode**（`allow` / `ask` / `bypass` / `deny`）。
- **统一 Sandbox Console（Antigravity App）与全量 CLI 对等**：Antigravity App 通过零外部 CDN 的官方 **MCP Apps**（`ui://nanoneko/monitor.html`，`aux_pane` + `global`，EN / 简体中文）提供单一四选项卡 **Sandbox Console**（`监视` [保留原只读 **Sandbox Monitor** 零设计改动]、`MCP 服务器`、`扩展工具包`、`设置`），全部管理写工具均经 `visibility: ["app"]` 与客户端 UI 能力双重隔离，对模型与 CLI 彻底不可见；Antigravity CLI 则提供可逆宽屏自适应 **Status Line Chain**（`neko`）、`nanoneko-ctl status --watch` 以及 100% 对等的 `nanoneko-ctl config / toolbox / mcp` 命令。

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
| `monitor` | Lazy（按需发现） | 打开只读 **Sandbox Monitor**（App 渲染 **MCP Apps** 面板；CLI 返回纯文本摘要） |

## 文档索引

- [架构设计文档（简体中文）](./docs/architecture.zh-CN.md) | [Architecture Specification (English)](./docs/architecture.md)
- [领域词汇表（GLOSSARY.md）](./GLOSSARY.md)
- [更新日志（简体中文）](./CHANGELOG.zh-CN.md) | [Changelog (English)](./CHANGELOG.md)
- [仓库工程规范（AGENTS.md）](./AGENTS.md)
- 架构决策记录（英文）：
  - [ADR-0001：进程外 MCP-to-PTC Hub 架构](./docs/adr/0001-out-of-process-mcp-ptc-hub.md)
  - [ADR-0002：TypeScript 运行时与 `createNanocell` 直接组合](./docs/adr/0002-typescript-runtime-and-direct-nanocell-composition.md)
  - [ADR-0003：分层挂载、单一 Overlay 不变量与外部 Handoff Ledger](./docs/adr/0003-layered-mounting-and-external-handoff-ledger.md)
  - [ADR-0004：官方扩展面沙箱可观测性与跨进程 Telemetry Snapshot](./docs/adr/0004-official-surface-sandbox-observability.md)

## 环境要求

- **Google Antigravity**（Desktop App 和/或 `agy` CLI）
- **Node.js `>=22.18.0`**（支持 Node.js 22.18+ LTS、24 LTS 与 26 LTS；纯 Rust Wasm-Linux **OS Sandbox** 由 `@nanocell/native` 原生托管，无需 WebAssembly JSPI）
- **pnpm `>=10`** 或 **Vite+（`vp`）**（可选，全局安装也可使用；从源码构建时必需）

## 许可证

[MIT](./LICENSE)
