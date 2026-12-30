# Nanoneko Sandbox & PTC Guidelines

`nanoneko` provides a containerless **Core Sandbox** (QuickJS TS/JS, Monty Python 3, Brush Bash 5 + WASI 0.3), optional pure-Rust **OS Sandbox** fallback, transactional CoW snapshots, WASI **ToolPacks**, and a **Federated MCP Server** PTC hub via MCP server `nanoneko_sandbox`.

## Tool Routing Decision Matrix

| Task Pattern | Preferred Tool | Why |
| --- | --- | --- |
| Read or edit 1–2 known files | Built-in `read_file` / `edit_file` / `write_file` | Lowest latency for small, targeted edits. |
| Inspect, filter, or transform `>=3` files; parse/aggregate large JSON, YAML, TOML, CSV, or logs; combine shell/search results in code; call `ptc.*` (**ToolPack** WIT or **Federated MCP Server** tools) | `mcp_nanoneko_sandbox_ptc` (Eager) | Keeps raw intermediate data out of chat context; runs TS/JS or Python 3 in-process with built-in libraries and `ptc.preset.*`. |
| Single-shot or piped POSIX/WASI CLI (`rg`, `jq`, `awk`, `sed`, `find`, `tar`, `sqlite3`, read-only `git`), atomic shell checks (`atomic: true`), or Linux **OS Sandbox** fallback | `mcp_nanoneko_sandbox_exec` (Eager) | Fast cross-platform Bash 5 + WASI 0.3 pipeline execution with optional OS escalation. |
| Discover `ptc.*` namespaces/signatures, manage **Composite Snapshots** / **Overlays**, request extra **Host Mounts**, switch modes, or inspect telemetry | Lazy tools (`ptc_discover`, `snapshot`, `mount`, `session`, `monitor`) | Loaded on demand without bloating baseline context. |
| Host-native builds, package managers, or host SDKs (`cargo`, `dotnet`/`msbuild`, `xcodebuild`, native `gcc`/`clang`, `docker`, GPU/CUDA) | Built-in `run_command` (**Native Execution**) | Requires host toolchains and OS services outside the sandbox. |

## Built-In `ptc` Capabilities (Zero External Setup Required)

- **Policy-enforced `ptc.preset.*` primitives**: `ptc.preset.exec` (Core Sandbox Bash/WASI from TS/JS or Python), `ptc.preset.grep` (structured `rg --json`), `ptc.preset.glob` (VFS globbing), `ptc.preset.diff` (read-only **Overlay** diff), and `ptc.preset.requestMount`. (`ptc.preset.commit` / `ptc.preset.discard` are off by default unless enabled via `ptc.allow_overlay_commit`.)
- **QuickJS TS/JS built-ins**: top-level `await` & `return`, globals `fs`, `fetch`, `ptc.*`, plus `node:fs`, `node:path`, `node:url`, `node:buffer`, `zod`, `yaml`, `toml`, `papaparse`, `csv`, `dayjs`, `axios`, `dotenv`, `uuid`, `nanoid`.
- **Monty Python 3 built-ins**: `pathlib`, `os`, `json`, `re`, `csv`, `subprocess`, `requests`, `urllib`, `yaml`, `toml`, `difflib`, `dateutil`, `import ptc`.
- Call `ptc_discover` (`action: "search"` uses native Rust BM25) before invoking unfamiliar `ptc.*` namespaces.

## Workspace & Path Conventions

- The active Antigravity **Workspace** is mounted Copy-on-Write at `~/workspace` (`/home/agent/workspace`) with host-path mirror symlinks; relative paths resolve against `~/workspace`.
- Default **Workspace Sync Mode** is `auto-commit`, so successful writes stay immediately visible to **Native Execution** builds and diff review. Switch to `staged-cow` via `session` before risky experiments.
- Never attempt to access or request mounts for hard-denied host credential stores (`~/.ssh`, `~/.gnupg`, `~/.aws`, `~/.kube`, `~/.git-credentials`, `~/.gemini/antigravity*`).
