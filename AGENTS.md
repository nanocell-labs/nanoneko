# AGENTS.md

Repository standards and engineering guidelines for contributors and AI coding agents working in `nanoneko`.

## Project Overview

`nanoneko` is a native Google Antigravity plugin (supporting both **Antigravity App** and **Antigravity CLI** with full functional parity) that brings **Nanocell**'s lightweight, containerless sandbox and Programmatic Tool Calling (PTC) runtime to Antigravity agents.

- **Runtime stack**: TypeScript / Node.js (`>=24.20.0`, enabling WebAssembly JSPI by default for `unkernel` Wasm-Linux **OS Sandbox** across Node.js 24.20+ LTS and Node.js 26 LTS), built directly over `@nanocell/core`, modular primitives from `@nanocell/harness-runtime` (`MountLayout`, `PathMapper`, `buildMirroredPolicy`, `AccessGrantStore`), `@nanocell/runtime-wasm-os`, and `@modelcontextprotocol/sdk`.
- **Plugin shape**: Native Antigravity plugin (`plugin.json`, `mcp_config.json`, `hooks.json`, `rules/AGENTS.md`, `skills/`, `agents/`, `assets/`, `scripts/`). Core features must never depend on App-only Sidecars or MCP Apps UI.
- **Tool surface**: Single MCP server keyed as `sandbox` (namespaced by Antigravity as `nanoneko_sandbox`):
  - **2 Eager tools** (`tools.<name>.eager: true` and `_meta["antigravity/alwaysLoad"]: true`): `ptc`, `exec`.
  - **5 Lazy tools**: `ptc_discover`, `snapshot`, `mount`, `session`, `monitor` (plus capability-gated app-only `monitor_poll` exposed only to MCP Apps UI clients).
- **Execution boundary**: Coexists alongside Antigravity's built-in tools. Host-native toolchain workloads (`cargo`, `dotnet`/`msbuild`, `xcodebuild`, native compilers, `docker`, GPU tasks) remain in **Native Execution** (`run_command`), not inside the sandbox.

## Language & Documentation Rules

- **Primary language (English)**: All Git commit messages, source code identifiers, code comments, JSDoc/API docs, primary Markdown documentation (`README.md`, `AGENTS.md`, `GLOSSARY.md`, `CHANGELOG.md`, `docs/*.md`, `docs/adr/*.md`), plugin rules/skills/agent prompts, and tool descriptions MUST be written in **English**.
- **Optional Chinese documentation**: Parallel Simplified Chinese translations (`README.zh-CN.md`, `docs/*.zh-CN.md`, `CHANGELOG.zh-CN.md`) are encouraged for user-facing guides and architectural references. When editing an English primary document that has a `.zh-CN.md` counterpart, update both in the same change so they stay synchronized.
- **Comment discipline**: Code explains *what*; comments explain *why* (invariants, protocol quirks, security boundaries, non-obvious workarounds). Never leave conversational residue, temporary local paths, or dead commented-out code in comments or tracked documents.
- **File encoding & line endings**: All text files MUST use UTF-8 (no BOM), LF (`\n`) line endings, and end with a trailing newline (enforced by `.editorconfig` and `.gitattributes`).

## Domain Terminology

Use canonical terms from [`GLOSSARY.md`](./GLOSSARY.md) consistently across code, tests, CLI output, tool schemas, and documentation:

- Use **Core Sandbox** and **OS Sandbox** (never retired `L1`/`L2`/`L3` or `tier` naming).
- Use **Session**, **Workspace**, **Host Mount**, **Alias Mount**, **Overlay**, **Workspace Sync Mode** (`auto-commit` / `staged-cow`), **Mount Grant**, **Composite Snapshot**, **Policy-Enforced Access**, **Network Policy Mode** (`allow` / `ask` / `bypass` / `deny`), **Native Execution**, **PTC Tool**, **Federated MCP Server**, **MCP Handoff**, **Handoff Ledger**, **Sandbox Monitor**, **Telemetry Snapshot**, and **Status Line Chain**.

## Architectural Invariants

