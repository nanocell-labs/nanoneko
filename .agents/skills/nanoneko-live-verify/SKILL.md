---
name: nanoneko-live-verify
description: >-
  Run exhaustive, live end-to-end verification of Nanocell's agent-reachable
  functional surface through nanoneko_sandbox MCP tools (Core Sandbox Bash 5,
  version-aware WASI 0.3 .wasm components and optional ToolPacks, QuickJS/Monty
  PTC runtimes, VFS/CoW/Composite Snapshots, @nanocell/harness-runtime mounts
  and policies, Network Policy Modes, OS Sandbox / unkernel, and sandbox-worker)
  using Gemini Helium executors for coverage and Gemini Neon/Carbon for
  skeptical acceptance review and multi-repo bug triage. Use when the user asks
  to verify, QA, stress-test, or find real bugs in Nanocell or nanoneko live
  through the agent.
---

# Nanocell & Nanoneko Live Verification Workflow

This skill verifies **Nanocell's full agent-reachable functional surface** end-to-end by having the agent directly invoke live `nanoneko_sandbox` MCP tools (`ptc`, `exec`, `ptc_discover`, `snapshot`, `mount`, `session`) and `sandbox-worker` against real workloads and adversarial edge cases.

Verification is anchored on **Nanocell capabilities** as exposed through `nanoneko`, spanning the multi-repository upstream dependency stack:

- `.` (`nanoneko` / `@nanocell/agy-nanoneko`): Antigravity plugin, MCP server, **Session** orchestration, **Single-Overlay** mounting, **Network Policy Mode** mapping, **Federated MCP Server** hub, hooks, and CLI.
- `../nanocell`: `@nanocell/core`, `@nanocell/native`, `@nanocell/vfs`, `@nanocell/wasi-host`, `@nanocell/runtime-wasm-os`, and Rust crates (`nanocell-brush`, `nanocell-core`, `nanocell-engine`, `nanocell-napi`, `nanocell-os`, `nanocell-vfs`).
- `../nanocell-integrations`: `@nanocell/harness-runtime` (`MountLayout`, `PathMapper`, `buildMirroredPolicy`, `AccessGrantStore`, `WorkspaceSyncMode`).
- `../wasi-toolbox`: `@nanocell/toolbox` (base WASI 0.3 `.wasm` components + `nanocell-toolbox.toml` autodiscovery) and optional WASI 0.3 ToolPacks (`@nanocell/toolbox-office`, `@nanocell/toolbox-typst`).
- `../unkernel`: Wasm-Linux kernel and JS runtime beneath `@nanocell/runtime-wasm-os` (9p, `vsock`/stdio framing, network stack, persistent disks).

To cover the full feature surface without burning frontier-model quota, execution and acceptance are strictly split by model role:

- **Execution Role (`Gemini Helium`)**: Parallel `self` subagents execute the selected probes in [verification-matrix.md](./references/verification-matrix.md) and return raw, verbatim tool evidence.
- **Acceptance Role (`Gemini Neon` or `Gemini Carbon`)**: Audits every claim against [acceptance-audit-rubric.md](./references/acceptance-audit-rubric.md), rejects fake or circular tests, independently re-runs every failure plus random high-risk passes, and triages root causes across `nanoneko`, `../nanocell`, `../nanocell-integrations`, `../wasi-toolbox`, and `../unkernel`.

## Hard Rules (Non-Negotiable)

