---
name: nanoneko-verify-coverage
description: >-
  Audit whether .agents/skills/nanoneko-live-verify/ covers the full
  agent-reachable feature surface across nanoneko and its upstream
  nanocell-labs dependencies (../nanocell, ../nanocell-integrations
  harness-runtime, ../wasi-toolbox base and optional ToolPacks, and
  ../unkernel), including WASI .wasm version gates and recent commits, to
  detect MISSING, SHALLOW, STALE, and UNRELEASED_UPSTREAM gaps so upstream or
  plugin updates never cause missed live tests. Use after updating nanoneko,
  bumping @nanocell/* or unkernel dependencies, or before releasing.
---

# Nanoneko & Nanocell Verification Coverage Audit Workflow

This skill prevents test-matrix drift between the live verification skill ([nanoneko-live-verify](../nanoneko-live-verify/SKILL.md)) and the evolving multi-repository upstream architecture behind **Nanocell** and **nanoneko**:

- `.` (`nanoneko` / `@nanocell/agy-nanoneko`): Antigravity plugin, MCP tools (including dual-gated **Sandbox Console** tools), session/mount/network orchestration, local `ptc.preset.*` primitives, persistent **ToolPack** store, shared management services, **Sandbox Monitor** / **Telemetry Snapshot**, federation, hooks, CLI.
- `../nanocell`: `@nanocell/core`, `@nanocell/native` (bundling `wasm/brush.wasm`, `NativeWitPtcRegistry`, and pure-Rust `crates/nanocell-os`), `@nanocell/vfs`, `@nanocell/wasi-host`, and Rust crates (`nanocell-brush`, `nanocell-core`, `nanocell-engine`, `nanocell-napi`, `nanocell-os`, `nanocell-vfs`).
- `../nanocell-integrations`: `@nanocell/harness-runtime` (`MountLayout`, `PathMapper`, `buildMirroredPolicy`, `AccessGrantStore`, `WorkspaceSyncMode`).
- `../wasi-toolbox`: `@nanocell/toolbox` (base WASI 0.3 `.wasm` components + `nanocell-toolbox.toml` manifests) and optional **ToolPacks** (`@nanocell/toolbox-office`, `@nanocell/toolbox-typst`).
- `../unkernel`: Wasm-Linux guest kernel and artifacts executed by pure-Rust `crates/nanocell-os`.

Like `nanoneko-live-verify`, it splits mechanical code extraction from architectural gap judgment to conserve frontier-model quota:

- **Inventory Role (`Gemini Helium`)**: Three parallel read-only `self` subagents extract the exact current capability inventory across `nanoneko` + `../nanocell-integrations`, `../nanocell` + `../unkernel`, and `../wasi-toolbox` (plus installed plugin metadata and git deltas since the last update to `nanoneko-live-verify`).
- **Coverage Audit Role (`Gemini Neon` or `Gemini Carbon`)**: Cross-maps every extracted capability and WASI `.wasm` version gate against `verification-matrix.md` and `acceptance-audit-rubric.md`, classifies gaps (`COVERED`, `SHALLOW`, `MISSING`, `UNRELEASED_UPSTREAM`, `STALE`, `OUT_OF_SCOPE`), and writes a gitignored audit report with concrete probe patch proposals.

## Hard Rules

1. **Read-only by default**: Do NOT modify `.agents/skills/nanoneko-live-verify/` or repository code during an audit unless the user explicitly asks to "audit and update" the verification skill.
2. **Ground every claim in current source**: Never rely on memory or stale READMEs. Every feature listed in the inventory MUST cite the concrete file path (and symbol, command, or manifest entry) from `.`, installed `node_modules/@nanocell/*`, or sibling upstream repositories (`../nanocell`, `../nanocell-integrations`, `../wasi-toolbox`, `../unkernel`).
3. **Separate installed-package reality from unreleased upstream**: Compare the live installed plugin / `package.json` dependency versions against each sibling repository's `HEAD`. Features that exist only in newer upstream commits MUST be classified as `UNRELEASED_UPSTREAM` (noting whether a version-gated probe already exists in `verification-matrix.md` or needs one), not `MISSING` for the currently installed release, unless the user is verifying local upstream builds.
4. **Audit WASI `.wasm` version gates explicitly**: Check that component splits, merges, aliases, and new subcommands in `../wasi-toolbox` (`nanocell-toolbox.toml` across `toolbox`, `toolbox-office`, `toolbox-typst`) match the exact version-gating logic in `nanoneko-live-verify/SKILL.md` Phase 0 and `verification-matrix.md` (`D2.x`, `D8.2`, `D11.x`).
5. **Persist report to gitignored `.tmp/live-verify/` (never Inver)**: Write the Markdown coverage audit report to `.tmp/live-verify/coverage-audit-<YYYYMMDD-HHMMSS>.md`. Never write or register audit reports into Inver (`inver_write` / `inver_evidence_register`).

## Phase 0 — Multi-Repo Baseline & Commit Delta (Coordinator)

1. Identify the last commit that modified `.agents/skills/nanoneko-live-verify/`:
   - `git log -n 1 --format="%h %cs %s" -- .agents/skills/nanoneko-live-verify`
2. Record the multi-repo version baseline for every repository present on disk:
   - `.` (`nanoneko`): `package.json` versions + `git rev-parse --short HEAD`
   - Installed live plugin (if present): `~/.gemini/config/plugins/nanoneko/plugin.json`, `node_modules/@nanocell/*/package.json`, `@nanocell/native/wasm/brush.wasm`, installed `@nanocell/toolbox/wasm/*.wasm` + manifest presence, and `~/.config/nanoneko/toolboxes/`
   - `../nanocell`: `git rev-parse --short HEAD` + `packages/{core,native}/package.json`
   - `../nanocell-integrations`: `git rev-parse --short HEAD` + `packages/harness-runtime/package.json`
   - `../wasi-toolbox`: `git rev-parse --short HEAD` + `packages/{toolbox,toolbox-office,toolbox-typst}/package.json`
   - `../unkernel`: `git rev-parse --short HEAD` + `package.json`

## Phase 1 — Parallel Source Surface Extraction on Gemini Helium

Launch 3 parallel subagents via `invoke_subagent` with `TypeName: "self"`, `Model: "Gemini Helium (High)"`, `Workspace: "inherit"`, instructing all three to perform **strictly read-only inspection** following [source-surface-checklist.md](./references/source-surface-checklist.md):

| Worker | Role | Inspection Scope |
| --- | --- | --- |
| **Extractor A** | `Helium Nanoneko & Harness Extractor` | `.` (`nanoneko` MCP tools, actions, parameters, session/mount/network/config/federation/hook/CLI/plugin, `test/*.test.ts`, `git log` delta) + `../nanocell-integrations/packages/harness-runtime` (`MountLayout`, `PathMapper`, `buildMirroredPolicy`, `AccessGrantStore`, `test/*.test.ts`, `git log` delta) |
| **Extractor B** | `Helium Nanocell & Unkernel Extractor` | Installed `@nanocell/{core,native,vfs,wasi-host}` vs sibling `../nanocell` (`nanocell-engine` `registry.rs`/`manifest.rs`, `nanocell-core` JS/Py stdlib + `shell_bridge.rs` + `ptc/search.rs`, `nanocell-napi` `wit_ptc` & `os_sandbox`, `nanocell-os`, `nanocell-vfs` `VfsRwLock`/`HostRoVfs`/CoW, `router.ts`, `toolbox-loader.ts`) and `../unkernel` (Wasm-Linux 9P/vsock/network/disk commits) |
| **Extractor C** | `Helium WASI Toolbox Extractor` | Installed `@nanocell/toolbox` (and any optional ToolPacks) `wasm/*.wasm` + manifests vs sibling `../wasi-toolbox` (`packages/toolbox`, `packages/toolbox-office`, `packages/toolbox-typst` `nanocell-toolbox.toml` manifests, `crates/*`, component merges/splits, presets, CLI/alias & WIT PTC exports, and `git log` delta since installed `@nanocell/toolbox` version) |

Wait reactively for all 3 extractors to return their structured inventories.

## Phase 2 — Gap Analysis & WASI Gate Audit on Gemini Neon / Carbon

Audit MUST be performed by **Gemini Neon** or **Gemini Carbon** (directly by the coordinator if already on Neon/Carbon, or via `invoke_subagent` with `TypeName: "self"`, `Model: "Gemini Neon (High)"` or `"Gemini Carbon (High)"`):

1. Read `.agents/skills/nanoneko-live-verify/SKILL.md`, `references/verification-matrix.md`, and `references/acceptance-audit-rubric.md`.
2. Cross-check every capability from Extractors A, B, and C against the current probes (`D1.1`–`D11.3`), assigning each capability exactly one status from [source-surface-checklist.md](./references/source-surface-checklist.md):
   - `COVERED` (cite exact Probe ID)
   - `SHALLOW` (cite Probe ID + missing edge cases / negative assertions)
   - `MISSING` (reachable in current `nanoneko` or installed upstream packages, zero probe)
   - `UNRELEASED_UPSTREAM` (present only in sibling upstream repo HEAD ahead of installed packages; explicitly note `[gated in D#.#]` if a version-gated probe already exists, or `[needs gated probe]` if missing)
   - `STALE` (referenced in `verification-matrix.md` or Phase 0 version-gate rules but removed, renamed, merged, or contradicted by current code)
   - `OUT_OF_SCOPE` (internal SDK/FFI/browser/non-Antigravity consumer capability not exposed via `nanoneko`)
3. **WASI `.wasm` Component Version-Gate Audit**: Verify every `.wasm` component, command, alias, and WIT PTC namespace in `../wasi-toolbox` (`toolbox`, `toolbox-office`, `toolbox-typst`) maps cleanly to an always-on or accurately version-gated probe in `nanoneko-live-verify`.
4. Spot-check the highest-priority `MISSING`, `STALE`, and un-gated `UNRELEASED_UPSTREAM` findings directly against source files so zero hallucinated gaps enter the report.
5. Draft concrete, copy-pasteable probe additions or edits (with assigned Domain, Probe ID, WASI component/version gate, real non-fake assertions, and host-oracle / transport requirements where applicable).

## Phase 3 — Persist Audit Report & Optional Update

1. Write the complete Markdown report (using the template in [source-surface-checklist.md](./references/source-surface-checklist.md)) to:
   - `.tmp/live-verify/coverage-audit-<YYYYMMDD-HHMMSS>.md`
   - Verify it is ignored by Git (`git check-ignore -v ...`) and NEVER write it to Inver.
2. Reply to the user with a clickable link to the saved report and a concise summary:
   - Overall coverage health (`UP_TO_DATE` / `NEEDS_UPDATE` / `DRIFT_DETECTED`)
   - Multi-repo version delta summary and counts by status (`COVERED`, `SHALLOW`, `MISSING`, `UNRELEASED_UPSTREAM`, `STALE`)
   - Prioritized list of recommended probe additions/updates, WASI version-gate adjustments, and stale removals
   - Ask whether to apply the proposed updates to `.agents/skills/nanoneko-live-verify/` (or apply them directly if the user explicitly requested "audit and update", then validate UTF-8/LF encoding with `scripts/check-encoding.mjs`).
