# Multi-Repo Source Surface Checklist & Coverage Audit Rubric

Use this checklist during Phase 1 extraction and Phase 2 gap classification to ensure every agent-reachable feature across **nanoneko** and its upstream **nanocell-labs** dependencies (`../nanocell`, `../nanocell-integrations`, `../wasi-toolbox`, `../unkernel`) is systematically checked against `.agents/skills/nanoneko-live-verify/`.

---

## 1. Extractor A — `nanoneko` & `../nanocell-integrations` (`@nanocell/harness-runtime`) Checklist

### A1. `nanoneko` Repository (`.`)

1. **MCP Tool Surface & Parameter Schemas** (`src/server/tools.ts`, `src/server/mcp-server.ts`, `src/server/elicitation.ts`):
   - Every tool in `NANONEKO_TOOL_DEFINITIONS` and `APP_ONLY_TOOL_DEFINITIONS` (`monitor_poll`, `console_config`, `console_mcp`, `console_toolbox`), eager/lazy metadata (`_meta["antigravity/alwaysLoad"]`), dual-gating (`_meta.ui.visibility: ["app"]` + `clientSupportsMcpAppsUi` on both `tools/list` and `tools/call`), every `action` enum value, every optional flag, `rolledBack` reporting, and invalid-input error paths.
2. **Session, Mounting, Local `ptc.preset.*` & Single-Overlay Policy** (`src/session/sandbox-session.ts`, `src/session/mount-manager.ts`, `src/session/session-manager.ts`, `src/session/session-registry.ts`):
   - **Workspace Sync Modes** (`auto-commit`, `staged-cow`), **Composite Snapshots** (`create`/`list`/`diff`/`rollback`/`commit`/`discard`), **Alias Mounts**, subpath reuse & `ro -> cow` upgrade, hard-deny host paths, workspace secret scan, mirror symlinks, pure-Rust **OS Sandbox** backend switching & `syncOsNetworkPolicy()`, local `ptc.preset.{exec,grep,glob,diff}` + trust-gated `commit`/`discard`, optional **ToolPack** loading (`resolveFromDir` + `commands` filtering) and idle/dirty-overlay guarded `reloadIdleSessions()`, fault recovery & symlink non-poisoning.
3. **Network Policy Modes** (`src/session/network-policy.ts`):
   - All 4 modes (`allow`, `ask`, `bypass`, `deny`), `extractBlockedDomains` regex patterns, `allowDomains`/`denyDomains`/`allowCidrs`/`denyCidrs`, `proxyUrl`, host PTC bus independence under `deny`.
4. **Configuration, Atomic Writer, Shared Management Services & Federation** (`src/config/{schema,defaults,loader,writer}.ts`, `src/management/{config,toolbox,mcp}-service.ts`, `src/federation/{handoff-ledger,mcp-client-pool,ptc-hub}.ts`):
   - Global `~/.config/nanoneko/config.toml` atomic round-trip writer (`[ptc] allow_overlay_commit`, `[ui] locale`, `[toolboxes.*]` with `commands`, `[mcp.servers.*]` preserving `disabled`), trust-gated `<workspace>/.agents/nanoneko.toml`, persistent `~/.config/nanoneko/toolboxes/` install/check/atomic-upgrade/rollback/local-reload, **Federated MCP Servers** (`stdio` & Streamable HTTP) live connectivity tests & `rebindAllSessions()` hot-reconciliation, external **Handoff Ledger** & `discoverAdoptableMcpServers`.
5. **Monitor, Telemetry, Console UI, Hooks, CLI & Plugin Assets** (`src/telemetry/*`, `src/monitor/{i18n,ui-html}.ts`, `src/monitor/locales/*.json`, `src/hooks/session-start.ts`, `src/cli/*`, `plugin/**`):
   - Redacted per-PID **Telemetry Snapshots**, 4-tab zero-CDN **Sandbox Console** HTML (`csp: {}`), EN/zh-CN i18n parity, dual-channel `SessionStart` (`systemMessage` + `metadata.user_markdown`), `nanoneko-ctl` subcommands (`status`, `statusline`, `config`, `toolbox`, `mcp`, `install`, `uninstall`, `doctor`), `plugin/rules/AGENTS.md`, `plugin/skills/*/SKILL.md`, `plugin/agents/sandbox-worker.md`.
6. **Recent Repo Delta**:
   - `git log <last-verify-skill-sha>..HEAD --oneline -- src/ plugin/` and `test/*.test.ts`.

### A2. `../nanocell-integrations` (`packages/harness-runtime`)

