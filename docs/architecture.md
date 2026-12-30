# Architecture

[简体中文](./architecture.zh-CN.md)

This document defines the architecture, runtime model, security boundaries, protocol surface, and distribution design of **nanoneko**, a native Google Antigravity plugin powered by **Nanocell**.

For canonical terminology, see [`GLOSSARY.md`](../GLOSSARY.md). For major architectural trade-offs, see [`docs/adr/`](./adr/).

## 1. System Overview & Positioning

`nanoneko` extends **Antigravity App** and **Antigravity CLI** with containerless, sub-millisecond sandbox execution and Programmatic Tool Calling (PTC) while preserving full feature parity across desktop and terminal surfaces:

- **Coexistence with built-in tools**: `nanoneko` runs alongside Antigravity's native tools rather than intercepting or replacing them.
- **Explicit Native Execution boundary**: Workloads requiring host-installed native toolchains, compilers, or system daemons (`cargo`, `dotnet`/`msbuild`, `xcodebuild`, native `gcc`/`clang`, `docker`, GPU/CUDA) MUST remain in **Native Execution** (`run_command`).
- **Out-of-process MCP-to-PTC Hub**: Antigravity does not provide an in-process plugin hook or reverse RPC channel to invoke built-in Antigravity tools from a plugin (see [ADR-0001](./adr/0001-out-of-process-mcp-ptc-hub.md)). Instead, `nanoneko` exposes a local `stdio` MCP server backed by Nanocell that lets PTC programs compose sandbox VFS/shell primitives, optional WASI 0.3 toolboxes, policy-guarded HTTP, and **Federated MCP Servers** (`ptc.<server>.*`).
- **Desktop/CLI parity**: All capabilities operate over standard MCP plain-text + `structuredContent` responses and MCP Elicitation without relying on App-only Sidecars or desktop-only UI.

```text
+-------------------------------------------------------------------+
|               Google Antigravity (App / CLI)                      |
|  Built-in tools (Native Execution)  |  Plugin: nanoneko           |
|  read_file / edit_file / run_command|  - rules/AGENTS.md          |
|  search_web / browser_* / subagents |  - skills/* + agents/*      |
|                                     |  - hooks.json (SessionStart)|
+-------------------------------------+-----------------------------+
                                      | stdio MCP (nanoneko_sandbox)
                                      v
+-------------------------------------------------------------------+
|                nanoneko MCP Server (Node.js / TS)                 |
| Eager: ptc, exec | Lazy: ptc_discover, snapshot, mount, session,  |
|                          monitor (+ UI-gated app-only console_*)  |
|  - SessionManager (keyed by rootConversationId)                   |
|  - SandboxTelemetryCollector -> per-PID Telemetry Snapshots       |
|  - Shared Management Services (config / toolbox / mcp)            |
|  - MountLayout + PathMapper + buildMirroredPolicy (Single-Overlay)|
|  - AccessGrantStore (MCP Elicitation + Hard-Deny)                 |
|  - NetworkPolicyManager (allow / ask / bypass / deny)             |
|  - McpFederationHub + External Handoff Ledger                     |
+-----------------------+---------------------------+---------------+
                        |                           |
                        v                           v
          +---------------------------+   +-----------------------+
          |   Nanocell Core Sandbox   |   |  Federated MCP Hub    |
          | - QuickJS-NG + Oxc (TS/JS)|   |  stdio / Streamable   |
          | - Monty (Python 3)        |   |  HTTP downstream MCPs |
          | - Brush Bash 5 + WASI 0.3 |   |  -> ptc.<server>.*    |
          | - Transactional SQLite VFS|   +-----------------------+
          +-------------+-------------+
                        | lazy escalation (runtime: 'os' / auto)
                        v
          +---------------------------+
          |   Optional OS Sandbox     |
          | - Native: Seatbelt / bwrap|
          | - Wasm-Linux: Rust N-API  |
          |   (crates/nanocell-os)    |
          +---------------------------+
```

## 2. Native Antigravity Plugin Structure

Built artifacts are emitted into `dist/plugin/` conforming to the native Antigravity plugin manifest (`https://antigravity.google/schemas/v1/plugin.json`) and validated with `agy plugin validate --strict`:

