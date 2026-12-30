# Changelog

English | [简体中文](./CHANGELOG.zh-CN.md)

All notable changes to `nanoneko` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.3.0] - 2026-12-30

### Added

- **Unified Antigravity App Sandbox Console (`Monitor` | `MCP Servers` | `ToolPacks` | `Settings`)**:
  - Promoted `ui://nanoneko/monitor.html` (`monitor` tool, `aux_pane` + `global`, zero-CDN `csp: {}`, EN / Simplified Chinese) into a four-tab **Sandbox Console** while preserving the existing read-only **Sandbox Monitor** tab design unchanged.
  - Added dual-gated app-only management tools (`console_config`, `console_mcp`, `console_toolbox`, alongside `monitor_poll`) protected by both `_meta.ui.visibility: ["app"]` and server-side `io.modelcontextprotocol/ui` capability checks so non-UI CLI clients and models can neither list nor call them.
  - Added live **Federated MCP Server** hot-reconciliation (`McpFederationHub.rebindAllSessions`) and idle-session-guarded **ToolPack** reloads (`SessionManager.reloadIdleSessions`, protecting busy and dirty-overlay sessions).
- **Persistent ToolPack Store, Atomic Config Writer & 100% CLI Parity (`nanoneko-ctl`)**:
  - Added canonical atomic TOML writing (`src/config/writer.ts`) with round-trip schema validation and `[ui] locale` persistence.
  - Added persistent `~/.config/nanoneko/toolboxes/` **ToolPack** management (official `@nanocell/toolbox-office` and `@nanocell/toolbox-typst` catalog, third-party `--ignore-scripts` npm packages, and local `nanocell-toolbox.toml` directories) with manual update checks and atomic validated upgrades (`abi = "wasip3"`, WASI 0.3 Component layer 1, SHA-256, protected-command guard, automatic rollback on failure, and filter-drift warnings).
  - Added `nanoneko-ctl config {list|get|set|unset|reset|path}`, `nanoneko-ctl toolbox {list|install|update|uninstall|enable|disable|config}`, expanded `nanoneko-ctl mcp {status|discover|adopt|release|restore|add|remove|enable|disable|test}`, interactive TTY **ToolPack** opt-in during `nanoneko-ctl install` (`--toolboxes` / `--no-toolboxes`), and enriched `nanoneko-ctl doctor` reporting.
- **Dual-Purpose PTC Primitives & Context-First Guidance**:
  - Registered four policy-enforced local primitives (`ptc.preset.exec`, `ptc.preset.grep`, `ptc.preset.glob`, `ptc.preset.diff`), plus opt-in `ptc.preset.commit` / `ptc.preset.discard` gated behind `[ptc] allow_overlay_commit = false` with Workspace Trust protection against untrusted project widening.
  - Upgraded `SessionStart` hook to dual-channel protojson (compact 4-line model-visible `systemMessage` + zero-model-token `metadata.user_markdown` banner for unadopted non-OAuth Antigravity MCP servers) and refreshed L1 tool descriptions, `AGENTS.md`, `nanoneko-ptc` skill, and `sandbox-worker` prompt.

### Changed

- **Upstream `@nanocell/core@^0.4.4`, Pure-Rust OS Sandbox & Native BM25 Discovery**:
  - Upgraded `@nanocell/core` to `^0.4.4` (including Phase 2 direct `KWIR` native JIT, 9P2000.L guest ownership fix, WASI 0.3 `metadata_hash` / `sed -i` fix, Bash `networkBlockedTargets`, and QuickJS/Monty/WIT PTC runtime fixes) and `@nanocell/toolbox` to `0.3.14`, removed deprecated `@nanocell/runtime-wasm-os` and Node.js JSPI runtime gates (`engines.node >= 22.18.0`), switched `ptc_discover(action: "search")` to Nanocell's native Rust BM25 search engine, forwarded `NANOCELL_ROOT_DIR`, and added `toolboxes.*.commands` filtering.

### Fixed

- **Ask-Mode Blocked Domain Reporting, Windows ToolPack Runner, Discovery Paths & Hard-Deny Defaults**:
  - Merged structured `networkBlockedTargets` from Nanocell's `NetworkBlockTracker` with stderr diagnostics across PTC, Core Bash (`curl`/`wget`/`xh`), and OS Sandbox executions so `ask` mode consistently surfaces `Blocked domains:` even when WASI CLI stderr omits hostnames.
  - Invoked `npm-cli.js` directly via `process.execPath` (`shell: false`) on Windows in `toolbox-service.ts`, eliminating Node.js 24+ `DEP0190` deprecation warnings during `nanoneko-ctl toolbox install`.
  - Passed concrete `session.cell.ptcToolsDir` (`/home/agent/nanocell/tools`) to `ptc_discover(action: "all")` so advertised stub paths work directly in QuickJS `fs` and Monty `Path`, and ensured `getDefaultHardDenyHostPaths` always protects `~/.config/nanoneko/handoff.json` even when `NANONEKO_CONFIG_DIR` is overridden.