Inspect `../nanocell-integrations/packages/harness-runtime/` (direct dependency `@nanocell/harness-runtime`):

1. `src/mount-layout.ts`: `MountLayout` host/tmp/skills/workspace layout, mirror symlinks, `isSubpathOrEqual`, `resolveExistingHostDir`, `toPosixHostPath`.
2. `src/path-mapper.ts`: `PathMapper` bidirectional host/guest path translation (including Windows drive-letter normalization and nested mount prefixes).
3. `src/policy-mirror.ts`: `buildMirroredPolicy`, `resolvePolicyAccess` (ensuring policy rules mirror every alias/mount prefix identically).
4. `src/access-grants.ts`: `AccessGrantStore`, `promoteToGrantDirectory`, hard-deny enforcement.
5. `test/harness-runtime.test.ts` and `git -C ../nanocell-integrations log --oneline -n 20 -- packages/harness-runtime`.
6. *(Mark `OUT_OF_SCOPE`)*: `packages/ai-sdk` (Vercel AI SDK adapter) and `HarnessCell` / `HarnessCellManager` in `cell-manager.ts` (intentionally bypassed by `nanoneko` to preserve optional **OS Sandbox** support).

---

## 2. Extractor B — `../nanocell` & `../unkernel` Surface Checklist

Inspect both installed runtime packages (`~/.gemini/config/plugins/nanoneko/node_modules/@nanocell/*`) and sibling `../nanocell` + `../unkernel`:

### B1. `../nanocell` Repository

1. **Native Engine, WIT PTC, Registry & Manifest Autodiscovery**:
   - `crates/nanocell-engine/src/registry.rs` (`ALL_NATIVE_BUILTIN_SPECS`, `TOOLBOX_SPECS`, native Rust builtins like `sqlite3`, `date`, `cal`, `dadd`, `ddiff`, `sleep`, `timeout`, `grep`, `env`, `xargs`, `which`, `SharedMemoryBudget` elastic pool).
   - `crates/nanocell-engine/src/manifest.rs` (`discover_toolbox_manifest`, `discover_toolbox_metadata`, `nanocell-toolbox.toml` autodiscovery and path-traversal guards) and `@nanocell/native/wasm/brush.wasm`.
   - `crates/nanocell-napi/src/wit_ptc.rs` (`NativeWitPtcRegistry`) and `packages/core/src/toolbox-loader.ts` (`loadToolbox`, `loadToolboxManifest`, auto-WIT-PTC registration, SHA-256 verification, `PROTECTED_CORE_COMMANDS`, `preset`/`include`/`commands`/`exclude` filtering).
2. **Shell Router & Auto-Escalation Rules**:
   - `packages/core/src/router.ts` (`OS_SANDBOX_COMMANDS`, `OS_GIT_WRITE_SUBCOMMANDS`, `OS_GIT_REMOTE_WRITE_SUBCOMMANDS`, kernel `/proc`/`/sys`/`/dev` checks, `#!os`/`#!core` directives, `isCurlUnsupportedError`, `isGitUnsupportedError`, `isMontyUnsupportedError`, `isQuickJsUnsupportedError`).
3. **QuickJS-NG + Oxc JS/TS Stdlib, Rust BM25 Search & Vendored Libraries**:
   - `crates/nanocell-core/stdlib/js/*.js`, `crates/nanocell-core/stdlib/js/vendor/VENDOR.json`, and `crates/nanocell-core/src/ptc/search.rs` (native Rust BM25).
4. **Monty Python 3 Stdlib & Shell Bridge**:
   - `crates/nanocell-core/stdlib/py/**` (every module & subpackage) and `crates/nanocell-core/src/shell_bridge.rs`.
5. **VFS Concurrency, CoW & Pure-Rust OS Sandbox (`crates/nanocell-os`)**:
   - `crates/nanocell-vfs/` & `packages/vfs/src/` (`VfsRwLock` shared concurrent reads, `HostRoVfs`, big-file fast-path writes, `OverlayVfs` whiteout/rename/symlink validation, `PolicyVfs`).
   - `crates/nanocell-os/` + `crates/nanocell-napi/src/os_sandbox.rs` + `packages/core/src/os-sandbox-loader.ts` (9P2000.L cache invalidation, `extra_mounts` mirroring, `policyOverride`, live `setNetworkPolicy`, warm snapshots, `>64 KiB` scripts, `>256 KiB` stdin early-exit, `vsock` framing, SSRF/UDP/TCP caps, `NANOCELL_ROOT_DIR` storage layout).
   - `packages/core/src/os-sandbox/` (`native-os-sandbox-runtime.ts`, `vfs-sync.ts`, `command-bridge.ts`).
