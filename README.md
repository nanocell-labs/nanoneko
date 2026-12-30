# nanoneko

**A featherweight Nanocell sandbox & Programmatic Tool Calling (PTC) plugin for Google Antigravity.**

English | [简体中文](./README.zh-CN.md)

`nanoneko` brings [Nanocell](https://github.com/nanocell-labs/nanocell)'s containerless, sub-millisecond sandbox and PTC runtime to **Antigravity App** and **Antigravity CLI** as a native Antigravity plugin with full desktop and CLI parity.

## Installation & Quickstart

### Recommended: Install via npm, pnpm, or Vite+

Install `@nanocell/agy-nanoneko` globally so your package manager tracks versions, upgrades, and removal cleanly (keeping `nanoneko-ctl` — also aliased as `nanoneko` — on `PATH`), then stage the current-platform `@nanocell/*` runtime dependencies into Antigravity (syncs across App & CLI).

Using **npm**:

```bash
npm install -g @nanocell/agy-nanoneko
nanoneko-ctl install
```

Or using **pnpm**:

```bash
pnpm add -g @nanocell/agy-nanoneko
nanoneko-ctl install
```

Or using **Vite+** (`vp`):

```bash
vp install -g @nanocell/agy-nanoneko
nanoneko-ctl install
```

Verify the environment and plugin registration:

```bash
nanoneko-ctl doctor
agy plugin list
```

### Upgrade

Update the global package and re-sync the Antigravity plugin bundle.

Using **npm**:

```bash
npm install -g @nanocell/agy-nanoneko@latest
nanoneko-ctl install
```

Or using **pnpm**:

```bash
pnpm add -g @nanocell/agy-nanoneko@latest
nanoneko-ctl install
```

Or using **Vite+** (`vp`):

```bash
vp update -g @nanocell/agy-nanoneko
nanoneko-ctl install
```

### Uninstall

Restore any handed-off Antigravity MCP servers recorded in the **Handoff Ledger**, remove the plugin from Antigravity, and uninstall the global package.

If installed via **npm**:

```bash
nanoneko-ctl uninstall
npm uninstall -g @nanocell/agy-nanoneko
```

If installed via **pnpm**:

```bash
nanoneko-ctl uninstall
pnpm remove -g @nanocell/agy-nanoneko
```

If installed via **Vite+** (`vp`):

```bash
nanoneko-ctl uninstall
vp uninstall -g @nanocell/agy-nanoneko
```

If installed from a GitHub Release archive or from source (without the global CLI) and no MCP servers were adopted via **MCP Handoff**, uninstall directly via Antigravity CLI:

```bash
agy plugin uninstall nanoneko
```

If MCP servers were adopted via **MCP Handoff** without the global CLI installed, restore them with the bundled script before uninstalling.

On macOS / Linux:

```bash
node ~/.gemini/config/plugins/nanoneko/scripts/nanoneko-ctl.mjs mcp restore
agy plugin uninstall nanoneko
```

On Windows (PowerShell):

```powershell
node "$HOME/.gemini/config/plugins/nanoneko/scripts/nanoneko-ctl.mjs" mcp restore
agy plugin uninstall nanoneko
```

### Alternative: Offline Install from GitHub Releases

For offline environments or when verifying checksums against `SHA256SUMS.txt`, download the matching self-contained archive (`linux-x64`, `darwin-arm64`, or `win32-x64`) from [GitHub Releases](https://github.com/nanocell-labs/nanoneko/releases), extract it into a folder named `nanoneko`, and install that directory:

```bash
agy plugin install ./nanoneko
```

### Alternative: Build & Install from Source

Clone the repository, install dependencies, build the plugin bundle, and run tests (using `pnpm` or **Vite+** `vp`):

```bash
git clone https://github.com/nanocell-labs/nanoneko.git
cd nanoneko
pnpm install
pnpm build
pnpm test
```

Strictly validate the assembled native Antigravity plugin:

```bash
agy plugin validate --strict ./dist/plugin
```

Install locally into Antigravity (syncs across App & CLI):

```bash
agy plugin install ./dist/plugin
```

### Management CLI (`nanoneko-ctl`)

Run diagnostics and manage **ToolPacks**, **Federated MCP Servers**, **MCP Handoff**, and global settings using `nanoneko-ctl` (or its shorthand alias `nanoneko`)—100% functionally equivalent to the Antigravity App **Sandbox Console**.

Inspect runtime readiness, live **Sandbox Monitor** status, and active **MCP Handoff** state:

```bash
nanoneko-ctl doctor
nanoneko-ctl status --watch
nanoneko-ctl mcp status
```

Enable or remove the reversible Antigravity CLI **Status Line Chain** (preserves existing scripts such as usage monitors):

```bash
nanoneko-ctl statusline install
nanoneko-ctl statusline status
nanoneko-ctl statusline uninstall
```

Install, check updates, atomically upgrade, or configure optional WASI 0.3 **ToolPacks** in the persistent store (`~/.config/nanoneko/toolboxes/`):

```bash
nanoneko-ctl toolbox list --available
nanoneko-ctl toolbox install office --preset docs
nanoneko-ctl toolbox update --check
nanoneko-ctl toolbox update --all
nanoneko-ctl toolbox config office --commands pdf,xlsx
```

Manage direct **Federated MCP Servers** and reversible **MCP Handoff**:

```bash
nanoneko-ctl mcp discover
nanoneko-ctl mcp adopt <server-name> --disable-agy
nanoneko-ctl mcp add <name> --command node --arg ./server.mjs
nanoneko-ctl mcp test <name>
nanoneko-ctl mcp release <server-name>
nanoneko-ctl mcp restore
```

Manage global preferences in `~/.config/nanoneko/config.toml` (Execution/PTC, Network, OS Sandbox, Security/Trust, UI Locale):

```bash
nanoneko-ctl config list
nanoneko-ctl config set ptc.allow_overlay_commit true
nanoneko-ctl config set ui.locale zh-CN
nanoneko-ctl config reset
```

## Key Capabilities

- **Dual-Purpose PTC Runtimes (`ptc`)**: Execute TypeScript/JavaScript (**QuickJS-NG + Oxc**) and Python 3 (**Monty**) programs directly in the **Core Sandbox** for both standalone local multi-file batch transforms/structured parsing (`zod`, `yaml`, `toml`, `papaparse`, `dayjs`, `axios`, `requests`, `difflib`, `subprocess`) and `ptc.*` orchestration—complete with policy-enforced local `ptc.preset.{exec,grep,glob,diff,requestMount}` primitives (plus opt-in `commit`/`discard` gated behind `ptc.allow_overlay_commit`), WASI **ToolPack** WIT interfaces, **Federated MCP Servers**, and native Rust BM25 `ptc_discover` search.
- **Containerless POSIX Shell & WASI 0.3 ToolPacks (`exec`)**: Sub-millisecond Bash 5 (`Brush`) pipelines and pure-Rust WASI 0.3 CLI tools (`coreutils`, `rg`, `sed`, `awk`, `jq`, `find`, `tar`, `sqlite3`, `curl`, `wget`, `xh`, read-only `git`), extensible via persistent `~/.config/nanoneko/toolboxes/` packs (`@nanocell/toolbox-office`, `@nanocell/toolbox-typst`, third-party npm packages, or local `nanocell-toolbox.toml` directories) with SHA-256/ABI validation and atomic rollback on upgrade failure.
- **Optional OS Sandbox Fallback**: Lazily escalates Linux or full CPython/Node workloads to **OS Sandbox** (`backend: 'auto'` by default — macOS `sandbox-exec` / Linux `bwrap`, or pure-Rust `crates/nanocell-os` Wasm-Linux via `@nanocell/native` across Windows/macOS/Linux with zero Node.js JSPI requirement).
- **Transactional SQLite VFS & Copy-on-Write Isolation**: Automatic session **Workspace** mounting via dual-channel `SessionStart` hook, Single-Overlay **Alias Mount** deduplication, **Composite Snapshots** with atomic rollback, default `auto-commit` **Workspace Sync Mode** (for seamless **Native Execution** builds), and opt-in `staged-cow` experimentation.
- **MCP-to-PTC Hub & Reversible MCP Handoff**: Connect downstream `stdio` and Streamable HTTP MCP servers as **Federated MCP Servers** (`ptc.<server>.*`) with live connectivity testing and hot-reconciliation, plus opt-in adoption of non-OAuth Antigravity `mcp_config.json` servers backed by an external **Handoff Ledger** (`~/.config/nanoneko/handoff.json`).
- **Layered Security Guardrails**: Permanent hard-deny rules for host credential stores, default workspace secret protection, Workspace Trust enforcement (blocking untrusted `.agents/nanoneko.toml` privilege widening including `ptc.allow_overlay_commit`), interactive **Mount Grants** via MCP Elicitation, and configurable **Network Policy Modes** (`allow` with SSRF protection by default, plus `ask`, `bypass`, and `deny`).
- **Unified Sandbox Console (Antigravity App) & Full CLI Parity**: Antigravity App opens a single four-tab **Sandbox Console** (`Monitor` [unmodified read-only **Sandbox Monitor**], `MCP Servers`, `ToolPacks`, `Settings`) via official zero-CDN **MCP Apps** (`ui://nanoneko/monitor.html`, `aux_pane` + `global`, EN / Simplified Chinese) with dual-gated app-only management tools completely hidden from models and CLI clients; Antigravity CLI pairs a reversible width-adaptive **Status Line Chain** (`neko`) and `nanoneko-ctl status --watch` with 100% equivalent `nanoneko-ctl config / toolbox / mcp` commands.

## Execution Boundary

`nanoneko` coexists alongside Antigravity's built-in tools:

- **Use `nanoneko`**: Multi-step PTC orchestration, high-volume data filtering, federated MCP composition, fast cross-platform Bash/WASI pipelines, and CoW snapshot experiments.
- **Keep in Native Execution (`run_command`)**: Host-native toolchain builds and system daemons (`cargo`, `dotnet`/`msbuild`, `xcodebuild`, native `gcc`/`clang`, `docker`, GPU/CUDA).

## Tool Surface (`nanoneko_sandbox`)

| Tool | Loading | Purpose |
| --- | --- | --- |
| `ptc` | Eager | Execute TS/JS (QuickJS) or Python (Monty) PTC programs with `ptc.*` and VFS access |
| `exec` | Eager | Execute Bash 5 / WASI 0.3 pipelines (with optional lazy **OS Sandbox** escalation) |
| `ptc_discover` | Lazy | Search and inspect registered `ptc.*` namespaces and schemas |
| `snapshot` | Lazy | Create, list, diff, rollback, commit, or discard **Composite Snapshots** and **Overlays** |
| `mount` | Lazy | List, request (via MCP Elicitation), or unmount extra **Host Mounts** |
| `session` | Lazy | Inspect or reset a **Session** and toggle sync, network, or OS Sandbox modes |
| `monitor` | Lazy | Open the read-only **Sandbox Monitor** (**MCP Apps** in App; plain-text summary in CLI) |

## Documentation

- [Architecture Specification](./docs/architecture.md) ([简体中文](./docs/architecture.zh-CN.md))
- [Domain Glossary](./GLOSSARY.md)
- [Changelog](./CHANGELOG.md) ([简体中文](./CHANGELOG.zh-CN.md))
- [Repository Standards & Guidelines](./AGENTS.md)
- Architectural Decision Records:
  - [ADR-0001: Out-of-Process MCP-to-PTC Hub](./docs/adr/0001-out-of-process-mcp-ptc-hub.md)
  - [ADR-0002: TypeScript Runtime & Direct `createNanocell` Composition](./docs/adr/0002-typescript-runtime-and-direct-nanocell-composition.md)
  - [ADR-0003: Layered Mounting & External Handoff Ledger](./docs/adr/0003-layered-mounting-and-external-handoff-ledger.md)
  - [ADR-0004: Official-Surface Sandbox Observability & Cross-Process Telemetry Snapshots](./docs/adr/0004-official-surface-sandbox-observability.md)

## Requirements

- **Google Antigravity** (Desktop App and/or `agy` CLI)
- **Node.js `>=22.18.0`** (Node.js 22.18+ LTS, 24 LTS, or 26 LTS — pure-Rust Wasm-Linux **OS Sandbox** runs inside `@nanocell/native` with zero JSPI requirement)
- **pnpm `>=10`** or **Vite+ (`vp`)** (optional for global install; required for building from source)

## License

[MIT](./LICENSE)
