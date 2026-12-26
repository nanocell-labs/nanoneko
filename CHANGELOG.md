# Changelog

English | [简体中文](./CHANGELOG.zh-CN.md)

All notable changes to `nanoneko` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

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
