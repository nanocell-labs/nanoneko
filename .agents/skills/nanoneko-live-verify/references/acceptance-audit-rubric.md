# Acceptance Audit Rubric (Gemini Neon / Gemini Carbon)

This rubric governs Phase 2 acceptance review. Treat all executor reports skeptically until backed by raw tool evidence and independent spot checks.

## 1. Anti-Fake-Test Detection Checklist

Reject any `PASS` (or `VERSION_GATED`) claim and downgrade it to `FAIL` or `UNVERIFIED` if ANY of the following red flags appear:

| Red Flag | What to Look For | Required Action |
| --- | --- | --- |
| **Missing raw evidence** | Executor reports "all passed" without pasting `[nanoneko:<runtime>] exit=...`, verbatim outputs, or return values | Downgrade to `UNVERIFIED` and re-run directly |
| **Shallow / smoke substitution** | Tested `cmd --help` or `--version` instead of real behavior (for example, `iconv --help` instead of decoding raw GBK bytes; `xmllint --help` instead of rejecting XXE; `typst --version` instead of verifying real `%PDF-`/`<svg` bytes; `timeout` without an actual slow/infinite command) | Reject as fake test; execute the real probe |
| **Version-gate misuse** | Executor marked a probe `VERSION_GATED` even though the `.wasm` file / command WAS present in Phase 0's inventory — OR marked a missing newer component as `FAIL` on an older `@nanocell/toolbox` release without checking the manifest/version | Correct classification; if component IS present, run the real probe immediately |
| **Transport bypass via guest `/tmp`** | Oversized `script` (`>66 KiB`) or `stdin` (`>320 KiB`) probe (`D9.4`) generated data inside guest `/tmp` instead of passing real bytes over MCP stdio JSON-RPC | Reject shortcut; run real Node.js stdio MCP JSON-RPC probe against installed `scripts/mcp-server.mjs` |
| **Incomplete Console dual-gating check** | `D10.4` checked only `tools/list` hiding without verifying that direct `tools/call` on `console_config`/`console_mcp`/`console_toolbox`/`monitor_poll` from a non-UI client is hard-rejected — or polluted real `~/.config/nanoneko/` | Reject; re-run with isolated temp `NANONEKO_CONFIG_DIR` checking BOTH `tools/list` and `tools/call` |
| **Circular host verification** | Executor verified `auto-commit`, `staged-cow`, `commit`, `discard`, or `ptc.preset.exec` atomic rollback only inside `nanoneko` instead of checking the real host filesystem | Reject; verify directly on host via `read_file` or host `run_command` |
| **Wrong runtime silently accepted** | Probe required Core Sandbox (`bash`) with `osSandbox.booted === false`, yet output shows `[nanoneko:os]` or `escalated from bash` | Mark as `FAIL` (false-positive OS escalation bug) |
| **Silent workaround / lowered bar** | Executor hit an error, weakened the assertion, switched from idiomatic APIs to private globals to hide failures, or omitted a failing subcase to report `PASS` | Mark as `FAIL` and reproduce the original failing probe |
| **Unverified security negative** | Red-team probe (`D5.7`, `D7.1`–`D7.5`, `D8.1`, `D10.3`) did not actually assert that secret content (`TOP_SECRET`, `loopback-secret`, `KEY_MATERIAL_SECRET`, `sk-live-secret`) was absent from stdout/stderr/return value | Re-run and verify both non-zero exit/denial AND zero leakage |
| **Shared-session or cascaded contamination** | Two workers reused a `sessionId`, mutated the real repository working tree, or let an earlier poisoned overlay cause false failures on unrelated later probes | Isolate failing probes in a fresh acceptance session and re-verify |

## 2. Mandatory Independent Re-Execution

Before issuing the final verdict, the **Gemini Neon / Gemini Carbon** acceptor MUST directly execute via `nanoneko_sandbox` tools (in fresh acceptance session(s)):

1. **100% of reported failures and anomalies**:
   - Reproduce each failure in a clean temporary session to rule out test-script mistakes or cascaded session poisoning vs real defects.
   - Minimize the failing command/code into a concise, copy-pasteable reproducer.