- **Sandbox Console Dropdowns, Host-Scaled Typography & Eager Tab Counts**:
  - Replaced all native `<select>` elements across Settings, MCP transport, and ToolPack filters with theme-matched custom dropdowns featuring viewport-safe fixed positioning and automatic upward flip to eliminate Windows dark-mode white-on-white popups.
  - Adopted MCP Apps / Antigravity host typography CSS tokens (`--font-text-*`, `--font-heading-sm-size`) with comfortable `14px`/`13px`/`12px` fallbacks, returned live `consoleCounts` (`{ mcp, toolboxes }`) in `monitor` and `monitor_poll` so tab badges populate immediately without clicking tabs first, and polished Simplified Chinese MCP wording.

## [0.2.0] - 2026-12-27

### Added

- **Read-Only Dual-Surface Sandbox Monitor (Antigravity App + CLI)**:
  - **Cross-Process Telemetry Snapshots**: Each live `nanoneko` MCP server publishes ephemeral, redacted per-PID **Telemetry Snapshots** under `~/.config/nanoneko/telemetry/instances/<pid>.json` (event-driven throttled flushes, low-frequency idle heartbeats, exit cleanup, and stale-PID pruning) without background daemons or open network ports.
  - **Runtime, Occupancy & Live Call Observability**: Tracks **Core Sandbox** / **OS Sandbox** state, **Workspace Sync Mode**, **Network Policy Mode** grants, **Federated MCP Server** health, process memory/CPU (`rss`, `heapUsed`, `arrayBuffers`, rolling CPU%), exact CoW **Overlay** dirty counts (`+a ~m -d`), **Composite Snapshots**, **Host Mount** / **Alias Mount** counts, `/tmp` byte and inode quota usage, live in-flight `ptc`/`exec` calls (including `bash -> os` escalation and MCP Elicitation wait indicators), and `@nanocell/wasi-host` `AuditEvent` streams with automatic credential redaction.
  - **Antigravity App MCP Apps UI (`monitor` + `monitor_poll`)**: Added the lazy `monitor` tool serving a single-file, zero-CDN, default-deny CSP `ui://nanoneko/monitor.html` view for both `aux_pane` (`tabKey: "resourceUri"`) and `global` entrypoints—featuring draggable column/section splitters, custom host-themed dropdown menus, adaptive polling (`500 ms` active / `2500 ms` idle / paused when hidden), and BCP-47 localized catalogs (`en-US` and `zh-CN`). Exposes the app-only `monitor_poll` tool only when clients advertise `io.modelcontextprotocol/ui` during `initialize`, keeping Antigravity CLI tool catalogs free of polling bloat.
  - **Antigravity CLI Status Line Chain & Terminal Monitor (`nanoneko-ctl`)**: Added `nanoneko-ctl status [--watch [ms]] [--json] [--session <id>]` and reversible `nanoneko-ctl statusline install|uninstall|status` backed by `~/.config/nanoneko/statusline-chain.json` to wrap and coexist cleanly with pre-existing `statusLine` scripts via a zero-external `scripts/statusline.mjs` renderer (`neko` width-adaptive 3-tier layout). `nanoneko-ctl install` prompts interactively in TTY sessions (with `--statusline` / `--no-statusline` flags), and `nanoneko-ctl uninstall` restores prior CLI settings automatically (`--keep-statusline` to skip).
- **Domain Model & Architecture Documentation**:
  - Added **Sandbox Monitor**, **Telemetry Snapshot**, and **Status Line Chain** to `GLOSSARY.md`, recorded [ADR-0004](./docs/adr/0004-official-surface-sandbox-observability.md), and synchronized `README.md`, `README.zh-CN.md`, `docs/architecture.md`, `docs/architecture.zh-CN.md`, and plugin rules.

## [0.1.2] - 2026-12-26

### Added

- **Atomic VFS Rollback Reporting (`exec` & `ptc`)**:
  - Added `rolledBack?: boolean` to `PtcExecResult` and `ShellExecResult` when atomic execution (`atomic: true`) or `auto-commit` failure rolls back VFS changes, and surface `VFS rollback: atomic rollback applied.` in formatted tool responses.

### Changed

- **Install, Upgrade & Uninstall Guides**:
  - Updated `README.md`, `README.zh-CN.md`, architecture docs, and the bundled `nanoneko-handoff` skill to recommend global installation (`npm`, `pnpm`, or Vite+ `vp`), upgrade flows, and clean uninstallation steps.
- **Vite+ Development Toolchain & `@nanocell/harness-runtime` `0.3.2`**:
  - Migrated testing, type-aware linting (Oxlint + `tsrs`), formatting (Oxfmt), and plugin script bundling (`vite-plus/pack`, removing `esbuild`) to Vite+ (`vite-plus@1.12.0`).
  - Upgraded `@nanocell/harness-runtime` to `^0.3.2`.

### Fixed