6. **Upstream Test & Commit Delta**:
   - `packages/core/test/*.test.ts`, `CHANGELOG.md`, and `git -C ../nanocell log v<installed-core-ver>..HEAD --oneline`.

### B2. `../unkernel` Repository (OS Sandbox Guest Kernel)

1. Inspect `git -C ../unkernel log -n 25 --oneline` and guest kernel/rootfs surfaces executed by `crates/nanocell-os`:
   - 9p filesystem operations & nested mount ordering
   - `vsock` / `vm.output` stream backpressure & reader lifecycle
   - Userland TCP/IP network stack (keepalive, zero-window probes, socket isolation)
   - Persistent `FileDisk` / snapshot write locking & Node.js `node:fs` hot paths
2. *(Mark `OUT_OF_SCOPE`)*: Browser WebGPU/WebGL/VA-API/Vulkan/WebUSB/WebBluetooth/WebSerial/Tailscale GUI demos in `../unkernel`, plus transitive CPU emulator internals in `../kwemu` and peer consumer `../dsh-nanocell`.

---

## 3. Extractor C — `../wasi-toolbox` & Installed WASI `.wasm` Surface Checklist

Inspect installed `@nanocell/toolbox` (and optional `@nanocell/toolbox-office`, `@nanocell/toolbox-typst` if installed) AND sibling `../wasi-toolbox`:

1. **Base Toolbox (`../wasi-toolbox/packages/toolbox/`)**:
   - Read `nanocell-toolbox.toml` & `package.json`: list every `[[components]]` entry (`id`, `wasm`, `commands`, `aliases`, `multicall_argv0`, `capabilities.network`) and `[presets]`.
   - Diff installed `@nanocell/toolbox/wasm/*.wasm` (and installed manifest if present) against `../wasi-toolbox/packages/toolbox/nanocell-toolbox.toml` to map exact version transitions:
     - Legacy split (`~0.3.1`): `strings.wasm`, `wget.wasm`, `xh.wasm` standalone; `utils.wasm` and `xml.wasm` absent.
     - Consolidated manifest (`>= 0.3.14`): 13 base `.wasm` components (`coreutils`, `rg`, `sed`, `diffutils`, `awk-rs`, `jaq`, `find`, `archive`, `bc`, `utils` [18 CLIs + `uuid`], `xml` [`xmllint`, `xmlstarlet`, `htmlq`, `html2md`], `curl` [`curl`, `wget`, `xh`, `http`, `https`], `git`) + `nanocell-toolbox.toml`.
2. **Optional ToolPacks**:
   - `../wasi-toolbox/packages/toolbox-office/nanocell-toolbox.toml`: all 10 components (`excel`, `docx`, `pptx`, `pdf`, `office`, `email`, `ical`, `chart`, `image`, `render` [merged `diagram`]), `[presets]`, CLI commands/aliases, and `ptc.namespace` / `extra_namespaces` WIT interfaces.
   - `../wasi-toolbox/packages/toolbox-typst/nanocell-toolbox.toml`: `typst.wasm`, CLI commands, and `nanocell:typst/typst@0.1.0` WIT interface.
3. **Crate & Commit Delta**:
   - `ls ../wasi-toolbox/crates` and `git -C ../wasi-toolbox log v<installed-toolbox-ver>..HEAD --oneline` (or last 25 commits) to catch newly added CLIs, component consolidations, algorithm migrations (such as `bc` -> `dashu`), or WIT interface changes.

---

## 4. Gap Classification Definitions

| Status | Meaning | Action |
| --- | --- | --- |
| **`COVERED`** | Tested with real, non-trivial semantics in `verification-matrix.md` (and accurately version-gated if version-specific) | Cite exact Probe ID (`D#.#`) |
| **`SHALLOW`** | Probe exists, but misses important flags, negative cases, idiomatic patterns, WIT PTC checks, or host-side verification | Propose targeted expansion to existing Probe ID |
| **`MISSING`** | Agent-reachable feature exists in current `nanoneko` or currently installed upstream packages with zero live probe | Propose a concrete new Probe ID |
| **`UNRELEASED_UPSTREAM`** | Exists only in sibling upstream HEAD (`../nanocell`, `../nanocell-integrations`, `../wasi-toolbox`, `../unkernel`) ahead of installed packages | Record in **Pending Upstream Watchlist**, tagged `[gated in D#.#]` (already prepared) or `[needs gated probe]` (action required) |
| **`STALE`** | Matrix probe or Phase 0 version-gate rule references a removed, renamed, or merged component/command contradicted by current code | Propose exact removal or correction |
| **`OUT_OF_SCOPE`** | Internal SDK/FFI/browser/lower-level/peer-consumer surface (`nanocell-ffi`, `ai-sdk`, `HarnessCell`, `docker-runtime`, CLI-only `nanocell swap`, `unkernel` browser/GPU/WebUSB, `../kwemu`, `../dsh-nanocell`) not exposed through `nanoneko` | Document briefly with rationale |

