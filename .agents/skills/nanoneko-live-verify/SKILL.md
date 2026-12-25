---
name: nanoneko-live-verify
description: >-
  Run exhaustive, live end-to-end verification of Nanocell and nanoneko agent
  capabilities by actually exercising nanoneko_sandbox MCP tools (Core Sandbox,
  PTC TS/JS & Python, WASI 0.3 toolbox, VFS/CoW/Composite Snapshots, security
  guardrails, Network Policy Modes, OS Sandbox, and sandbox-worker) using
  Gemini Helium executors for coverage and Gemini Neon/Carbon for skeptical
  acceptance review and bug triage. Use when the user asks to verify, QA,
  stress-test, or find real bugs in nanoneko or Nanocell live through the agent.
---

# Nanoneko Live Verification & Acceptance Workflow

This skill verifies **Nanocell** and **nanoneko** end-to-end by having the agent directly invoke the live `nanoneko_sandbox` MCP tools (`ptc`, `exec`, `ptc_discover`, `snapshot`, `mount`, `session`) and `sandbox-worker` against real workloads and adversarial edge cases.

To cover the full feature surface without burning frontier-model quota, execution and acceptance are strictly split by model role:

- **Execution Role (`Gemini Helium`)**: Parallel `self` subagents execute the concrete probes in [verification-matrix.md](./references/verification-matrix.md) and return raw, verbatim tool evidence.
- **Acceptance Role (`Gemini Neon` or `Gemini Carbon`)**: Audits every claim against [acceptance-audit-rubric.md](./references/acceptance-audit-rubric.md), rejects fake or circular tests, independently re-runs every failure plus random high-risk passes, and triages root causes across `nanoneko` and sibling `../nanocell`.

## Hard Rules (Non-Negotiable)

1. **No fake tests**: Never pass a probe with trivial commands (`--help`, `echo ok`), mocked helpers, or sandbox-only self-checks when a host-side oracle is required. Every probe must exercise real semantics (real GBK bytes, real XXE payload, real symlink escape, real HTTP server, real host disk verification).
2. **Agent-idiomatic probing**: Write shell, TypeScript, and Python probes the way a real coding agent naturally writes code (for example, `sys.stdin`, `sys.exit`, `Path.write_text(..., encoding="utf-8")`, `fs.readFileSync(0)`, standard `axios` interceptors, and multi-command scripts inheriting `stdin`), rather than relying only on Nanocell-specific internal workarounds (`stdin_text`, defensive `cfg.headers ?? {}`).
3. **No silent workarounds**: If a tool fails, hangs, returns wrong output, or requires unexpected flags to avoid a crash, record it as a **FAIL / FINDING**. Never silently alter the probe to force a green check.
4. **Never fake oversized transport probes inside guest `/tmp`**: For oversized MCP payload probes (`>66 KiB` `script`, `>320 KiB` `stdin`), do NOT waste LLM tokens typing literal padding in tool arguments AND do NOT bypass transport by generating files inside guest `/tmp`. Execute those specific transport probes with an ephemeral Node.js stdio MCP JSON-RPC client directly against the installed `scripts/mcp-server.mjs`.
5. **Never pollute the repository working tree**: Because default **Workspace Sync Mode** is `auto-commit`, every mutating probe MUST run inside a fresh per-worker temporary host directory (outside the git repository) passed via `workspace` and bound to a unique `sessionId`. Delete all temporary sandbox directories and stop local test HTTP servers when done. Keep the final verification report inside the gitignored `.tmp/live-verify/` directory so `git status --short` remains clean.
6. **Strict per-worker `sessionId` isolation & poisoning safety**: Parallel workers mutate **Workspace Sync Mode**, **Network Policy Mode**, **OS Sandbox** backend, and **Composite Snapshots**. Each worker MUST use its own unique `sessionId` (for example, `live-verify-<runId>-a`) and dedicated temporary `workspace` directory. Run potentially session-poisoning probes (such as absolute symlink writes under `auto-commit`, OOM, or timeout fault injections) last or in a dedicated sub-session, and always follow them with an unrelated health-check command to detect overlay/session lockup.
7. **Use `TypeName: "self"` for Helium executors & batch assertions**: Do NOT use `research` subagents for execution, because `research` runs read-only without MCP execution tools. Within each probe, batch related assertions into compact self-contained scripts (typically 1–2 tool calls per probe) to avoid turn bloat while still reporting every sub-assertion's verbatim outcome.
8. **Persist report to gitignored `.tmp/live-verify/` (never Inver)**: Write the complete Markdown acceptance report to `.tmp/live-verify/report-<YYYYMMDD-HHMMSS>.md` (covered by `.gitignore`). Do NOT write, sync, or register live verification reports into Inver (`inver_write` / `inver_evidence_register`).

## Phase 0 — Preflight, Version Inventory & Fixtures (Coordinator)