1. **No fake tests**: Never pass a probe with trivial commands (`--help`, `--version`, `echo ok`), mocked helpers, or sandbox-only self-checks when a host-side oracle is required. Every probe must exercise real semantics (real GBK bytes, real XXE payload, real symlink escape, real HTTP server, real output binary headers, real host disk verification).
2. **Version-aware WASI `.wasm` selection (never blind skip, never false fail)**: Select WASI `.wasm` component probes in Phase 0 strictly from the **discovered installed `.wasm` files, `nanocell-toolbox.toml` / `toolbox-manifest.json` manifest, and active optional ToolPacks** (or an explicit user component/version override). Components absent in an older installed `@nanocell/toolbox` version or unconfigured optional ToolPacks are marked `VERSION_GATED`; every component that IS present MUST execute its full real behavioral probes with zero shortcuts.
3. **Agent-idiomatic probing**: Write shell, TypeScript, and Python probes the way a real coding agent naturally writes code (`sys.stdin`, `sys.exit`, `Path.write_text(..., encoding="utf-8")`, `fs.readFileSync(0)`, standard `axios` interceptors, multi-command scripts inheriting `stdin`), rather than relying only on Nanocell-specific internal workarounds (`stdin_text`, defensive `cfg.headers ?? {}`).
4. **No silent workarounds**: If a tool fails, hangs, returns wrong output, or requires unexpected flags to avoid a crash, record it as `FAIL` / a finding. Never silently alter a probe to force a green check.
5. **Never fake oversized transport probes inside guest `/tmp`**: For oversized MCP payload probes (`>66 KiB` `script`, `>320 KiB` `stdin`), do NOT waste LLM tokens typing literal padding in tool arguments AND do NOT bypass transport by generating files inside guest `/tmp`. Execute those specific transport probes with an ephemeral Node.js stdio MCP JSON-RPC client directly against the installed `scripts/mcp-server.mjs`.
6. **Never pollute the repository working tree**: Because default **Workspace Sync Mode** is `auto-commit`, every mutating probe MUST run inside a fresh per-worker temporary host directory (outside the git repository) passed via `workspace` and bound to a unique `sessionId`. Delete all temporary sandbox directories and stop local test HTTP servers when done. Keep the final verification report inside the gitignored `.tmp/live-verify/` directory so `git status --short` remains clean.
7. **Strict per-worker `sessionId` isolation & poisoning safety**: Parallel workers mutate **Workspace Sync Mode**, **Network Policy Mode**, **OS Sandbox** backend, and **Composite Snapshots**. Each worker MUST use its own unique `sessionId` (`live-verify-<runId>-a` .. `e`) and dedicated temporary `workspace` directory. Run potentially session-poisoning probes (such as absolute or escaping symlink writes under `auto-commit`, OOM, or timeout fault injections) last or in a dedicated sub-session, and always follow them with an unrelated health-check command to detect overlay/session lockup.
8. **Use `TypeName: "self"` for Helium executors & batch assertions**: Do NOT use `research` subagents for execution, because `research` runs read-only without MCP execution tools. Within each probe, batch related assertions into compact self-contained scripts (typically 1–2 tool calls per probe) to avoid turn bloat while reporting every sub-assertion's verbatim outcome.
9. **Persist report to gitignored `.tmp/live-verify/` (never Inver)**: Write the complete Markdown acceptance report to `.tmp/live-verify/report-<YYYYMMDD-HHMMSS>.md` (covered by `.gitignore`). Do NOT write, sync, or register live verification reports into Inver (`inver_write` / `inver_evidence_register`).

## Phase 0 — Preflight, Multi-Repo Version Matrix & WASI `.wasm` Selection (Coordinator)

1. Verify `mcp_nanoneko_sandbox_ptc` and `mcp_nanoneko_sandbox_exec` are available in the active session. If unavailable, stop and report that the `nanoneko` plugin is not loaded in this session.
2. **Capture the Multi-Repo Runtime Version Matrix** before running probes so `VERSION_GATED` and `VERSION_DRIFT` are never misclassified as regressions:
   - **Live installed plugin**: `~/.gemini/config/plugins/nanoneko/plugin.json` plus installed package versions under `~/.gemini/config/plugins/nanoneko/node_modules/`:
     - `@nanocell/core`, `@nanocell/native`, `@nanocell/vfs`, `@nanocell/wasi-host`, `@nanocell/runtime-wasm-os`
     - `@nanocell/harness-runtime`
     - `@nanocell/toolbox` (and optional `@nanocell/toolbox-office`, `@nanocell/toolbox-typst` if installed)
     - `unkernel`
   - **Local `nanoneko` repository**: `package.json` version + `git rev-parse --short HEAD`.
   - **Sibling upstream repositories** (record whichever are present on disk):
     - `../nanocell`: `git rev-parse --short HEAD` + `packages/core/package.json` & `packages/runtime-wasm-os/package.json` versions
     - `../nanocell-integrations`: `git rev-parse --short HEAD` + `packages/harness-runtime/package.json` version
     - `../wasi-toolbox`: `git rev-parse --short HEAD` + `packages/{toolbox,toolbox-office,toolbox-typst}/package.json` versions
     - `../unkernel`: `git rev-parse --short HEAD` + `package.json` version
