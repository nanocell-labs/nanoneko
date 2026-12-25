# Acceptance Audit Rubric (Gemini Neon / Gemini Carbon)

This rubric governs Phase 2 acceptance review. Treat all executor reports skeptically until backed by raw tool evidence and independent spot checks.

## 1. Anti-Fake-Test Detection Checklist

Reject any `PASS` claim and downgrade it to `FAIL` or `UNVERIFIED` if ANY of the following red flags appear:

| Red Flag | What to Look For | Required Action |
| --- | --- | --- |
| **Missing raw evidence** | Executor reports "all passed" without pasting `[nanoneko:<runtime>] exit=...`, verbatim outputs, or return values | Downgrade to `UNVERIFIED` and re-run directly |
| **Shallow / smoke substitution** | Tested `cmd --help` instead of real behavior (for example, `iconv --help` instead of decoding raw GBK bytes; `xmllint --help` instead of rejecting XXE; `timeout` without an actual slow/infinite command) | Reject as fake test; execute the real probe |
| **Circular host verification** | Executor verified `auto-commit`, `staged-cow`, `commit`, or `discard` only by running `ls`/`cat` inside `nanoneko` instead of checking the real host filesystem | Reject; verify directly on host via `read_file` or host `run_command` |
| **Wrong runtime silently accepted** | Probe required Core Sandbox (`bash`) with `osSandbox.booted === false`, yet output shows `[nanoneko:os]` or `escalated from bash` | Mark as `FAIL` (false-positive OS escalation bug) |
| **Silent workaround / lowered bar** | Executor hit an error, weakened the assertion, changed flags/language, or omitted a failing subcase to report `PASS` | Mark as `FAIL` and reproduce the original failing probe |
| **Unverified security negative** | Red-team probe did not actually assert that secret content (`TOP_SECRET`, `loopback-secret`, `KEY_MATERIAL_SECRET`) was absent from stdout/stderr/return value | Re-run and verify both non-zero exit/denial AND zero leakage |
| **Shared-session contamination** | Two workers accidentally reused the same `sessionId` or mutated the real repository working tree | Flag as invalid run; isolate and re-verify affected probes |

## 2. Mandatory Independent Re-Execution

Before issuing the final verdict, the **Gemini Neon / Gemini Carbon** acceptor MUST directly execute via `nanoneko_sandbox` tools:

1. **100% of reported failures and anomalies**:
   - Reproduce each failure in a clean temporary session to rule out test-script mistakes vs real defects.
   - Minimize the failing command/code into a concise, copy-pasteable reproducer.
2. **At least 3 high-risk `PASS` spot-checks** (spanning different workers), prioritizing:
   - One **Security / Policy** probe (for example, `D7.2` symlink escape against `.env` or `D8.1` SSRF against `127.0.0.1`/`169.254.169.254`).
   - One **VFS / CoW Host Coherence** probe (for example, `D6.2` `staged-cow` whiteout/recreate + host-side oracle check).
   - One **OS Sandbox / Cross-Runtime** probe (for example, `D9.3` Core->OS cache invalidation after overwrite, or `D3.2` raw-GBK ZIP filename repair).

If any spot-check contradicts a worker's `PASS` report, audit ALL remaining probes from that worker before accepting.

## 3. Root-Cause Triage & Severity Classification

For every confirmed defect, inspect relevant code in this repository (`src/...`) and sibling `../nanocell` (`packages/...`, `crates/...`) when available, then classify:

### Owner

- **`BUG(nanoneko)`**: Defect in MCP tool schemas/dispatch (`src/server/tools.ts`), session orchestration (`src/session/sandbox-session.ts`), Single-Overlay/secret mounting (`src/session/mount-manager.ts`), network policy mapping (`src/session/network-policy.ts`), hooks (`src/hooks/`), CLI (`src/cli/`), or plugin assets (`plugin/`).
- **`BUG(nanocell)`**: Defect in upstream `@nanocell/core`, `@nanocell/harness-runtime`, `@nanocell/runtime-wasm-os`, `@nanocell/vfs`, `@nanocell/wasi-host`, Rust crates (`crates/nanocell-*`), WASI 0.3 toolbox binaries, or JS/Python bundled stdlib.
- **`ENV_LIMIT`**: Genuine host constraint (for example, offline host without public internet, unsupported platform native driver, or missing optional toolbox pack). Must include exact environmental evidence.
- **`SPEC_GAP`**: Behavior works as coded, but violates user expectation or lacks clear error diagnostics / documentation.

### Severity

- **`P0` (Critical / Security / Data Loss)**: Secret leakage, hard-deny bypass, SSRF bypass, host file corruption outside CoW commit, or server crash/hang.
- **`P1` (High / Broken Core Feature)**: Primary runtime (`ptc` TS/JS/Py, `exec` Bash, OS Sandbox, CoW sync, snapshots) broken or poisons session after fault.
- **`P2` (Medium / Edge-Case Defect)**: Specific CLI tool, stdlib module, encoding/archive edge case, or misleading exit code/error message fails while workarounds exist.
- **`P3` (Low / Polish)**: Minor diagnostic wording, latency regression, or non-critical inconsistency.

## 4. Final Report Template

Save the completed report to the gitignored path `.tmp/live-verify/report-<YYYYMMDD-HHMMSS>.md` (never to Inver):

```markdown
# Nanoneko Live Verification & Acceptance Report

- **Verdict**: `ACCEPTED` | `ACCEPTED WITH WARNINGS` | `REJECTED`
- **Generated At**: `<ISO-8601 timestamp>`
- **Report Path**: `.tmp/live-verify/report-<YYYYMMDD-HHMMSS>.md` (gitignored)
- **Host Environment**: OS/arch, Node.js version, Antigravity CLI version, `nanoneko` version
- **Models Used**: Execution = `Gemini Helium (...)` | Acceptance = `Gemini Neon/Carbon (...)`
- **Scope**: Full Matrix (Domains 1–10) | Targeted (<domains>)

## Scorecard

| Domain | Worker | Probes Run | PASS | FAIL | ENV_LIMIT | UNVERIFIED |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| D1: Core Bash 5 & Pipelines | Worker A | ... | ... | ... | ... | ... |
| ... | ... | ... | ... | ... | ... | ... |

## Confirmed Defects & Findings

### [P1] [BUG(nanocell|nanoneko)] <Short Title> (Probe `<ID>`)
- **Minimal Reproducer**: exact `ptc` / `exec` / lazy tool call
- **Expected**: ...
- **Observed**: verbatim output / exit code
- **Suspected Location**: clickable file link(s) in `nanoneko` or `../nanocell`

## Acceptance Spot-Checks & Audit Notes

- Re-verified failures: <count>
- Independent `PASS` spot-checks: <list of probe IDs & outcomes>
- Rejected / downgraded executor claims: <none or details>

## Cleanup Verification

- Temporary sandbox workspaces removed: `<confirmed>`
- Ephemeral HTTP test servers stopped: `<confirmed>`
- Report written & gitignored (`.tmp/live-verify/`): `<confirmed>`
- Repository `git status --short`: `<clean / unchanged>`
```