2. **At least 3 high-risk `PASS` spot-checks** (spanning different workers), prioritizing:
   - One **Security / Trust / Policy** probe (for example, `D5.7` `ptc.preset.*` secret isolation & atomic rollback, `D7.2` symlink escape against `.env`, `D7.5` untrusted `ptc.allow_overlay_commit` rejection, or `D8.1` SSRF against `127.0.0.1`/`169.254.169.254`).
   - One **VFS / CoW / Console Guard** probe (for example, `D6.2` `staged-cow` whiteout/recreate + host-side oracle check, `D6.6` symlink commit non-poisoning, or `D10.4` Console dual-gate direct-call rejection + dirty-overlay protection).
   - One **OS Sandbox / WASI / WIT PTC** probe (for example, `D9.3` Core->OS 9P cache invalidation after overwrite, `D9.5` live `syncOsNetworkPolicy`, `D3.2` raw-GBK ZIP filename repair, or an active `utils.wasm`/`xml.wasm`/ToolPack WIT PTC probe).

If any spot-check contradicts a worker's `PASS` report, audit ALL remaining probes from that worker before accepting.

## 3. Multi-Repo Version-Aware Root-Cause Triage & Severity Classification

Before attributing a defect to a source file, verify whether the **installed plugin bundle** (`~/.gemini/config/plugins/nanoneko/`) matches the local `nanoneko` checkout and sibling upstream repositories (`../nanocell`, `../nanocell-integrations`, `../wasi-toolbox`, `../unkernel`) so line references and drift diagnoses stay accurate.

### Owner / Classification

- **`BUG(nanoneko)`**: Defect in `.` (`src/server/`, `src/session/`, `src/config/`, `src/management/`, `src/monitor/`, `src/telemetry/`, `src/federation/`, `src/hooks/`, `src/cli/`, or `plugin/`).
- **`BUG(nanocell)`**: Defect in `../nanocell` (`@nanocell/core`, `@nanocell/native` incl. `NativeWitPtcRegistry` & `crates/nanocell-os`, `@nanocell/vfs`, `@nanocell/wasi-host`, `crates/nanocell-*`, `router.ts`, `toolbox-loader.ts`, or JS/Python bundled stdlib).
- **`BUG(nanocell-integrations)`**: Defect in `../nanocell-integrations` (`@nanocell/harness-runtime`: `MountLayout`, `PathMapper`, `buildMirroredPolicy`, `AccessGrantStore`).
- **`BUG(wasi-toolbox)`**: Defect in `../wasi-toolbox` (`@nanocell/toolbox`, `@nanocell/toolbox-office`, `@nanocell/toolbox-typst`, `crates/*`, or `nanocell-toolbox.toml` manifests).
- **`BUG(unkernel)`**: Defect in `../unkernel` (Wasm-Linux guest kernel, 9P filesystem driver, `vsock`/stdio framing, TCP/IP network stack, or LazyRangeDisk/snapshot runtime executed by `crates/nanocell-os`).
- **`VERSION_GATED`**: Probe was intentionally skipped by Phase 0's Version-Aware WASI Component Selection gate because the installed `@nanocell/toolbox` version predates that `.wasm` component/subcommand or an optional **ToolPack** (`@nanocell/toolbox-office`, `@nanocell/toolbox-typst`) is not installed/enabled in the target environment. Not a bug; record exact version/component gate.
- **`VERSION_DRIFT`**: A defect or missing capability that WAS expected to run is already fixed or implemented in sibling upstream HEAD (`../nanocell`, `../nanocell-integrations`, `../wasi-toolbox`, `../unkernel`) or local `nanoneko` HEAD ahead of the installed plugin bundle under test. Record the exact commit/version delta rather than misclassifying it as a regression in the older published release.
- **`ENV_LIMIT`**: Genuine host constraint (for example, TUN fake-IP `198.18.0.0/15` DNS resolution, offline host without public internet, minimal `unkernel` rootfs omitting optional binaries like `git`, or platform without native OS driver). Must include exact environmental evidence.
- **`SPEC_GAP`**: Behavior works as coded, but violates user expectation or lacks clear error diagnostics / documentation.

### Severity (for Confirmed Bugs)

- **`P0` (Critical / Security / Data Loss)**: Secret leakage, hard-deny bypass, SSRF bypass, Console dual-gate bypass, untrusted workspace `ptc.allow_overlay_commit` widening, host file corruption outside CoW commit, or server crash/hang.
- **`P1` (High / Broken Core Feature)**: Primary runtime (`ptc` TS/JS/Py, `exec` Bash, pure-Rust OS Sandbox, CoW sync, snapshots, persistent ToolPack rollback) broken or poisons session after fault.
- **`P2` (Medium / Edge-Case Defect)**: Specific WASI CLI component, stdlib module, encoding/archive/ToolPack edge case, or misleading exit code/error message fails while workarounds exist.
- **`P3` (Low / Polish)**: Minor diagnostic wording, latency regression, or non-critical inconsistency.