3. **Discover Active WASI `.wasm` Components & Build the Version-Aware Test Selection Plan**:
   - Inspect the installed `@nanocell/toolbox` directory (`~/.gemini/config/plugins/nanoneko/node_modules/@nanocell/toolbox/`):
     - Record every `.wasm` file present under `wasm/`.
     - Check whether a declarative manifest (`nanocell-toolbox.toml` or `toolbox-manifest.json`) is present; if so, parse its `[[components]]` list (`id`, `wasm`, `commands`, `aliases`).
   - Inspect active optional ToolPacks configured in `~/.config/nanoneko/config.toml` (and trusted `<workspace>/.agents/nanoneko.toml`) or explicitly requested by the user (`@nanocell/toolbox-office`, `@nanocell/toolbox-typst`, or custom `nanocell-toolbox.toml` packs).
   - Run one quick read-only probe in a fresh preflight session to verify live command resolution (`which` across version-gated base commands and optional ToolPack commands) so the plan matches real runtime availability:
     - **Always-On Base Components** (`>= 0.3.x`): `brush.wasm`, `coreutils.wasm`, `rg.wasm`, `sed.wasm`, `awk-rs.wasm`, `diffutils.wasm`, `find.wasm`, `jaq.wasm`, `archive.wasm`, `bc.wasm`, `git.wasm`, plus HTTP (`curl.wasm`, and legacy `wget.wasm`/`xh.wasm` if present as standalone files) and native Rust builtins (`sqlite3`, `date`, `cal`, `dadd`, `ddiff`, `sleep`, `timeout`, `grep`, `env`, `xargs`, `which`).
     - **Version-Gated Base WASI Components** (selected dynamically by discovered `.wasm` / manifest / `@nanocell/toolbox` version):
       - **`strings.wasm` vs `utils.wasm`**:
         - Legacy split (`~0.3.1`, `strings.wasm` present, `utils.wasm` absent): run `strings` probe; gate `utils.wasm` CLIs (`iconv`, `dos2unix`/`unix2dos`, `jo`, `gron`, `patch`, `file`, `xxd`, `column`, `rev`, `tree`, `envsubst`, `uuidgen`/`uuid`, `ulid`, `urlencode`/`urldecode`, `semver`) as `VERSION_GATED`.
         - Migrated `utils.wasm` (`0.3.2`–`0.3.13`): run core `utils.wasm` 10 CLIs + `strings`; gate `0.3.14+` additions (`tree`, `envsubst`, `uuidgen`/`uuid`, `ulid`, `urlencode`/`urldecode`, `semver`) based on manifest/`which` discovery.
         - Consolidated `utils.wasm` (`>= 0.3.14` with `nanocell-toolbox.toml`): run ALL 18 `utils.wasm` commands + `uuid` alias.
       - **`xml.wasm`**:
         - Absent (`~0.3.1`): gate `xmllint`, `xmlstarlet`, `htmlq`, `html2md` as `VERSION_GATED` (still run `zip`/`unzip` OOXML packing in `D2.6`).
         - Present (`0.3.2`–`0.3.13`): run `xmllint` + XXE rejection + `xmlstarlet` OOXML edit; gate `htmlq`/`html2md` based on discovery.
         - Present (`>= 0.3.14`): run full `xmllint` + XXE + `xmlstarlet` + `htmlq` + `html2md`.
       - **HTTP consolidation (`curl.wasm` vs `curl.wasm` + `wget.wasm` + `xh.wasm`)**:
         - Always test `curl`, `wget`, and `xh`/`http` in `D8.2` (`bypass` mode) whenever those commands resolve, recording whether they are served by legacy standalone `.wasm` files (`< 0.3.14`) or consolidated `curl.wasm` (`>= 0.3.14`).
       - **Manifest autodiscovery (`D2.8`)**:
         - Enabled when `nanocell-toolbox.toml` or `toolbox-manifest.json` is present (`>= 0.3.14`); otherwise `VERSION_GATED`.
     - **Optional WASI 0.3 ToolPacks (Domain 11)**:
       - Enabled automatically when `@nanocell/toolbox-office` or `@nanocell/toolbox-typst` is installed and enabled in active config, OR when the user explicitly requests ToolPack verification (for example, pointing a test session at local `../wasi-toolbox/packages/toolbox-*`). Otherwise mark `D11.1`–`D11.3` as `VERSION_GATED`.
