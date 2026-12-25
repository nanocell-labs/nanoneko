---
name: nanoneko-verify-coverage
description: >-
  Audit whether .agents/skills/nanoneko-live-verify/ covers the full feature
  surface of nanoneko and sibling ../nanocell (MCP tools, session/mount/network
  policies, hooks, CLI, WASI 0.3 toolbox, JS/Python stdlib, OS Sandbox, and
  recent commits), detecting MISSING, SHALLOW, STALE, and UNRELEASED_UPSTREAM
  gaps so code or plugin updates never cause missed live tests. Use after
  updating nanoneko, bumping @nanocell/* dependencies, or before releasing.
---

# Nanoneko Verification Coverage Audit Workflow

This skill prevents test-matrix drift between the live verification skill ([nanoneko-live-verify](../nanoneko-live-verify/SKILL.md)) and the evolving implementations of **nanoneko** and sibling **../nanocell**.

Like `nanoneko-live-verify`, it splits mechanical code extraction from architectural gap judgment to conserve frontier-model quota:

- **Inventory Role (`Gemini Helium`)**: Two parallel read-only `self` subagents extract the exact current capability inventory from `nanoneko` and `../nanocell` (plus installed plugin metadata) and list recent commits since the last update to `nanoneko-live-verify`.
- **Coverage Audit Role (`Gemini Neon` or `Gemini Carbon`)**: Cross-maps every extracted capability against `verification-matrix.md` and `acceptance-audit-rubric.md`, classifies gaps (`COVERED`, `SHALLOW`, `MISSING`, `UNRELEASED_UPSTREAM`, `STALE`, `OUT_OF_SCOPE`), and writes a gitignored audit report with concrete probe patch proposals.

## Hard Rules

1. **Read-only by default**: Do NOT modify `.agents/skills/nanoneko-live-verify/` or repository code during an audit unless the user explicitly asks to "audit and update" the verification skill.
2. **Ground every claim in current source**: Never rely on memory or stale READMEs. Every feature listed in the inventory MUST cite the concrete file path (and symbol/command name) from `nanoneko`, installed `node_modules/@nanocell/*`, or sibling `../nanocell`.
3. **Separate installed-package reality from unreleased upstream**: Compare the live installed plugin / `package.json` `@nanocell/*` versions against sibling `../nanocell` HEAD. Features that exist only in unreleased `../nanocell` commits MUST be classified as `UNRELEASED_UPSTREAM` (watchlist), not `MISSING` for the current release, unless the user is testing a local `../nanocell` build.
4. **Persist report to gitignored `.tmp/live-verify/` (never Inver)**: Write the Markdown coverage audit report to `.tmp/live-verify/coverage-audit-<YYYYMMDD-HHMMSS>.md`. Never write or register audit reports into Inver (`inver_write` / `inver_evidence_register`).

## Phase 0 — Scope & Baseline Delta (Coordinator)

1. Identify the last commit that modified `.agents/skills/nanoneko-live-verify/`:
   - `git log -n 1 --format="%h %cs %s" -- .agents/skills/nanoneko-live-verify`
2. Check whether sibling `../nanocell` is present on disk and record the version matrix:
   - `nanoneko/package.json` versions + `git rev-parse --short HEAD`
   - Installed plugin `~/.gemini/config/plugins/nanoneko/plugin.json` + `node_modules/@nanocell/*/package.json` (if installed)
   - Sibling `../nanocell` `git rev-parse --short HEAD` and `packages/*/package.json` (if present)

## Phase 1 — Parallel Source Surface Extraction on Gemini Helium

Launch 2 parallel subagents via `invoke_subagent` with `TypeName: "self"`, `Model: "Gemini Helium (High)"`, `Workspace: "inherit"`, instructing both to perform **strictly read-only inspection** following [source-surface-checklist.md](./references/source-surface-checklist.md):

| Worker | Role | Inspection Scope |
| --- | --- | --- |
| **Extractor A** | `Helium Nanoneko Surface Extractor` | All `nanoneko` MCP tools, actions, parameters, session/mount/network/config/federation/hook/CLI/plugin surfaces, `test/*.test.ts`, and `git log` changes since the last `nanoneko-live-verify` update |
| **Extractor B** | `Helium Nanocell Surface Extractor` | Installed `@nanocell/*` runtime packages + sibling `../nanocell` WASI 0.3 toolbox registry, native engine builtins, JS/TS & Python stdlib modules, `router.ts` OS escalation rules, OS Sandbox hardening features, and upstream `packages/*/test/*.test.ts` changes since the installed `@nanocell/*` version |

Wait reactively for both extractors to return their structured inventories.

## Phase 2 — Gap Analysis & Audit on Gemini Neon / Carbon

Audit MUST be performed by **Gemini Neon** or **Gemini Carbon** (directly by the coordinator if already on Neon/Carbon, or via `invoke_subagent` with `TypeName: "self"`, `Model: "Gemini Neon (High)"` or `"Gemini Carbon (High)"`):

1. Read `.agents/skills/nanoneko-live-verify/SKILL.md`, `references/verification-matrix.md`, and `references/acceptance-audit-rubric.md`.
2. Cross-check every item from Extractor A and Extractor B against the current probes (`D1.1`–`D10.2`), assigning each capability exactly one status from [source-surface-checklist.md](./references/source-surface-checklist.md):
   - `COVERED` (cite exact Probe ID)
   - `SHALLOW` (cite Probe ID + missing edge cases / negative assertions)
   - `MISSING` (reachable in current `nanoneko` / installed `@nanocell/*`, zero probe)
   - `UNRELEASED_UPSTREAM` (present only in `../nanocell` HEAD ahead of installed `@nanocell/*`)
   - `STALE` (referenced in `verification-matrix.md` but removed, renamed, or no longer accurate)
   - `OUT_OF_SCOPE` (internal SDK/C-ABI/non-Antigravity harness capability not exposed via `nanoneko`)
3. Spot-check the highest-priority `MISSING` and `STALE` findings directly against source files so zero hallucinated gaps enter the report.
4. Draft concrete, copy-pasteable probe additions or edits (with assigned Domain, Probe ID, real non-fake assertions, and host-oracle / transport requirements where applicable).

## Phase 3 — Persist Audit Report & Optional Update

1. Write the complete Markdown report (using the template in [source-surface-checklist.md](./references/source-surface-checklist.md)) to:
   - `.tmp/live-verify/coverage-audit-<YYYYMMDD-HHMMSS>.md`
   - Verify it is ignored by Git (`git check-ignore -v ...`) and NEVER write it to Inver.
2. Reply to the user with a clickable link to the saved report and a concise summary:
   - Overall coverage health (`UP_TO_DATE` / `NEEDS_UPDATE` / `DRIFT_DETECTED`)
   - Counts by status (`COVERED`, `SHALLOW`, `MISSING`, `UNRELEASED_UPSTREAM`, `STALE`)
   - Prioritized list of recommended probe additions/updates and stale removals
   - Ask whether to apply the proposed updates to `.agents/skills/nanoneko-live-verify/` (or apply them directly if the user explicitly requested "audit and update", then validate encoding with `scripts/check-encoding.mjs`).