---

## 5. Coverage Audit Report Template

Save the completed report to the gitignored path `.tmp/live-verify/coverage-audit-<YYYYMMDD-HHMMSS>.md` (never to Inver):

```markdown
# Nanoneko & Nanocell Verification Coverage Audit Report

- **Health Status**: `UP_TO_DATE` | `NEEDS_UPDATE` | `DRIFT_DETECTED`
- **Generated At**: `<ISO-8601 timestamp>`
- **Report Path**: `.tmp/live-verify/coverage-audit-<YYYYMMDD-HHMMSS>.md` (gitignored)
- **Models Used**: Inventory = `Gemini Helium (...)` | Audit = `Gemini Neon/Carbon (...)`
- **Last `nanoneko-live-verify` Commit**: `<sha> (<date>)`

## Multi-Repo Version & Commit Baseline

| Repository / Package | Installed / Tracked | Local / Upstream HEAD | Delta Summary |
| --- | --- | --- | --- |
| `nanoneko` (`.`) | ... | ... | `<N> commits since last skill update` |
| `@nanocell/core` + `@nanocell/native` (`../nanocell`) | ... | ... | `<N> commits ahead of installed` |
| `@nanocell/harness-runtime` (`../nanocell-integrations`) | ... | ... | `<N> commits ahead of installed` |
| `@nanocell/toolbox*` (`../wasi-toolbox`) | ... | ... | `<N> commits ahead; <M> base + <K> optional .wasm` |
| `unkernel` (`../unkernel`) | ... | ... | `<N> relevant OS Sandbox commits` |

## WASI `.wasm` Component Version-Gate Audit

| Component (`.wasm`) | Package & Version Gate | Matrix Probe(s) | Gate Accuracy | Notes |
| --- | --- | --- | --- | --- |
| `utils.wasm` | `@nanocell/toolbox` `>=0.3.2` / `>=0.3.14` | `D2.2, D2.4, D2.8` | `OK` / `DRIFT` | ... |
| ... | ... | ... | ... | ... |

## Coverage Summary

| Surface Area | COVERED | SHALLOW | MISSING | UNRELEASED_UPSTREAM | STALE | OUT_OF_SCOPE |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `nanoneko` MCP Tools, Session & Security | ... | ... | ... | ... | ... | ... |
| `nanoneko` Hooks, CLI, Federation & Plugin | ... | ... | ... | ... | ... | ... |
| `@nanocell/harness-runtime` (`../nanocell-integrations`) | ... | ... | ... | ... | ... | ... |
| Nanocell Bash 5, Native Builtins & VFS/CoW (`../nanocell`) | ... | ... | ... | ... | ... | ... |
| Nanocell QuickJS & Monty Stdlib / PTC (`../nanocell`) | ... | ... | ... | ... | ... | ... |
| WASI 0.3 Base & Optional ToolPacks (`../wasi-toolbox`) | ... | ... | ... | ... | ... | ... |
| OS Sandbox & `unkernel` (`../nanocell` + `../unkernel`) | ... | ... | ... | ... | ... | ... |

## Actionable Gaps (`MISSING`, `SHALLOW`, `STALE`)

### 1. [MISSING|SHALLOW|STALE] <Capability Name>
- **Source Truth**: clickable file link(s) in `.`, `../nanocell`, `../nanocell-integrations`, `../wasi-toolbox`, or `../unkernel`
- **Current Matrix State**: none / Probe `<ID>`
- **Recommended Patch**: exact Probe ID, WASI version gate (if any), and real non-fake test assertions to add or update

## Pending Upstream Watchlist (`UNRELEASED_UPSTREAM`)

- `<feature>` (`<repo>` commit `<sha>`): `[gated in D#.#]` or `[needs gated probe]` — activate once installed `@nanocell/*` / `unkernel` bumps to `><ver>`.

## Explicitly Out of Scope (`OUT_OF_SCOPE`)

- Brief bulleted list with rationale (`crates/nanocell-ffi`, `packages/ai-sdk`, `HarnessCell`, `docker-runtime.ts`, `unkernel` browser/GPU/WebUSB/Tailscale GUI, `../kwemu`, `../dsh-nanocell`).
```