1. **Direct `createNanocell` composition**: Do not instantiate `@nanocell/harness-runtime`'s `HarnessCell` directly, because `HarnessCell` disables **OS Sandbox** (`os: false`). Compose `createNanocell({ ..., os })` with `MountLayout`, `PathMapper`, `buildMirroredPolicy`, and `AccessGrantStore` so optional **OS Sandbox** (`backend: 'auto'` by default, lazy-booted) remains available across platforms.
2. **Single-Overlay Invariant**: No host directory tree may ever be backed by two independent Copy-on-Write **Overlays** within the same **Session**:
   - Subpath or duplicate mount requests reuse the existing mount (upgrading `ro -> cow` in place when needed).
   - Ancestor mount requests wrapping an already-mounted **Workspace** or mount MUST immediately attach an **Alias Mount** (`cell.mountAlias`) at the overlapping child prefix so both paths hit the single authoritative **Overlay**.
   - Nested multi-root `workspacePaths` are deduplicated/aliased deterministically after `realpath` canonicalization.
3. **Hard-Deny & Secret Isolation**:
   - Sensitive host directories (`~/.ssh`, `~/.gnupg`, `~/.aws`, `~/.kube`, `~/.git-credentials`, `~/.gemini/antigravity`, `~/.gemini/antigravity-cli`, `~/.config/nanoneko/handoff.json`) are permanently hard-denied and cannot be approved via **Mount Grant** or MCP Elicitation.
   - Workspace secret files (`.env`, `.env.*` except `.env.example`/`.env.sample`/`.env.template`, `*.pem`, `*.key`) default to `deny` unless explicitly overridden in user configuration.
   - Never mount `~/.gemini/antigravity*` or host root `/` by default.
4. **Network Safety**: Default **Network Policy Mode** is `allow` (public outbound HTTP/HTTPS enabled with SSRF protection `blockPrivateNetworks: true` and DNS-pinned dialing). `ask` enforces `defaultDeny: true` with per-domain MCP Elicitation grants; `bypass` disables private-IP blocking; `deny` disables guest network while keeping host-side **Federated MCP Server** calls functional.
5. **Reversible MCP Handoff**:
   - **MCP Handoff** applies only to user-configured `~/.gemini/config/mcp_config.json` and `<workspace>/.agents/mcp_config.json` servers (never Marketplace OAuth-managed plugins).
   - Every handoff mutation MUST be recorded atomically in the external **Handoff Ledger** (`~/.config/nanoneko/handoff.json`, outside the plugin installation directory) so restoration survives plugin upgrades or uninstallation.
   - Never mutate Antigravity's `mcp_config.json` silently from an agent turn without explicit CLI invocation or MCP Elicitation user confirmation.
6. **Trust-Gated Project Config**: `<workspace>/.agents/nanoneko.toml` may narrow policies safely, but executable `stdio` **Federated MCP Server** declarations or extra host mounts from a repository config require explicit user trust/approval.
7. **Plugin Validation & Clean Repo**:
   - Never commit `node_modules/`, platform `.node` binaries, or prebuilt `.wasm` blobs to Git.
   - Keep `mcp_config.json` using `"command": "node"` with `${PLUGIN_ROOT}` and `${PLUGIN_DATA}` variables, and keep `hooks.json` at the plugin root using relative script paths (e.g. `node ./scripts/...`).
   - Built plugin artifacts (`dist/plugin/`) MUST pass `agy plugin validate --strict`.

## Commit Message Guidelines

- **Language**: All commit messages MUST be written in **English**.
- **Format**: Follow [Conventional Commits](https://www.conventionalcommits.org/):

```text
<type>(<scope>): <concise imperative summary>

<optional body>

<optional footer>
```

- **Allowed types**: `feat`, `fix`, `docs`, `test`, `refactor`, `perf`, `chore`, `ci`, `build`.
- **Style**:
  - Use lowercase imperative mood in `<subject>` (e.g., `feat(mount): enforce single-overlay alias shadowing`, not `Added ...`).
  - Keep `<subject>` under 72 characters with no trailing period.
  - Use `BREAKING CHANGE:` in the footer for breaking schema, config, CLI, or plugin manifest changes.
  - Keep commits focused and split logically by module or concern.

## Verification Checklist

Before considering a change ready to commit:

1. Run `vp check` (or `pnpm exec vp check`), `pnpm typecheck`, `pnpm build`, and `pnpm test`.
2. Validate the assembled plugin directory with `agy plugin validate --strict ./dist/plugin`.
3. Confirm all modified text files use UTF-8 (no BOM) and LF line endings.
4. Keep `GLOSSARY.md`, `docs/adr/`, and any `.zh-CN.md` translations synchronized with architectural or user-facing changes.
