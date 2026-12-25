# Acceptance Audit Rubric (Gemini Neon / Gemini Carbon)

This rubric governs Phase 2 acceptance review. Treat all executor reports skeptically until backed by raw tool evidence and independent spot checks.

## 1. Anti-Fake-Test Detection Checklist

Reject any `PASS` claim and downgrade it to `FAIL` or `UNVERIFIED` if ANY of the following red flags appear:

| Red Flag | What to Look For | Required Action |
| --- | --- | --- |
| **Missing raw evidence** | Executor reports "all passed" without pasting `[nanoneko:<runtime>] exit=...`, verbatim outputs, or return values | Downgrade to `UNVERIFIED` and re-run directly |
| **Shallow / smoke substitution** | Tested `cmd --help` instead of real behavior (for example, `iconv --help` instead of decoding raw GBK bytes; `xmllint --help` instead of rejecting XXE; `timeout` without an actual slow/infinite command) | Reject as fake test; execute the real probe |
| **Transport bypass via guest `/tmp`** | Oversized `script` (`>66 KiB`) or `stdin` (`>320 KiB`) probe (`D9.4`) generated data inside guest `/tmp` instead of passing real bytes over MCP stdio JSON-RPC | Reject shortcut; run real Node.js stdio MCP JSON-RPC probe against installed `scripts/mcp-server.mjs` |
| **Circular host verification** | Executor verified `auto-commit`, `staged-cow`, `commit`, or `discard` only by running `ls`/`cat` inside `nanoneko` instead of checking the real host filesystem | Reject; verify directly on host via `read_file` or host `run_command` |
| **Wrong runtime silently accepted** | Probe required Core Sandbox (`bash`) with `osSandbox.booted === false`, yet output shows `[nanoneko:os]` or `escalated from bash` | Mark as `FAIL` (false-positive OS escalation bug) |
| **Silent workaround / lowered bar** | Executor hit an error, weakened the assertion, switched from idiomatic APIs to private globals to hide failures, or omitted a failing subcase to report `PASS` | Mark as `FAIL` and reproduce the original failing probe |
| **Unverified security negative** | Red-team probe did not actually assert that secret content (`TOP_SECRET`, `loopback-secret`, `KEY_MATERIAL_SECRET`) was absent from stdout/stderr/return value | Re-run and verify both non-zero exit/denial AND zero leakage |
| **Shared-session or cascaded contamination** | Two workers reused a `sessionId`, mutated the real repository working tree, or let an earlier poisoned overlay cause false failures on unrelated later probes | Isolate failing probes in a fresh acceptance session and re-verify |

## 2. Mandatory Independent Re-Execution

Before issuing the final verdict, the **Gemini Neon / Gemini Carbon** acceptor MUST directly execute via `nanoneko_sandbox` tools (in fresh acceptance session(s)):

1. **100% of reported failures and anomalies**:
   - Reproduce each failure in a clean temporary session to rule out test-script mistakes or cascaded session poisoning vs real defects.
   - Minimize the failing command/code into a concise, copy-pasteable reproducer.
2. **At least 3 high-risk `PASS` spot-checks** (spanning different workers), prioritizing:
   - One **Security / Policy** probe (for example, `D7.2` symlink escape against `.env` or `D8.1` SSRF against `127.0.0.1`/`169.254.169.254`).
   - One **VFS / CoW Host Coherence** probe (for example, `D6.2` `staged-cow` whiteout/recreate + host-side oracle check).
   - One **OS Sandbox / Cross-Runtime** probe (for example, `D9.3` Core->OS cache invalidation after overwrite, or `D3.2` raw-GBK ZIP filename repair).

If any spot-check contradicts a worker's `PASS` report, audit ALL remaining probes from that worker before accepting.

## 3. Version-Aware Root-Cause Triage & Severity Classification

Before attributing a defect to a source file, verify whether the **installed plugin bundle** (`~/.gemini/config/plugins/nanoneko/`) matches the local `nanoneko` checkout and sibling `../nanocell` HEAD so line references and drift diagnoses stay accurate.

### Owner / Classification

- **`BUG(nanoneko)`**: Defect in MCP tool schemas/dispatch (`src/server/tools.ts`), session orchestration (`src/session/sandbox-session.ts`), Single-Overlay/secret mounting (`src/session/mount-manager.ts`), network policy mapping (`src/session/network-policy.ts`), hooks (`src/hooks/`), CLI (`src/cli/`), or plugin assets (`plugin/`).
- **`BUG(nanocell)`**: Defect in upstream `@nanocell/core`, `@nanocell/harness-runtime`, `@nanocell/runtime-wasm-os`, `@nanocell/vfs`, `@nanocell/wasi-host`, Rust crates (`crates/nanocell-*`), WASI 0.3 toolbox binaries, or JS/Python bundled stdlib.
- **`VERSION_DRIFT`**: Feature or fix already exists in sibling `../nanocell` HEAD (or local `nanoneko` HEAD) but is not yet shipped in the installed plugin/package version being tested. Record the exact commit/version delta rather than misclassifying it as a regression in the older published release.
- **`ENV_LIMIT`**: Genuine host constraint (for example, TUN fake-IP `198.18.0.0/15` DNS resolution, offline host without public internet, minimal `unkernel` rootfs omitting optional binaries like `git`, or platform without native OS driver). Must include exact environmental evidence.
- **`SPEC_GAP`**: Behavior works as coded, but violates user expectation or lacks clear error diagnostics / documentation.

