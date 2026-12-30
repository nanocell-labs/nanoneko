---
name: nanoneko-sandbox
description: >-
  Manage nanoneko Copy-on-Write staged experiments, Composite Snapshots,
  rollback, optional OS Sandbox escalation, dynamic Host Mounts, Network
  Policy Modes, WASI 0.3 ToolPacks, and global sandbox settings. Use when
  running risky refactors, testing destructive shell scripts safely, mounting
  external directories, troubleshooting OS Sandbox, or configuring ToolPacks
  and sandbox settings.
---

# Nanoneko Sandbox, Snapshots & Configuration

## 1. Staged CoW Experiments & Snapshots

1. **Isolate mutations**: Call lazy tool `session` with `action: "set_sync_mode"`, `syncMode: "staged-cow"` so edits stay in the CoW **Overlay** without touching the host **Workspace**.
2. **Checkpoint before risky work**: Call lazy tool `snapshot` with `action: "create"`, `label: "before-refactor"`.
3. **Run shell or PTC scripts**: Use `mcp_nanoneko_sandbox_exec` (or `mcp_nanoneko_sandbox_ptc`) with `atomic: true` for automatic rollback on failure.
4. **Inspect and decide**:
   - `snapshot(action: "diff")` previews staged host changes.
   - `snapshot(action: "commit")` writes approved changes back to the host **Workspace**.
   - `snapshot(action: "rollback", snapshotId: "...")` or `snapshot(action: "discard")` reverts cleanly.
5. Switch back to `auto-commit` before running host-native builds via Antigravity `run_command` so native toolchains see committed files.

## 2. Optional OS Sandbox Escalation

- Default **OS Sandbox** backend is `auto` (lazy-booted): macOS `sandbox-exec` / Linux `bwrap`, or pure-Rust `crates/nanocell-os` Wasm-Linux via `@nanocell/native` (works on Windows/macOS/Linux with zero Node.js JSPI requirement).
- Pass `runtime: "os"` to `mcp_nanoneko_sandbox_exec` when you explicitly need full Linux userland tools or CPython C-extensions.
- Never escalate host-native compiler builds (`cargo`, `msbuild`, `xcodebuild`, `docker`) to `unkernel`; use Antigravity's native `run_command`.

## 3. Extra Host Mounts & Network Modes

- To read or modify a directory outside the active **Workspace**, call `mount(action: "request", hostDir: "...", mode: "ro" | "cow", reason: "...")`. Antigravity prompts the user via MCP Elicitation.
- Overlapping ancestor/descendant mounts automatically preserve the Single-Overlay Invariant via **Alias Mounts**.
- Use `session(action: "set_network_mode", networkMode: "allow" | "ask" | "bypass" | "deny")` to adjust outbound guest networking.

## 4. WASI ToolPacks & Global Settings

Users can manage optional WASI 0.3 **ToolPacks** (`office`, `typst`, third-party npm packages, or local `nanocell-toolbox.toml` directories) and global settings via either surface with full parity:

- **Antigravity App**: Open the **Sandbox Console** (`monitor` tool → **ToolPacks** and **Settings** tabs) to install, update, filter (`preset` / `commands` / `include` / `exclude`), enable/disable ToolPacks, or edit global settings (such as `ptc.allow_overlay_commit`, `workspace_sync`, `network.mode`, `ui.locale`).
- **Antigravity CLI (`nanoneko-ctl`)**:
  - `nanoneko-ctl toolbox list --available` / `install <office|typst|pkg|path>` / `update --check` / `update --all` / `config <id> ...`
  - `nanoneko-ctl config list` / `get <key>` / `set <key> <value>` / `reset`
  - `nanoneko-ctl doctor` for full runtime, OS Sandbox, ToolPack, and adoptable MCP diagnostics.
