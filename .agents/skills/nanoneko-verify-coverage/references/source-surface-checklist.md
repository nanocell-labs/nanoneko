# Source Surface Checklist & Coverage Audit Rubric

Use this checklist during Phase 1 extraction and Phase 2 gap classification to ensure every agent-reachable feature of **nanoneko** and **../nanocell** is systematically checked against `.agents/skills/nanoneko-live-verify/`.

---

## 1. Extractor A — `nanoneko` Source Surface Checklist

Inspect these exact files in the `nanoneko` repository:

1. **MCP Tool Surface & Parameter Schemas** (`src/server/tools.ts`, `src/server/mcp-server.ts`, `src/server/elicitation.ts`):
   - Every tool in `NANONEKO_TOOL_DEFINITIONS`, its eager/lazy metadata (`_meta["antigravity/alwaysLoad"]`), every `action` enum value, every optional flag (`atomic`, `rollbackOnNonZeroExit`, `requestNetworkDomains`, `full`, `limit`, `guestPath`, `cwd`, `env`, `stdin`, `timeoutMs`), and invalid-input error paths.
2. **Session, Mounting & Single-Overlay Policy** (`src/session/sandbox-session.ts`, `src/session/mount-manager.ts`, `src/session/session-manager.ts`, `src/session/session-registry.ts`):
   - **Workspace Sync Modes** (`auto-commit`, `staged-cow`), **Composite Snapshots** (`create`/`list`/`diff`/`rollback`/`commit`/`discard`), **Alias Mounts**, subpath reuse & `ro -> cow` upgrade, hard-deny host paths, workspace secret scan (`discoverWorkspaceSecretSubpaths` + allowed templates), `PathMapper` host/guest path translation, mirror symlinks, OS backend switching & offline/network conflict guards, fault recovery & overlay non-poisoning.
3. **Network Policy Modes** (`src/session/network-policy.ts`):
   - All 4 modes (`allow`, `ask`, `bypass`, `deny`), `extractBlockedDomains` regex patterns, `allowDomains`/`denyDomains`/`allowCidrs`/`denyCidrs`, `proxyUrl`, host PTC bus independence under `deny`.
4. **Configuration, Trust & Federation** (`src/config/schema.ts`, `src/config/defaults.ts`, `src/config/loader.ts`, `src/federation/handoff-ledger.ts`, `src/federation/mcp-client-pool.ts`, `src/federation/ptc-hub.ts`):
   - Global `~/.config/nanoneko/config.toml` vs trust-gated `<workspace>/.agents/nanoneko.toml`, optional toolboxes config, skills mounts, **Federated MCP Servers** (`stdio` & Streamable HTTP), external **Handoff Ledger**.
5. **Hooks, CLI & Plugin Assets** (`src/hooks/session-start.ts`, `src/cli/nanoneko-ctl.ts`, `src/cli/stage-runtime-deps.ts`, `plugin/**`):
   - `SessionStart` hook payload & session binding, `nanoneko-ctl` subcommands (`doctor`, `install`, `uninstall`, `mcp status|adopt|release|restore`), `plugin/rules/AGENTS.md`, `plugin/skills/*/SKILL.md`, `plugin/agents/sandbox-worker.md`.
6. **Recent Repo Delta**:
   - `git log <last-verify-skill-sha>..HEAD --oneline -- src/ plugin/` and `test/*.test.ts`.

---

## 2. Extractor B — `../nanocell` & Installed `@nanocell/*` Surface Checklist

Inspect both the installed runtime (`~/.gemini/config/plugins/nanoneko/node_modules/@nanocell/` or local `node_modules/@nanocell/`) and sibling `../nanocell` (when present):

1. **WASI 0.3 Toolbox & Native Engine Builtins**:
   - `../nanocell/crates/nanocell-engine/src/registry.rs` (registered `.wasm` modules, aliases, and native Rust builtins like `sqlite3`, `date`, `cal`, `dadd`, `ddiff`, `sleep`, `timeout`, `zip`/`unzip`).
   - Actual `.wasm` files present in installed `node_modules/@nanocell/toolbox/wasm/` vs `../nanocell/dist/toolbox/toolbox-manifest.json`.
2. **Shell Router & Auto-Escalation Rules**:
   - `../nanocell/packages/core/src/router.ts` (`OS_SANDBOX_COMMANDS`, `OS_GIT_WRITE_SUBCOMMANDS`, kernel `/proc`/`/sys`/`/dev` checks, `#!os`/`#!core` directives, `isCurlUnsupportedError`, `isGitUnsupportedError`, `isMontyUnsupportedError`, `isQuickJsUnsupportedError`).
3. **QuickJS-NG + Oxc JS/TS Stdlib & Vendored Libraries**:
   - `../nanocell/crates/nanocell-core/stdlib/js/*.js` and `vendor/VENDOR.json` (Node core shims, Web APIs, `axios`, `zod`, `dayjs`, `yaml`, `toml`, `papaparse`, `csv-*`, `dotenv`, `uuid`, `nanoid`, ESM/CJS loader).