- **Intra-Mount Symlink Normalization & `auto-commit` Overlay Recovery**:
  - Rewrote valid intra-mount absolute guest symlinks (including mirror aliases) to relative targets before `commitToHost`, wrapped `auto-commit` synchronization in a pre-execution snapshot rollback, and pruned uncommittable escaping symlinks left by failed commands so rejected writes never poison subsequent **Session** calls.
- **PTC Subprocess Support via `NativeWasmEngine`**:
  - Routed `execPtc` Python (Monty) and TypeScript/JavaScript (QuickJS) executions through `NativeWasmEngine` so Rust `CoreExecutor` provides the sandboxed `subprocess` runner sharing `PolicyVfs` and loaded toolboxes.

## [0.1.1] - 2026-12-25

### Changed

- **Node.js `>=24.20.0` Runtime Floor & Bundled OS Sandbox Dependency**:
  - Raised `engines.node` from `>=22.18.0` to `>=24.20.0` (and esbuild target to `node24`) so WebAssembly JSPI is enabled by default across supported Node.js 24.20+ LTS and Node.js 26 LTS runtimes.
  - Promoted `@nanocell/runtime-wasm-os` from `optionalDependencies` to `dependencies` so `npx @nanocell/agy-nanoneko install` always stages the `unkernel` Wasm-Linux **OS Sandbox** runtime without requiring reinstallation after upgrading Node.js.
  - Upgraded the test suite to Vitest v5 (`^5.1.2`) with Vite 8 (`^8.4.6`) and updated the CI test matrix to Node.js 24 and Node.js 26 across Linux and Windows.

### Fixed

- **`nanoneko-ctl doctor` OS Sandbox Diagnostics**: Accurately distinguish missing WebAssembly JSPI support from a missing `@nanocell/runtime-wasm-os` package when reporting fallback to **Core Sandbox**.
- **README Install Snippets**: Kept fenced installation command blocks in `README.md` and `README.zh-CN.md` free of inline shell comments for direct copy-paste execution.

## [0.1.0] - 2026-12-24

### Added

- **Native Google Antigravity Plugin (`plugin.json`, `mcp_config.json`, `hooks.json`)**:
  - Full functional parity across **Antigravity App** and **Antigravity CLI**, validated with `agy plugin validate --strict`.
  - Bundled `SessionStart` hook (`scripts/session-start.mjs`) for automatic **Session** binding and workspace mounting without slowing down session startup.
  - Built-in agent rules (`rules/AGENTS.md`), three plugin skills (`nanoneko-ptc`, `nanoneko-sandbox`, `nanoneko-handoff`), and an isolated `sandbox-worker` subagent definition.
- **Single MCP Server (`nanoneko_sandbox`) with 2 Eager + 4 Lazy Tools**:
  - **Eager tools**: `ptc` (TypeScript/JavaScript via QuickJS-NG + Oxc and Python 3 via Monty with `ptc.*` progressive discovery and VFS access) and `exec` (Bash 5 / WASI 0.3 pipelines with optional lazy **OS Sandbox** escalation).
  - **Lazy tools**: `ptc_discover`, `snapshot`, `mount`, and `session`.
- **Direct `@nanocell/core` Session Runtime & Single-Overlay Mounting**:
  - Direct `createNanocell` composition preserving optional **OS Sandbox** (`backend: 'auto'` by default with Node.js 24.20+ WebAssembly JSPI detection for `unkernel`).
  - Automatic **Workspace** Copy-on-Write mounting with `auto-commit` default **Workspace Sync Mode**, opt-in `staged-cow` experimentation, and **Composite Snapshots** with atomic rollback.
  - Single-Overlay **Alias Mount** deduplication across nested multi-root workspaces and ancestor **Host Mounts**.
- **Layered Security Guardrails**:
  - Permanent hard-deny protection for host credential directories (`~/.ssh`, `~/.gnupg`, `~/.aws`, `~/.kube`, `~/.git-credentials`, `~/.gemini/antigravity*`, `~/.config/nanoneko/handoff.json`) and default deny rules for workspace secret files (`.env`, `*.pem`, `*.key`).
  - Four **Network Policy Modes** (`allow` with SSRF private-IP protection by default, `ask` with per-domain MCP Elicitation grants, `bypass`, and `deny`).
  - Interactive MCP Elicitation approval for runtime **Mount Grants** and per-domain network allowlisting.
- **MCP-to-PTC Hub & Reversible MCP Handoff (`nanoneko-ctl`)**:
  - Aggregates downstream `stdio` and Streamable HTTP **Federated MCP Servers** into `ptc.<server>.*` namespaces.
  - External **Handoff Ledger** (`~/.config/nanoneko/handoff.json`) for adopting user Antigravity `mcp_config.json` servers (with optional `--disable-agy`) and reliably restoring them on release or uninstall.
  - Cross-platform release packaging (`scripts/package-release.mjs`) producing self-contained per-platform `.zip` plugin bundles with `SHA256SUMS.txt`, alongside lean npm CLI distribution (`npx @nanocell/agy-nanoneko install`) that stages current-platform runtime dependencies at install time.
