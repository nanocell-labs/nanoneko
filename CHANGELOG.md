# Changelog

English | [简体中文](./CHANGELOG.zh-CN.md)

All notable changes to `nanoneko` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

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
