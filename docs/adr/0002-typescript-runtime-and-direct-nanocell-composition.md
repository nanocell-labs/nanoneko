# TypeScript/Node.js Runtime and Direct `createNanocell` Composition

Status: accepted (updated to adopt pure-Rust N-API `nanocell-os` and retire legacy JS `@nanocell/runtime-wasm-os`)

Although Nanocell ships a pure-Rust `nanocell-core` crate, `nanoneko` is implemented in TypeScript on Node.js using `@nanocell/core`, `@nanocell/native` (which embeds both the Core Sandbox Wasmtime engine and the pure-Rust `nanocell-os` **OS Sandbox** runtime), `@modelcontextprotocol/sdk`, and modular helpers from `@nanocell/harness-runtime`. Furthermore, `nanoneko` composes `createNanocell({ ..., os })` directly with `MountLayout`, `PathMapper`, `buildMirroredPolicy`, and `AccessGrantStore` rather than wrapping `HarnessCell`.

## Considered Options

- **TypeScript/Node.js + direct `createNanocell` composition backed by Rust N-API `nanocell-os` (chosen)**: Reuses Nanocell's battle-tested `@nanocell/native` platform prebuilds (covering Wasmtime Core Sandbox, WASI 0.3 WIT PTC execution, and pure-Rust `nanocell-os` Wasm-Linux / native `bwrap`/`seatbelt`), `@nanocell/toolbox` WASI components, and `@nanocell/harness-runtime` mounting/policy primitives. Aligns with Antigravity's `"command": "node"` convention (which falls back to Antigravity App's bundled Node.js runtime when absent from `PATH`), preserves full **OS Sandbox** support (`backend: 'auto'`, lazy-booted), and eliminates the legacy JS `@nanocell/runtime-wasm-os` / `unkernel@0.3.0` / Node.js JSPI dependency chain.
- **Keep legacy JS `@nanocell/runtime-wasm-os` as a fallback alongside Rust `nanocell-os`**: Rejected because `0.3.x -> 0.4.x` is an active architectural transition where upstream `@nanocell/unkernel@0.4.0` targets pure-Rust `nanocell-os` exclusively; keeping the deprecated JS runtime would maintain duplicate 9P/network/JSPI code paths and inflate plugin installs for no benefit.
- **Wrap `@nanocell/harness-runtime`'s `HarnessCell`**: Rejected because `HarnessCell` currently hardcodes `os: false` for minimal Core-only memory footprint, which would disable optional **OS Sandbox** escalation.
- **Pure-Rust MCP binary linking `nanocell-core`**: Lower idle memory and zero Node dependency, but requires maintaining custom cross-platform binary packaging inside Antigravity plugins and forfeits direct reuse of `@nanocell/harness-runtime` and the TypeScript MCP SDK ecosystem.

## Consequences

- `nanoneko` runs identically on Antigravity Desktop App and Antigravity CLI across macOS, Linux, and Windows without relying on App-only Sidecars or Node.js WebAssembly JSPI.
- **OS Sandbox** remains zero-cost when unused (lazy boot): macOS/Linux prefer fast native `seatbelt`/`bwrap` under `backend: 'auto'`, while Windows and portable Linux runs use pure-Rust `nanocell-os` (`@nanocell/unkernel@0.4.0` with `kwemu v0.4.0`, HW-MMU, and 9P directly over `SharedVfs`/`PolicyVfs`), removing `@nanocell/runtime-wasm-os` from `nanoneko`'s dependency tree.
- Because `agy plugin install` copies directories without running `npm install`, distribution relies on an npm installer (`@nanocell/agy-nanoneko`) and platform-specific Release `.zip` archives built from `dist/plugin/` rather than committing `node_modules/` or binaries to Git.