```text
dist/plugin/
├── plugin.json                        # Native Antigravity manifest (name: "nanoneko")
├── README.md                          # Plugin overview rendered in Antigravity UI
├── assets/
│   └── logo.svg                       # 1:1 square icon legible in light & dark themes
├── mcp_config.json                    # Server key "sandbox" ("command": "node", ${PLUGIN_ROOT}, ${PLUGIN_DATA})
├── hooks.json                         # SessionStart hook (relative path: "node ./scripts/session-start.mjs")
├── rules/
│   └── AGENTS.md                      # Concise (< 2 KB) always-on boundary & usage rule
├── skills/
│   ├── nanoneko-ptc/SKILL.md          # QuickJS/Monty PTC patterns & progressive discovery
│   ├── nanoneko-sandbox/SKILL.md      # CoW staged mode, snapshots, OS Sandbox, mount grants
│   └── nanoneko-handoff/SKILL.md      # Adopting/releasing Antigravity MCP servers & safe uninstall
├── agents/
│   └── sandbox-worker.md              # Optional isolated agent (omits run_command & host write tools)
└── scripts/
    ├── mcp-server.mjs                 # Bundled MCP server entrypoint
    ├── session-start.mjs              # SessionStart hook script
    ├── statusline.mjs                 # Zero-external CLI statusLine renderer
    └── nanoneko-ctl.mjs               # Local management CLI (status, statusline, handoff, install, uninstall)
```

- `mcp_config.json` uses `"command": "node"` so Antigravity Desktop App can fall back to its bundled Node.js runtime if `node` is not on `PATH`, while setting `timeoutSeconds: 600` and marking `ptc` and `exec` as `eager: true`.
- No `sidecars/` directory is bundled because Antigravity CLI and workspace plugins do not execute sidecars.

## 3. Execution Runtime & Tech Stack

`nanoneko` is built in TypeScript on Node.js (`>=22.18.0`) using `@nanocell/core` (which bundles pure-Rust `crates/nanocell-os` inside `@nanocell/native` with zero Node.js JSPI requirement), modular helpers from `@nanocell/harness-runtime`, and `@modelcontextprotocol/sdk`.

### Direct `createNanocell` Composition

Instead of wrapping `HarnessCell` (which disables **OS Sandbox** via `os: false`), `nanoneko` creates each **Session** directly via `createNanocell({ workDir, homeDir, os, limits, policy, plugins })` and composes `MountLayout`, `PathMapper`, `buildMirroredPolicy`, and `AccessGrantStore` around it (see [ADR-0002](./adr/0002-typescript-runtime-and-direct-nanocell-composition.md)).

### Core Sandbox vs. Optional OS Sandbox

- **Core Sandbox** (default, ~28 MiB footprint, zero VM boot):
  - **QuickJS-NG + Oxc**: In-process TypeScript/JavaScript execution (~0.6 ms) with `ptc.*`, VFS stdlib, and policy-guarded `fetch`/`axios`.
  - **Monty**: In-process Python 3 micro-VM (~0.1 ms) with `ptc.*`, VFS stdlib, and policy-guarded `requests`/`urllib3`/`urllib`.
  - **Brush Bash 5 + WASI 0.3 Toolbox**: Pure-Rust WASI 0.3 CLI toolchain (`coreutils`, `rg`, `sed`, `awk`, `jq`, `find`, `tar`, `curl`, `wget`, `xh`, read-only `git`, and in-process `node`/`python3` bridges) running on Wasmtime with Cranelift AOT caching.
  - **Optional WASI ToolPacks**: `@nanocell/toolbox-office` (PDF/XLSX/DOCX/PPTX/diagrams/images), `@nanocell/toolbox-typst`, third-party npm packages, or local `nanocell-toolbox.toml` directories installed in `~/.config/nanoneko/toolboxes/` (outside `${PLUGIN_ROOT}`) and loaded on demand with both CLI commands and typed WASI 0.3 WIT **PTC Tools**.
