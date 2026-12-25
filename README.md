# nanoneko

**A featherweight Nanocell sandbox & Programmatic Tool Calling (PTC) plugin for Google Antigravity.**

English | [简体中文](./README.zh-CN.md)

`nanoneko` brings [Nanocell](https://github.com/nanocell-labs/nanocell)'s containerless, sub-millisecond sandbox and PTC runtime to **Antigravity App** and **Antigravity CLI** as a native Antigravity plugin with full desktop and CLI parity.

## Installation & Quickstart

### Option 1: Install via npm (`npx`)

Stages current-platform `@nanocell/*` runtime dependencies and installs into Antigravity (App & CLI):

```bash
npx @nanocell/agy-nanoneko install
```

### Option 2: Install a Prebuilt Platform Archive from GitHub Releases

Download the matching archive (`nanoneko-<version>-<platform>.zip`, available for `linux-x64`, `darwin-arm64`, and `win32-x64`) from [GitHub Releases](https://github.com/nanocell-labs/nanoneko/releases) and install it directly:

```bash
agy plugin install ./nanoneko-<version>-<platform>.zip
```

### Option 3: Build & Install from Source

Install dependencies, build the plugin bundle, and run tests:

```bash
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

Manage diagnostics, **MCP Handoff**, and safe uninstallation via `npx @nanocell/agy-nanoneko` (or the bundled `scripts/nanoneko-ctl.mjs`):

```bash
npx @nanocell/agy-nanoneko doctor
npx @nanocell/agy-nanoneko mcp adopt <server-name> --disable-agy
npx @nanocell/agy-nanoneko mcp restore
npx @nanocell/agy-nanoneko uninstall
```

## Key Capabilities

- **In-Process PTC Runtimes (`ptc`)**: Execute TypeScript/JavaScript (**QuickJS-NG + Oxc**) and Python 3 (**Monty**) programs directly in the **Core Sandbox** with `ptc.*` progressive tool discovery (`ptc.all()`, `ptc.search()`, `ptc.list()`), avoiding multi-turn context bloat.
- **Containerless POSIX Shell & WASI 0.3 Toolbox (`exec`)**: Sub-millisecond Bash 5 (`Brush`) pipelines and pure-Rust WASI 0.3 CLI tools (`coreutils`, `rg`, `sed`, `awk`, `jq`, `find`, `tar`, `curl`, `wget`, `xh`, read-only `git`) with optional `@nanocell/toolbox-office` and `@nanocell/toolbox-typst` packs.
- **Optional OS Sandbox Fallback**: Lazily escalates Linux or full CPython/Node workloads to **OS Sandbox** (`backend: 'auto'` by default — macOS `sandbox-exec` / Linux `bwrap`, or `unkernel` Wasm-Linux on Windows / Node.js 24.20+ JSPI).
- **Transactional SQLite VFS & Copy-on-Write Isolation**: Automatic session **Workspace** mounting via `SessionStart` hook, Single-Overlay **Alias Mount** deduplication, **Composite Snapshots** with atomic rollback, default `auto-commit` **Workspace Sync Mode** (for seamless **Native Execution** builds), and opt-in `staged-cow` experimentation.
- **MCP-to-PTC Hub & Reversible MCP Handoff**: Connect downstream `stdio` and Streamable HTTP MCP servers as **Federated MCP Servers** (`ptc.<server>.*`), with opt-in adoption of Antigravity `mcp_config.json` servers backed by an external **Handoff Ledger** (`~/.config/nanoneko/handoff.json`) for reliable restoration on detach or uninstall.
- **Layered Security Guardrails**: Permanent hard-deny rules for host credential stores, default workspace secret protection, interactive **Mount Grants** via MCP Elicitation, and configurable **Network Policy Modes** (`allow` with SSRF protection by default, plus `ask`, `bypass`, and `deny`).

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

## Documentation

- [Architecture Specification](./docs/architecture.md) ([简体中文](./docs/architecture.zh-CN.md))
- [Domain Glossary](./GLOSSARY.md)
- [Changelog](./CHANGELOG.md) ([简体中文](./CHANGELOG.zh-CN.md))
- [Repository Standards & Guidelines](./AGENTS.md)
- Architectural Decision Records:
  - [ADR-0001: Out-of-Process MCP-to-PTC Hub](./docs/adr/0001-out-of-process-mcp-ptc-hub.md)
  - [ADR-0002: TypeScript Runtime & Direct `createNanocell` Composition](./docs/adr/0002-typescript-runtime-and-direct-nanocell-composition.md)
  - [ADR-0003: Layered Mounting & External Handoff Ledger](./docs/adr/0003-layered-mounting-and-external-handoff-ledger.md)

## Requirements

- **Google Antigravity** (Desktop App and/or `agy` CLI)
- **Node.js `>=24.20.0`** (Node.js 26 LTS or 24.20+ LTS, with WebAssembly JSPI enabled by default for `unkernel` Wasm-Linux **OS Sandbox**)
- **pnpm `>=10`** (for local development)

## License

[MIT](./LICENSE)