4. **Monty Python 3 Stdlib & Shell Bridge**:
   - `../nanocell/crates/nanocell-core/stdlib/py/**` (every module & subpackage) and `../nanocell/crates/nanocell-core/src/shell_bridge.rs`.
5. **OS Sandbox Hardening & VFS Semantics**:
   - `../nanocell/packages/runtime-wasm-os/src/` and `test/hardening.test.ts` (9p cache invalidation, `policyOverride`, `>64 KiB` scripts, `>256 KiB` stdin early-exit, hardened network SSRF/UDP/TCP caps, CoW whiteout/rename/setattr semantics).
   - `../nanocell/packages/core/src/os-sandbox/` (native `sandbox-exec`/`bwrap` vs `wasm-os`).
6. **Upstream Test & Changelog Delta**:
   - `../nanocell/packages/core/test/*.test.ts`, `../nanocell/CHANGELOG.md`, and `git -C ../nanocell log v<installed-core-ver>..HEAD --oneline` to identify newly added features or bug fixes since the currently installed `@nanocell/*` release.

---

## 3. Gap Classification Definitions

| Status | Meaning | Action |
| --- | --- | --- |
| **`COVERED`** | Tested with real, non-trivial semantics in `verification-matrix.md` | Cite exact Probe ID (`D#.#`) |
| **`SHALLOW`** | Probe exists, but misses important flags, negative cases, idiomatic patterns, or host-side verification | Propose targeted expansion to existing Probe ID |
| **`MISSING`** | Agent-reachable feature exists in current `nanoneko` or installed `@nanocell/*` with zero live probe | Propose a concrete new Probe ID |
| **`UNRELEASED_UPSTREAM`** | Exists only in `../nanocell` HEAD ahead of installed `@nanocell/*` packages | Record in **Pending Upstream Watchlist** (activate after `@nanocell/*` bump) |
| **`STALE`** | Matrix probe references a removed/renamed command, flag, or assumption contradicted by current code | Propose exact removal or correction |
| **`OUT_OF_SCOPE`** | Internal SDK/FFI/non-Antigravity harness feature (`nanocell-ffi`, `ai-sdk`, `dsh`, `docker-runtime`, CLI-only `nanocell swap`) not exposed through `nanoneko` | Document briefly with rationale |

---

## 4. Coverage Audit Report Template

Save the completed report to the gitignored path `.tmp/live-verify/coverage-audit-<YYYYMMDD-HHMMSS>.md` (never to Inver):

```markdown
# Nanoneko Live Verification Coverage Audit Report

- **Health Status**: `UP_TO_DATE` | `NEEDS_UPDATE` | `DRIFT_DETECTED`
- **Generated At**: `<ISO-8601 timestamp>`
- **Report Path**: `.tmp/live-verify/coverage-audit-<YYYYMMDD-HHMMSS>.md` (gitignored)
- **Models Used**: Inventory = `Gemini Helium (...)` | Audit = `Gemini Neon/Carbon (...)`
- **Last `nanoneko-live-verify` Commit**: `<sha> (<date>)`

## Version & Commit Baseline

| Target | Installed / Tracked | Local / Upstream HEAD | Delta Summary |
| --- | --- | --- | --- |
| `nanoneko` | ... | ... | `<N> commits since last skill update` |
| `@nanocell/*` / `../nanocell` | ... | ... | `<N> upstream commits ahead of installed` |

## Coverage Summary

| Surface Area | COVERED | SHALLOW | MISSING | UNRELEASED_UPSTREAM | STALE | OUT_OF_SCOPE |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `nanoneko` MCP Tools & Session | ... | ... | ... | ... | ... | ... |
| `nanoneko` Security, Mounts & Network | ... | ... | ... | ... | ... | ... |
| `nanoneko` Hooks, CLI, Federation & Plugin | ... | ... | ... | ... | ... | ... |
| Nanocell Bash 5, WASI Toolbox & Builtins | ... | ... | ... | ... | ... | ... |
| Nanocell QuickJS & Monty Stdlib / PTC | ... | ... | ... | ... | ... | ... |
| Nanocell VFS, CoW & OS Sandbox | ... | ... | ... | ... | ... | ... |

## Actionable Gaps (`MISSING`, `SHALLOW`, `STALE`)

### 1. [MISSING|SHALLOW|STALE] <Capability Name>
- **Source Truth**: clickable file link(s) in `nanoneko` or `../nanocell`
- **Current Matrix State**: none / Probe `<ID>`
- **Recommended Patch**: exact Probe ID and real non-fake test assertions to add or update

## Pending Upstream Watchlist (`UNRELEASED_UPSTREAM`)

- `<feature>` (`../nanocell` commit `<sha>`): activate probe `<ID>` after bumping `@nanocell/*` to `><ver>`.

## Explicitly Out of Scope (`OUT_OF_SCOPE`)

- Brief bulleted list with rationale (e.g., `crates/nanocell-ffi`, `harnesses/ai-sdk`, `harnesses/dsh`).
```