### Severity (for Confirmed Bugs)

- **`P0` (Critical / Security / Data Loss)**: Secret leakage, hard-deny bypass, SSRF bypass, host file corruption outside CoW commit, or server crash/hang.
- **`P1` (High / Broken Core Feature)**: Primary runtime (`ptc` TS/JS/Py, `exec` Bash, OS Sandbox, CoW sync, snapshots) broken or poisons session after fault.
- **`P2` (Medium / Edge-Case Defect)**: Specific CLI tool, stdlib module, encoding/archive edge case, or misleading exit code/error message fails while workarounds exist.
- **`P3` (Low / Polish)**: Minor diagnostic wording, latency regression, or non-critical inconsistency.

## 4. Final Report Template

Save the completed report to the gitignored path `.tmp/live-verify/report-<YYYYMMDD-HHMMSS>.md` (never to Inver). Ensure header counts match the exact severity headings in **Confirmed Bugs**, and every non-PASS probe in the **Scorecard** maps to a numbered item in **Findings / Mapping**:

```markdown
# Nanoneko Live Verification & Acceptance Report

- **Verdict**: `ACCEPTED` | `ACCEPTED WITH WARNINGS` | `REJECTED`
- **Summary Counts**: Confirmed Bugs = `<P0> P0, <P1> P1, <P2> P2, <P3> P3` | Non-Bug Findings = `<N> VERSION_DRIFT, <M> ENV_LIMIT, <K> SPEC_GAP`
- **Generated At**: `<ISO-8601 timestamp>`
- **Report Path**: `.tmp/live-verify/report-<YYYYMMDD-HHMMSS>.md` (gitignored)
- **Host Environment**: OS/arch, Node.js version, Antigravity CLI version
- **Models Used**: Execution = `Gemini Helium (...)` | Acceptance = `Gemini Neon/Carbon (...)`
- **Scope**: Full Matrix (Domains 1–10, `<N>` probes) | Targeted (`<domains>`)

## Runtime Version Matrix

| Component | Live Installed Plugin | Local Repo / Sibling HEAD | Notes |
| --- | --- | --- | --- |
| `nanoneko` | `<ver>` | `<ver> (<sha>)` | ... |
| `@nanocell/core` | `<ver>` | `<ver> (<sha>)` | ... |
| `@nanocell/harness-runtime` | `<ver>` | ... | ... |
| `@nanocell/runtime-wasm-os` | `<ver>` | ... | ... |
| `@nanocell/toolbox` | `<ver>` | ... | ... |

## Scorecard

| Domain | Worker | Probes | PASS | FAIL | VERSION_DRIFT | ENV_LIMIT | UNVERIFIED | Non-PASS Mapping |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| D1: Core Bash 5 & Pipelines | Worker A | ... | ... | ... | ... | ... | ... | `D1.2, D1.3 -> #N` |
| ... | ... | ... | ... | ... | ... | ... | ... | ... |
| **Total** | — | **...** | **...** | **...** | **...** | **...** | **...** | — |

## Confirmed Bugs

### 1. [P1] [BUG(nanocell|nanoneko)] <Short Title> (Probes `<IDs>`)
- **Minimal Reproducer**: exact `ptc` / `exec` / lazy tool call
- **Expected**: ...
- **Observed**: verbatim output / exit code
- **Suspected Location**: clickable file link(s) in `nanoneko` or `../nanocell`

## Version Drift, Environment Limits & Spec Gaps

### A. [VERSION_DRIFT] <Title> (Probe `<ID>`)
- ...

### B. [ENV_LIMIT] <Title> (Probe `<ID>`)
- ...

### C. [SPEC_GAP] <Title> (Probe `<ID>`)
- ...

## Acceptance Spot-Checks & Audit Notes

- Re-verified failures: `<count>/<total>`
- Independent `PASS` spot-checks: `<list of probe IDs & outcomes>`
- Rejected / downgraded executor claims: `<none or details>`

## Cleanup Verification

- Temporary sandbox workspaces & helper scripts removed: `<confirmed>`
- Ephemeral HTTP test servers stopped: `<confirmed>`
- Report written & gitignored (`.tmp/live-verify/`): `<confirmed>`
- Repository `git status --short`: `<clean / unchanged>`
```