- **OS Sandbox** (lazy-booted only on explicit `runtime: 'os'` or automatic escalation, default `backend: 'auto'`):
  - On macOS/Linux, `'auto'` selects `NativeOsSandboxRuntime` (`sandbox-exec` / `bwrap`, ~10 ms).
  - On Windows (where `NativeOsSandboxRuntime` has no driver) or when configured as `backend: 'wasm-os'`, `nanoneko` lazily boots pure-Rust `crates/nanocell-os` (`NativeRustOsSandbox` via `@nanocell/native`, running `@nanocell/unkernel` on Wasmtime 52 with Cranelift JIT, 9P2000.L over `SharedVfs`/`PolicyVfs`, and SLiRP `NetworkPolicy`) across Node.js 22.18+ with zero JSPI requirement.
  - Can be disabled completely with `os.enabled = false` for pure Core Sandbox deployments.

### Resource & Output Limits

| Limit | Default | Notes |
| --- | --- | --- |
| Per-tool WASI memory cap | `256 MiB` | Applied to each WASI tool invocation |
| QuickJS heap limit | `64 MiB` | Per PTC execution |
| Tool output truncation | `1 MiB` | Aligns with Antigravity's 1 MiB persisted tool result limit |
| Execution timeout | `60 s` (max `600 s`) | Aligns with `mcp_config.json` `timeoutSeconds: 600` |
| Ephemeral `/tmp` quota | `64 MiB` / `4096` nodes | In-memory VFS, never written to host |

## 4. MCP Tool Surface

Antigravity automatically namespaces plugin servers as `<plugin-name>_<server-key>`. With plugin `name: "nanoneko"` and server key `"sandbox"`, the effective server name is `nanoneko_sandbox` and eager tools are exposed directly as `mcp_nanoneko_sandbox_<tool>`.

### Eager Tools (`eager: true` + `_meta["antigravity/alwaysLoad"]: true`)

1. **`ptc`**: Dual-purpose TypeScript/JavaScript (QuickJS-NG + Oxc) and Python 3 (Monty) PTC runtime inside the active **Session** — suited for both standalone local multi-file batch inspection/refactoring & structured data parsing and programmatic orchestration of `ptc.*` tools: policy-enforced local `ptc.preset.{exec,grep,glob,diff,requestMount}` (plus opt-in `commit`/`discard` only when `[ptc] allow_overlay_commit = true`), enabled WASI **ToolPack** WIT interfaces, and **Federated MCP Servers**. Supports `language: 'ts' | 'js' | 'py'`, optional `cwd`, `timeoutMs`, `atomic`, `sessionId`, `workspace`, and `requestNetworkDomains`.
2. **`exec`**: Executes Bash 5 / WASI 0.3 shell pipelines (or explicit **OS Sandbox** commands) inside the active **Session**. Supports `runtime: 'auto' | 'bash' | 'os'`, `cwd`, `stdin`, `env`, `timeoutMs`, `atomic`, `rollbackOnNonZeroExit`, `requestNetworkDomains`, `sessionId`, and `workspace`.

### Lazy Tools (Loaded On Demand via `call_mcp_tool`)