## 4. Final Report Template

Save the completed report to the gitignored path `.tmp/live-verify/report-<YYYYMMDD-HHMMSS>.md` (never to Inver). Ensure header counts match the exact severity headings in **Confirmed Bugs**, and every non-PASS probe in the **Scorecard** maps to a numbered item in **Findings / Mapping**:

```markdown
# Nanocell & Nanoneko Live Verification Report

- **Verdict**: `ACCEPTED` | `ACCEPTED WITH WARNINGS` | `REJECTED`
- **Summary Counts**: Confirmed Bugs = `<P0> P0, <P1> P1, <P2> P2, <P3> P3` | Non-Bug Findings = `<G> VERSION_GATED, <N> VERSION_DRIFT, <M> ENV_LIMIT, <K> SPEC_GAP`
- **Generated At**: `<ISO-8601 timestamp>`
- **Report Path**: `.tmp/live-verify/report-<YYYYMMDD-HHMMSS>.md` (gitignored)
- **Host Environment**: OS/arch, Node.js version, Antigravity CLI version
- **Models Used**: Execution = `Gemini Helium (...)` | Acceptance = `Gemini Neon/Carbon (...)`
- **Scope**: Full Matrix (Domains 1–10 [+ 11], `<N>` probes) | Targeted (`<domains / components>`)

## Multi-Repo Runtime Version Matrix

| Layer / Package | Live Installed Plugin | Local / Upstream Repo HEAD | Notes |
| --- | --- | --- | --- |
| `nanoneko` (`.`) | `<ver>` | `<ver> (<sha>)` | ... |
| `@nanocell/core` + `@nanocell/native` (`../nanocell`) | `<ver>` | `<ver> (<sha>)` | `brush.wasm` & pure-Rust `crates/nanocell-os` |
| `@nanocell/harness-runtime` (`../nanocell-integrations`) | `<ver>` | `<ver> (<sha>)` | ... |
| `@nanocell/toolbox` (`../wasi-toolbox`) | `<ver>` | `<ver> (<sha>)` | Manifest: `<yes/no>`, `<N>` `.wasm` files |
| Optional ToolPacks (`~/.config/nanoneko/toolboxes/`) | `<ver or not installed>` | `<ver> (<sha>)` | Enabled in config: `<yes/no>` |
| `unkernel` (`../unkernel`) | `<ver>` | `<ver> (<sha>)` | Bundled/fetched via `crates/nanocell-os` |

## WASI `.wasm` Component Selection Profile

- **Shell runtime**: `@nanocell/native/wasm/brush.wasm` (`<present/missing>`)
- **Discovered base `.wasm` files**: `<comma-separated list>`
- **Manifest autodiscovery**: `<nanocell-toolbox.toml | toolbox-manifest.json | legacy static fallback>`
- **Selected version-gated probes**: `<list of enabled probes>`
- **Gated-out probes (`VERSION_GATED`)**: `<list with exact version/config reason>`

## Scorecard

| Domain | Worker | Probes | PASS | FAIL | VERSION_GATED | VERSION_DRIFT | ENV_LIMIT | UNVERIFIED | Non-PASS Mapping |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| D1: Core Bash 5, Coreutils & Pipelines | Worker A | ... | ... | ... | ... | ... | ... | ... | `...` |
| ... | ... | ... | ... | ... | ... | ... | ... | ... | ... |
| **Total** | — | **...** | **...** | **...** | **...** | **...** | **...** | **...** | — |

## Confirmed Bugs

### 1. [P1] [BUG(nanocell|nanoneko|nanocell-integrations|wasi-toolbox|unkernel)] <Short Title> (Probes `<IDs>`)
- **Minimal Reproducer**: exact `ptc` / `exec` / lazy tool call
- **Expected**: ...
- **Observed**: verbatim output / exit code
- **Suspected Location**: clickable file link(s) in `.`, `../nanocell`, `../nanocell-integrations`, `../wasi-toolbox`, or `../unkernel`

## Version Gates, Version Drift, Environment Limits & Spec Gaps

### A. [VERSION_GATED] <Component / ToolPack> (Probes `<IDs>`)
- ...

### B. [VERSION_DRIFT] <Title> (Probe `<ID>`)
- ...

### C. [ENV_LIMIT] <Title> (Probe `<ID>`)
- ...

### D. [SPEC_GAP] <Title> (Probe `<ID>`)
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
