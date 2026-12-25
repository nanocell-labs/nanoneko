# TypeScript/Node.js Runtime and Direct `createNanocell` Composition

Status: accepted

Although Nanocell ships a pure-Rust `nanocell-core` crate, `nanoneko` is implemented in TypeScript on Node.js (`>=24.20.0`, enabling WebAssembly JSPI by default for `unkernel`) using `@nanocell/core`, `@nanocell/runtime-wasm-os`, `@modelcontextprotocol/sdk`, and modular helpers from `@nanocell/harness-runtime`. Furthermore, `nanoneko` composes `createNanocell({ ..., os })` directly with `MountLayout`, `PathMapper`, `buildMirroredPolicy`, and `AccessGrantStore` rather than wrapping `HarnessCell`.

## Considered Options

- **TypeScript/Node.js + direct `createNanocell` composition (chosen)**: Reuses Nanocell's battle-tested `@nanocell/native` platform prebuilds, `@nanocell/toolbox` WASI components, `@nanocell/runtime-wasm-os` (`unkernel` Wasm-Linux for Windows and isolated Linux fallback), and `@nanocell/harness-runtime` mounting/policy primitives. Aligns with Antigravity's `"command": "node"` convention (which falls back to Antigravity App's bundled Node.js runtime when absent from `PATH`) and preserves full **OS Sandbox** support (`backend: 'auto'`, lazy-booted).
- **Wrap `@nanocell/harness-runtime`'s `HarnessCell`**: Rejected because `HarnessCell` currently hardcodes `os: false` for minimal Core-only memory footprint, which would disable optional **OS Sandbox** escalation (`NativeOsSandboxRuntime` and `unkernel`).
- **Pure-Rust MCP binary linking `nanocell-core`**: Lower idle memory and zero Node dependency, but requires maintaining custom cross-platform binary packaging inside Antigravity plugins and forfeits direct reuse of `@nanocell/harness-runtime` and `@nanocell/runtime-wasm-os` (`unkernel`).

## Consequences

- `nanoneko` runs identically on Antigravity Desktop App and Antigravity CLI across macOS, Linux, and Windows without relying on App-only Sidecars.
- **OS Sandbox** remains zero-cost when unused (lazy boot): macOS/Linux prefer fast native `seatbelt`/`bwrap` under `backend: 'auto'`, while Windows automatically uses `unkernel` (`wasm-os`) with `@nanocell/runtime-wasm-os` bundled as a direct dependency and Node.js 24.20+ JSPI active, degrading cleanly to **Core Sandbox** if JSPI is unavailable.
- Because `agy plugin install` copies directories without running `npm install`, distribution relies on an npm installer (`@nanocell/agy-nanoneko`) and platform-specific Release `.zip` archives built from `dist/plugin/` rather than committing `node_modules/` or binaries to Git.