3. **`ptc_discover`**: Progressive discovery over registered `ptc.*` namespaces without running guest code — actions: `all`, `list(namespace)`, `search(query, limit?, namespace?)` (backed by Nanocell's native Rust BM25 search engine), and `stubs(namespace, language)`.
4. **`snapshot`**: Manages **Composite Snapshots** and **Overlay** state — actions: `create`, `list`, `diff`, `rollback`, `commit`, `discard`.
5. **`mount`**: Manages **Host Mounts** and **Mount Grants** — actions: `list`, `request` (triggers MCP Elicitation for paths outside the **Workspace**), `unmount`.
6. **`session`**: Inspects and configures **Session** state — actions: `info`, `reset`, `set_sync_mode` (`auto-commit` | `staged-cow`), `set_network_mode` (`allow` | `ask` | `bypass` | `deny`), `set_os_backend` (`auto` | `native` | `wasm-os` | `off`), and `handoff_status`.
7. **`monitor`**: **Sandbox Console** / **Sandbox Monitor** entrypoint accepting `{}` — returns a plain-text status summary plus structured cross-process telemetry, and declares `ui://nanoneko/monitor.html` (`aux_pane` with `tabKey: "resourceUri"` and `global` entrypoints, titled `Sandbox Console`, default-deny `csp: {}`) for Antigravity App **MCP Apps**. The single App view hosts four tabs (`Monitor` [preserving the unmodified read-only **Sandbox Monitor** view], `MCP Servers`, `ToolPacks`, and `Settings`). Four internal app-only tools (`monitor_poll`, `console_config`, `console_mcp`, `console_toolbox`) are doubly gated by `_meta.ui.visibility: ["app"]` AND server-side `io.modelcontextprotocol/ui` capability checks (hidden from `tools/list` and hard-rejected on `tools/call` for non-UI CLI clients and LLM agents; see [ADR-0004](./adr/0004-official-surface-sandbox-observability.md) and [ADR-0006](./adr/0006-sandbox-console-and-unified-extension-management.md)).

Every tool returns readable plain-text `content` alongside typed `structuredContent` so CLI and App receive complete information without requiring custom UI frames.

## 5. Session Binding, 4-Layer Mounting & Single-Overlay Invariant

### Automatic Workspace Binding

Because a global plugin's `stdio` MCP server starts with `cwd = <plugin-root>`, `nanoneko` binds active workspaces via two cooperative channels:

1. **`SessionStart` hook (`hooks.json`)**: Captures `rootConversationId` (falling back to `conversationId`), `workspacePaths`, and `cwd` from Antigravity's stdin payload, writes a session record under `${PLUGIN_DATA}/sessions/<id>.json`, and emits a dual-channel protojson payload: a compact 4-line model-visible `systemMessage` (session binding, active `ptc.*` namespaces, and routing triggers) plus a zero-model-token `metadata.user_markdown` banner emitted only when unadopted non-OAuth Antigravity MCP servers are detected. Using `rootConversationId` allows a conversation and its subagents to share one **Session**.
2. **Explicit tool parameter fallback**: Every MCP tool accepts optional `sessionId` and `workspace` parameters so `nanoneko` still functions cleanly if hooks are disabled or in multi-workspace sessions.

### 4-Layer Mount Topology

| Layer | Guest Path | Mode | Behavior |
| --- | --- | --- | --- |
| **1. Primary Workspace** | `~/workspace` (`/home/agent/workspace`) | `cow` | Primary `workspacePaths[0]`; bidirectional mirror symlinks (`<hostPath>` and `/host/<posixPath>`) enabled so host paths (including Windows `D:\...` -> `/mnt/d/...`) resolve identically |
| **2. Secondary Workspaces** | `/host/<posixHostPath>` | `cow` | Additional multi-root `workspacePaths[1..]` with mirror symlinks |
| **3. Ephemeral `/tmp`** | `/tmp` | `memory` | Bounded in-memory VFS (`64 MiB` / `4096` nodes); never persists to disk or enters **Overlay** diffs |
| **4. Extra Host Mounts** | `/host/<posixHostPath>` | `ro` / `cow` | Explicit-only via user config pre-approval or runtime **Mount Grant** (`AccessGrantStore` + MCP Elicitation; file requests auto-promote to their parent directory) |

Host root `/` (`mountHostRoot`) and `~/.gemini/antigravity*` are **never** mounted by default. Read-only `~/.agents/skills` mounting is opt-in via configuration.

### Single-Overlay Invariant

To guarantee that overlapping **Workspace** and external mounts never produce duplicate file views or conflicting CoW commits (see [ADR-0003](./adr/0003-layered-mounting-and-external-handoff-ledger.md)):

- **Descendant / duplicate request**: If a requested host directory is equal to or inside an existing mount, `nanoneko` reuses the existing mount (upgrading `ro -> cow` in place if needed) and returns the canonical guest subpath.
- **Ancestor request wrapping an active mount**: When a granted directory is an ancestor of an already-mounted **Workspace** (for example, granting `/repo` when `/repo/apps/web` is already mounted at `~/workspace`), `nanoneko` mounts `/repo` at `/host/repo` and immediately attaches an **Alias Mount** (`cell.mountAlias('/host/repo/apps/web', '/home/agent/workspace')`). Longest-prefix matching routes both paths to the single authoritative **Overlay**, and snapshot/diff/commit automatically exclude **Alias Mounts**.
- **Nested multi-root `workspacePaths`**: Paths are canonicalized with `realpath` and deduplicated/aliased deterministically from shallowest to deepest.

### Workspace Sync Mode

- **`auto-commit` (default)**: Commits dirty CoW **Overlay** changes to the host **Workspace** after each successful execution so Antigravity's native `read_file`, `edit_file`, **Native Execution** builds (`cargo`, `dotnet`, etc.), and diff review stay immediately consistent. Single-command `atomic: true` rollback and explicit **Composite Snapshots** remain available.
- **`staged-cow` (opt-in)**: Holds all changes inside the **Overlay** until explicitly committed (`snapshot(action: "commit")`) or discarded (`snapshot(action: "discard")`), suitable for isolated experiments.

### Hard-Deny & Secret Protections

All policy rules are mirrored across canonical guest paths and every symlink/mount alias via `buildMirroredPolicy`:

- **Permanent Hard-Deny host paths** (cannot be approved even via MCP Elicitation): `~/.ssh`, `~/.gnupg`, `~/.aws`, `~/.kube`, `~/.git-credentials`, `~/.gemini/antigravity`, `~/.gemini/antigravity-cli`, and `~/.config/nanoneko/handoff.json`.
- **Default Workspace secret denials** (configurable override): `.env`, `.env.*` (excluding `.env.example`, `.env.sample`, `.env.template`), `*.pem`, and `*.key`.

## 6. Network Policy Modes

Guest outbound network access (QuickJS `fetch`/`axios`, Monty `requests`/`urllib`, WASI `curl`/`wget`/`xh`, and OS Sandbox networking) is governed by four **Network Policy Modes** backed by Nanocell's `NetworkPolicy` (with DNS-pinned dialing and `NetworkBlockTracker`):

| Mode | Behavior |
| --- | --- |
| **`allow`** *(default)* | Public HTTP/HTTPS allowed (`allowNetwork: true`) with SSRF protection enabled (`blockPrivateNetworks: true`, blocking loopback, RFC 1918, link-local, and cloud metadata IPs unless explicitly allowlisted). |
| **`ask`** | Starts with `defaultDeny: true` (pre-configured `allowDomains`/`allowCidrs` pass). Blocked destinations or proactive domain requests trigger **MCP Elicitation** to approve domain access for the current **Session** (fail-closed when non-interactive). |
| **`bypass`** | Unrestricted outbound (`allowNetwork: true`, `blockPrivateNetworks: false`) for calling local development servers (`127.0.0.1`) or private LAN services. |
| **`deny`** | Guest network fully disabled (`allowNetwork: false`). Host-side **Federated MCP Server** calls over `PtcToolBus` continue working normally. |

## 7. MCP-to-PTC Hub & Reversible MCP Handoff

`nanoneko` connects to downstream MCP servers (`stdio` and Streamable HTTP) as an MCP client and registers their tools into Nanocell's `PtcToolBus` via `cell.ptc.registerMcp(...)`. Scripts inside QuickJS or Monty discover and invoke them via `ptc.all()`, `ptc.search(query)`, `ptc.list(namespace)`, and `await ptc.<server>.<tool>(args)` with progressive disclosure.

### Explicit Configuration & Opt-In Adoption

- **Explicit config**: Downstream MCP servers declared under `[mcp.servers.<name>]` in `~/.config/nanoneko/config.toml` are federated automatically.
- **Opt-in MCP Handoff**: Users may adopt existing servers from `~/.gemini/config/mcp_config.json` or `<workspace>/.agents/mcp_config.json` into `nanoneko` PTC and optionally disable Antigravity's direct registration (`"disabled": true`) to avoid duplicate processes and tool-list clutter.
- **Exclusions**: Antigravity Marketplace OAuth-managed plugins are excluded from handoff because their OAuth tokens are managed internally by Antigravity.

### External Handoff Ledger & Safe Uninstallation

Because Antigravity provides no `PluginUninstall` hook, `nanoneko` stores its **Handoff Ledger** outside the plugin directory at `~/.config/nanoneko/handoff.json`, recording each handed-off server's target config path, server name, and pre-handoff `disabled` value:

- **Mutation gate**: Antigravity's `mcp_config.json` is never modified silently during an agent turn. Handoff mutations occur only via `nanoneko-ctl` CLI commands or MCP tool invocations explicitly confirmed by the user through **MCP Elicitation**.
- **Commands & restoration**:
  - `nanoneko-ctl mcp adopt <name> [--workspace <path>] [--disable-agy]`
  - `nanoneko-ctl mcp release <name>`
  - `nanoneko-ctl mcp restore` (re-enables all handed-off servers recorded in the **Handoff Ledger**)
  - `nanoneko-ctl uninstall` (runs `mcp restore` first, then executes `agy plugin uninstall nanoneko`)

## 8. Configuration Hierarchy & Workspace Trust

| Path | Role | Trust & Precedence |
| --- | --- | --- |
| `~/.config/nanoneko/config.toml` (or `$NANONEKO_CONFIG`) | Global user configuration (Execution/PTC incl. `ptc.allow_overlay_commit`, OS Sandbox backend, network policy, pre-approved mounts, explicit Federated MCP servers, optional WASI ToolPacks, UI locale) | Fully trusted user config (single source of truth written atomically by `nanoneko-ctl` and **Sandbox Console**) |
| `~/.config/nanoneko/toolboxes/` (or `$NANONEKO_TOOLBOXES_DIR`) | Persistent user-installed WASI 0.3 **ToolPack** store | External to `${PLUGIN_ROOT}`; survives plugin upgrades; validated (`abi = "wasip3"`, layer 1 component, SHA-256, protected-command guard) with atomic rollback on upgrade failure |
| `<workspace>/.agents/nanoneko.toml` | Optional project-scoped overrides | Trust-gated: narrowing rules (sync mode, stricter `deny` paths, network `deny`/`ask`, disabling `ptc.allow_overlay_commit`) apply automatically; executable `stdio` MCP servers, extra host mounts, optional ToolPacks, or enabling `ptc.allow_overlay_commit` require explicit user trust |
| `~/.config/nanoneko/handoff.json` | Persistent **Handoff Ledger** | External to plugin dir; survives upgrades and uninstallation |
| `~/.config/nanoneko/statusline-chain.json` | Persistent **Status Line Chain** ledger | External to plugin dir; records pre-existing Antigravity CLI `statusLine` for atomic restoration |
| `${PLUGIN_DATA}/sessions/` | Ephemeral `SessionStart` session-to-workspace bindings & runtime logs | Managed internally by the plugin |
| `~/.config/nanoneko/telemetry/instances/` | Ephemeral per-PID atomic **Telemetry Snapshots** | Shared across App, CLI, and `nanoneko-ctl`; redacted runtime-only snapshots removed on exit and pruned on stale PID/TTL |

## 9. Build, Validation & Distribution

`agy plugin install` copies plugin files without running `npm install`, while `@nanocell/native` depends on platform-specific `.node` addons and `@nanocell/toolbox` ships WASI `.wasm` components.

- **Clean source repository**: Git tracks only TypeScript source, plugin manifests/rules/skills/agents, docs, and tests (no `node_modules/`, `.node`, or `.wasm` binaries).
- **Build & validation**: `pnpm build` compiles TypeScript and assembles `dist/plugin/`; CI and local verification run `agy plugin validate --strict ./dist/plugin`.
- **Dual distribution**:
  1. **Global npm / pnpm / Vite+ package (`@nanocell/agy-nanoneko`)**: Installing globally via `npm install -g @nanocell/agy-nanoneko`, `pnpm add -g @nanocell/agy-nanoneko`, or `vp install -g @nanocell/agy-nanoneko` puts `nanoneko-ctl` (aliased as `nanoneko`) on `PATH` for straightforward version tracking, upgrades, and uninstallation. `nanoneko-ctl install` stages current-platform `@nanocell/*` runtime dependencies into a plugin payload and runs `agy plugin install`; `nanoneko-ctl uninstall` restores any **MCP Handoff** entries before uninstalling the plugin, followed by removing the global package (`npm uninstall -g`, `pnpm remove -g`, or `vp uninstall -g`).
  2. **Offline Release archives (GitHub Releases)**: GitHub Releases publish standalone per-platform `.zip` bundles (`darwin-arm64`, `linux-x64`, `win32-x64`) alongside `SHA256SUMS.txt`. Extract the matching archive into a `nanoneko` folder and install it via `agy plugin install ./nanoneko`.