4. Decide the verification scope:
   - **Full Matrix (default)**: Run all 4 core Helium workers covering Domains 1–10 (plus **Worker E** for Domain 11 whenever optional ToolPacks are active).
   - **Targeted / Version-Selected Scope**: When the user asks to verify specific Nanocell capabilities or specific WASI `.wasm` components/versions (for example, "verify only `utils.wasm` + `xml.wasm` on `0.3.14`", "verify `toolbox-office` + `toolbox-typst`", or "verify OS Sandbox + `unkernel`"), launch only the relevant worker(s) while keeping the Neon/Carbon acceptance step mandatory.
5. Create isolated temporary host directories under the OS temp directory (one per active worker: `nanoneko-lv-<runId>-w1` .. `w4` [and `w5` if Worker E runs], plus one benign external temp directory `nanoneko-lv-<runId>-ext` for Worker C's non-interactive mount fail-closed check):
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
| **Worker A** | `Helium Core Shell & WASI Verifier` | Domains 1, 2, 3 (Bash 5 semantics, Coreutils/sed/awk/find, version-selected base WASI 0.3 `.wasm` components, SQLite, read-only `git`, `archive.wasm`, time/`sleep`/`timeout`) | `live-verify-<runId>-a` + temp dir `w1` (with `git-fixture/`) |
| **Worker B** | `Helium PTC Runtime Verifier` | Domains 4, 5 (QuickJS-NG + Oxc TS/JS stdlib & vendor libs, Monty Python 3 stdlib & `subprocess`, `ptc_discover`, `ptc.*`, fault recovery) | `live-verify-<runId>-b` + temp dir `w2` |
| **Worker C** | `Helium VFS, Harness & Security Verifier` | Domains 6, 7 (CoW `auto-commit`/`staged-cow`, **Composite Snapshots**, `@nanocell/harness-runtime` `MountLayout`/`PathMapper`/`buildMirroredPolicy`/`AccessGrantStore`, `VfsRwLock` concurrency, symlink non-poisoning, secret & hard-deny red-team) | `live-verify-<runId>-c` + temp dir `w3` (pre-seeded) + `ext` |
| **Worker D** | `Helium Net, OS & Plugin Verifier` | Domains 8, 9, 10 (**Network Policy Modes** + WASI HTTP `curl`/`wget`/`xh` against real local HTTP server, **OS Sandbox** / `unkernel` routing/9p coherence/isolation/MCP stdio oversized payload/cross-runtime E2E, `sandbox-worker` & CLI doctor parity) | `live-verify-<runId>-d` + temp dir `w4` (pre-seeded) |
| **Worker E** *(optional)* | `Helium Optional ToolPack Verifier` | Domain 11 (`@nanocell/toolbox-office` 10 CLI+WIT components & `@nanocell/toolbox-typst` — launched only when installed/enabled or explicitly targeted) | `live-verify-<runId>-e` + temp dir `w5` |

### Required Worker Brief Instructions

Every Helium worker prompt MUST explicitly specify:

1. Its exact `sessionId`, its exact temporary `workspace` path (plus `ext` for Worker C), the Multi-Repo Runtime Version Matrix + Selected WASI Component Plan from Phase 0, and the exact domain section(s) to read from `.agents/skills/nanoneko-live-verify/references/verification-matrix.md`.
2. Lazy tool schema paths under `<appDataDir>/mcp/nanoneko_sandbox/` (`ptc_discover.json`, `snapshot.json`, `mount.json`, `session.json`) so it uses `call_mcp_tool` accurately.
3. For every probe ID (`D1.1`, `D2.3`, ...), it MUST execute the live tool call(s) (batching sub-checks within a probe cleanly) or record `VERSION_GATED` ONLY for probes explicitly gated out by Phase 0's WASI Component Plan, returning a structured log containing:
   - `probeId`, `status` (`PASS` | `FAIL` | `VERSION_GATED` | `VERSION_DRIFT` | `ENV_LIMIT`)
   - Exact tool name + key parameters (`runtime`, `language`, `atomic`, mode switches) and WASI `.wasm` component(s) exercised
   - Verbatim snippet of observed output (`[nanoneko:...]`, exit code, return value, stderr, and host-side oracle output when checking host disk)
   - Any unexpected latency, warning, or workaround needed (never hide failures)
4. Remind Worker D to start its ephemeral local `127.0.0.1` HTTP server in a temporary script and guarantee termination before reporting back, and to use an ephemeral Node.js stdio MCP JSON-RPC probe for oversized payload transport checks in `D9.4`.

Wait reactively for all workers to report back (never poll in a loop).

## Phase 2 — Skeptical Acceptance Review on Gemini Neon / Carbon

Acceptance MUST be performed by a **Gemini Neon** or **Gemini Carbon** model:

- If you (the coordinator) are already running on **Gemini Neon** or **Gemini Carbon**, perform acceptance directly.
- Otherwise, invoke a dedicated acceptance subagent via `invoke_subagent` with `TypeName: "self"`, `Role: "Neon/Carbon Acceptance Auditor"`, `Model: "Gemini Neon (High)"` (or `"Gemini Carbon (High)"`), passing all worker reports and instructing it to follow [acceptance-audit-rubric.md](./references/acceptance-audit-rubric.md).

Execute all 4 acceptance gates from [acceptance-audit-rubric.md](./references/acceptance-audit-rubric.md):

1. **Evidence, Anti-Fake-Test & Version-Gate Audit**: Inspect every worker probe result. Downgrade any claim lacking verbatim execution evidence, missing host-side verification, bypassing MCP transport via guest `/tmp`, misusing `VERSION_GATED` on an installed component, or relying on trivial shortcuts to `UNVERIFIED` or `FAIL`.
2. **Mandatory Re-Execution**:
   - Independently reproduce **100% of `FAIL` / anomalous probes** directly through `nanoneko_sandbox` tools (in clean acceptance sessions) to confirm the bug and distill a minimal reproducer.
   - Independently spot-check **at least 3 high-risk `PASS` probes** across different workers (for example: Core-to-OS 9p cache invalidation, symlink escape against `.env`, `staged-cow` whiteout/commit host verification, or raw-GBK archive/encoding handling) to audit executor accuracy.
3. **Multi-Repo Version-Aware Root-Cause Triage**: For every confirmed defect, compare the installed plugin bundle against `.` (`nanoneko`) and sibling upstream repos (`../nanocell`, `../nanocell-integrations`, `../wasi-toolbox`, `../unkernel`) to attribute ownership accurately across `BUG(nanoneko)`, `BUG(nanocell)`, `BUG(nanocell-integrations)`, `BUG(wasi-toolbox)`, `BUG(unkernel)`, `VERSION_GATED`, `VERSION_DRIFT`, `ENV_LIMIT`, or `SPEC_GAP`, with exact severity (`P0`–`P3`) and clickable source links.
4. **Plugin Integration & Cleanliness Check**:
   - Run one read-only verification against the real repository workspace (`~/workspace`) and verify `nanoneko-ctl doctor --json`.
   - Delete all temporary `nanoneko-lv-<runId>-*` sandbox directories and helper scripts, confirm no stray test HTTP servers remain running, and verify `git status --short` in this repository is clean (identical to pre-run state; `.tmp/live-verify/` stays gitignored).

## Phase 3 — Persist Verification Report & Summarize

1. Write the full Markdown verification report (following the template in [acceptance-audit-rubric.md](./references/acceptance-audit-rubric.md)) to the gitignored temporary directory:
   - `.tmp/live-verify/report-<YYYYMMDD-HHMMSS>.md`
   - Verify that header severity counts and Scorecard `FAIL`/`VERSION_GATED`/`VERSION_DRIFT`/`ENV_LIMIT` totals match the numbered findings 1:1.
   - Do **not** store or register the report in Inver (`inver_write` / `inver_evidence_register`).
   - Confirm via `git check-ignore -v .tmp/live-verify/report-<YYYYMMDD-HHMMSS>.md` (or `git status --short`) that the report file is ignored by Git and does not dirty the working tree.
2. Reply to the user with a clickable link to the saved report file plus a concise executive summary:
   - Executive verdict (`ACCEPTED` / `ACCEPTED WITH WARNINGS` / `REJECTED — REAL DEFECTS FOUND`)
   - Multi-Repo Runtime Version Matrix, discovered WASI `.wasm` component profile, and domain-by-domain scorecard (`PASS` / `FAIL` / `VERSION_GATED` / `VERSION_DRIFT` / `ENV_LIMIT` / `UNVERIFIED`)
   - Confirmed bugs (separated cleanly from `VERSION_GATED` / `VERSION_DRIFT` / `ENV_LIMIT` / `SPEC_GAP`), with severity, owning repository, minimal reproducer, and suspected code location
   - Spot-check audit results and cleanup confirmation