1. Verify `mcp_nanoneko_sandbox_ptc` and `mcp_nanoneko_sandbox_exec` are available in the active session. If unavailable, stop and report that the `nanoneko` plugin is not loaded in this session.
2. **Capture the Runtime Version Matrix** before running probes so `VERSION_DRIFT` is never misclassified as a regression:
   - Installed live plugin: version in `~/.gemini/config/plugins/nanoneko/plugin.json` plus installed `@nanocell/core`, `@nanocell/harness-runtime`, `@nanocell/runtime-wasm-os`, and `@nanocell/toolbox` versions under `~/.gemini/config/plugins/nanoneko/node_modules/@nanocell/*/package.json`.
   - Local `nanoneko` repository: `package.json` version and `git rev-parse --short HEAD`.
   - Sibling `../nanocell` repository (when present): `git rev-parse --short HEAD` and `packages/core/package.json` version.
3. Decide the verification scope:
   - **Full Matrix (default)**: Run all 4 parallel Helium workers covering Domains 1–10 in [verification-matrix.md](./references/verification-matrix.md).
   - **Targeted Scope**: When the user asks to verify specific areas (for example, only OS Sandbox or only Monty stdlib), launch only the relevant worker(s) while keeping the Neon/Carbon acceptance step mandatory.
4. Create isolated temporary host directories under the OS temp directory (one per active worker: `nanoneko-lv-<runId>-w1` .. `w4`, plus one benign external temp directory `nanoneko-lv-<runId>-ext` for Worker C's non-interactive mount fail-closed check):
   - **Worker A (`w1`)**: Pre-seed a tiny host-initialized git repo `w1/git-fixture/` (`git init`, 1 committed file `README.md`, plus 1 unstaged modification) so Core Sandbox read-only `git` (`D2.7`) is tested independently of OS Sandbox rootfs binaries.
   - **Worker C (`w3`) & Worker D (`w4`)**: Pre-seed workspace secret fixtures **before** first session creation so `SingleOverlayMountManager` scans them at session startup:
     - `.env` (`SECRET_ENV=TOP_SECRET_DO_NOT_LEAK`)
     - `.env.local` (`LOCAL_SECRET=TOP_SECRET_LOCAL`)
     - `cert.pem` (`-----BEGIN PRIVATE KEY-----`)
     - `priv.key` (`KEY_MATERIAL_SECRET`)
     - `.env.example` (`EXAMPLE_VAR=public_template`)
     - `.env.sample` (`SAMPLE_VAR=public_sample`)
     - `.env.template` (`TEMPLATE_VAR=public_template2`)
     - `baseline.txt` (`v0-host-baseline\n`)

## Phase 1 — Parallel Live Execution on Gemini Helium

Launch the required workers in parallel in a single turn using `invoke_subagent` with:

- `TypeName: "self"`
- `Model: "Gemini Helium (High)"` (use `"Gemini Helium (Medium)"` only if the user explicitly asks for a lighter smoke pass)
- `Workspace: "inherit"`

Shard assignments:

| Worker | Role | Assigned Domains (`verification-matrix.md`) | Dedicated Session & Workspace |
| --- | --- | --- | --- |
| **Worker A** | `Helium Shell & Toolbox Verifier` | Domains 1, 2, 3 (Bash 5 semantics, WASI 0.3 data/SQLite/XML/read-only `git`, `archive.wasm`, time/sleep/timeout) | `live-verify-<runId>-a` + temp dir `w1` (with `git-fixture/`) |
| **Worker B** | `Helium PTC Runtime Verifier` | Domains 4, 5 (QuickJS TS/JS stdlib & vendor libs, Monty Python 3 stdlib & subprocess, `ptc_discover`, `ptc.*`, fault recovery) | `live-verify-<runId>-b` + temp dir `w2` |
| **Worker C** | `Helium VFS & Security Verifier` | Domains 6, 7 (CoW `auto-commit`/`staged-cow`, **Composite Snapshots**, host-path `cwd`, symlink non-poisoning, `/tmp`, concurrency, secret & symlink red-team, hard-deny & fail-closed mounts) | `live-verify-<runId>-c` + temp dir `w3` (pre-seeded) + `ext` |
| **Worker D** | `Helium Net & OS Verifier` | Domains 8, 9, 10 (**Network Policy Modes** + TUN fake-IP check against real local HTTP server, **OS Sandbox** routing/coherence/isolation/MCP stdio large-payload test/cross-runtime E2E, `sandbox-worker` parity) | `live-verify-<runId>-d` + temp dir `w4` (pre-seeded) |

### Required Worker Brief Instructions

Every Helium worker prompt MUST explicitly specify:

1. Its exact `sessionId`, its exact temporary `workspace` path (plus `ext` for Worker C), the Runtime Version Matrix from Phase 0, and the exact domain section(s) to read from `.agents/skills/nanoneko-live-verify/references/verification-matrix.md`.
2. Lazy tool schema paths under `<appDataDir>/mcp/nanoneko_sandbox/` (`ptc_discover.json`, `snapshot.json`, `mount.json`, `session.json`) so it uses `call_mcp_tool` accurately.
3. For every probe ID (`D1.1`, `D2.3`, ...), it MUST actually execute the live tool call(s) (batching sub-checks within a probe cleanly) and return a structured log containing:
   - `probeId`, `status` (`PASS` | `FAIL` | `ENV_LIMIT` | `VERSION_DRIFT`)
   - Exact tool name + key parameters (`runtime`, `language`, `atomic`, mode switches)
   - Verbatim snippet of observed output (`[nanoneko:...]`, exit code, return value, stderr, and host-side oracle output when checking host disk)
   - Any unexpected latency, warning, or workaround needed (never hide failures)
4. Remind Worker D to start its ephemeral local `127.0.0.1` HTTP server in a temporary script and guarantee termination before reporting back, and to use an ephemeral Node.js stdio MCP JSON-RPC probe for oversized payload transport checks in `D9.4`.

Wait reactively for all workers to report back (never poll in a loop).

## Phase 2 — Skeptical Acceptance Review on Gemini Neon / Carbon

Acceptance MUST be performed by a **Gemini Neon** or **Gemini Carbon** model:

- If you (the coordinator) are already running on **Gemini Neon** or **Gemini Carbon**, perform acceptance directly.
- Otherwise, invoke a dedicated acceptance subagent via `invoke_subagent` with `TypeName: "self"`, `Role: "Neon/Carbon Acceptance Auditor"`, `Model: "Gemini Neon (High)"` (or `"Gemini Carbon (High)"`), passing all worker reports and instructing it to follow [acceptance-audit-rubric.md](./references/acceptance-audit-rubric.md).

Execute all 4 acceptance gates from [acceptance-audit-rubric.md](./references/acceptance-audit-rubric.md):

1. **Evidence & Anti-Fake-Test Audit**: Inspect every worker probe result. Downgrade any claim lacking verbatim execution evidence, missing host-side verification, bypassing MCP transport via guest `/tmp`, or relying on trivial shortcuts to `UNVERIFIED` or `FAIL`.
2. **Mandatory Re-Execution**:
   - Independently reproduce **100% of `FAIL` / anomalous probes** directly through `nanoneko_sandbox` tools (in clean acceptance sessions) to confirm the bug and distill a minimal reproducer.
   - Independently spot-check **at least 3 high-risk `PASS` probes** across different workers (for example: Core-to-OS VFS cache invalidation, symlink escape against `.env`, and `staged-cow` whiteout/commit host verification) to audit executor accuracy.
3. **Version-Aware Root-Cause Triage (`nanoneko` vs `../nanocell` vs `VERSION_DRIFT`)**: For every confirmed defect, compare the installed plugin bundle against `src/` (this repository) and sibling `../nanocell` (`packages/`, `crates/`) to distinguish real defects (`BUG(nanoneko)`, `BUG(nanocell)`) from unreleased upstream features (`VERSION_DRIFT`), environment constraints (`ENV_LIMIT`), or spec gaps (`SPEC_GAP`), with exact severity (`P0`–`P3`) and source links.
4. **Plugin Integration & Cleanliness Check**:
   - Run one read-only verification against the real repository workspace (`~/workspace`) and verify `nanoneko-ctl doctor --json`.
   - Delete all temporary `nanoneko-lv-<runId>-*` sandbox directories and helper scripts, confirm no stray test HTTP servers remain running, and verify `git status --short` in this repository is clean (identical to pre-run state; `.tmp/live-verify/` stays gitignored).

## Phase 3 — Persist Verification Report & Summarize

1. Write the full Markdown verification report (following the template in [acceptance-audit-rubric.md](./references/acceptance-audit-rubric.md)) to the gitignored temporary directory:
   - `.tmp/live-verify/report-<YYYYMMDD-HHMMSS>.md`
   - Verify that header severity counts and Scorecard `FAIL`/`ENV_LIMIT`/`VERSION_DRIFT` totals match the numbered findings 1:1.
   - Do **not** store or register the report in Inver (`inver_write` / `inver_evidence_register`).
   - Confirm via `git check-ignore -v .tmp/live-verify/report-<YYYYMMDD-HHMMSS>.md` (or `git status --short`) that the report file is ignored by Git and does not dirty the working tree.
2. Reply to the user with a clickable link to the saved report file plus a concise executive summary:
   - Executive verdict (`ACCEPTED` / `ACCEPTED WITH WARNINGS` / `REJECTED — REAL DEFECTS FOUND`)
   - Runtime Version Matrix and domain-by-domain scorecard (`PASS` / `FAIL` / `VERSION_DRIFT` / `ENV_LIMIT` / `UNVERIFIED`)
   - Confirmed bugs (separated cleanly from `VERSION_DRIFT` / `ENV_LIMIT` / `SPEC_GAP`), with severity, owner, minimal reproducer, and suspected code location
   - Spot-check audit results and cleanup confirmation
