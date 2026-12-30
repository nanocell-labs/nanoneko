# Nanoneko Sandbox & PTC Guidelines

`nanoneko` provides a containerless **Core Sandbox** (QuickJS TS/JS, Monty Python 3, Brush Bash 5 + WASI 0.3), optional pure-Rust **OS Sandbox** fallback, transactional CoW snapshots, WASI **ToolPacks**, and a **Federated MCP Server** PTC hub via MCP server `nanoneko_sandbox`.

## Tool Routing Decision Matrix

| Task Pattern | Preferred Tool | Why |
| --- | --- | --- |
| Read or edit 1–2 known files | Built-in `read_file` / `edit_file` / `write_file` | Lowest latency for small, targeted edits. |
| Inspect, filter, or refactor `>=3` files; parse/aggregate JSON, YAML, TOML, CSV, or logs; process Office/PDF/diagram/image/Typst files via installed **ToolPacks**; or chain/filter **Federated MCP Server** calls | `mcp_nanoneko_sandbox_ptc` (Eager) | Keeps raw intermediate payloads out of chat context; runs TS/JS or Python 3 in-process with built-in libraries and `ptc.*`. |
| Concise single-shot or piped POSIX/WASI CLI (`rg`, `jq`, `awk`, `sed`, `find`, `tar`, `sqlite3`, read-only `git`), atomic shell checks (`atomic: true`), or Linux **OS Sandbox** fallback | `mcp_nanoneko_sandbox_exec` (Eager) | Fast cross-platform Bash 5 + WASI 0.3 pipeline execution with optional OS escalation. |
| Discover `ptc.*` namespaces/signatures, manage **Composite Snapshots** / **Overlays**, request extra **Host Mounts**, switch modes, or open **Sandbox Console** / telemetry | Lazy tools (`ptc_discover`, `snapshot`, `mount`, `session`, `monitor`) | Loaded on demand without bloating baseline context. |
| Host-native builds, package managers, or host SDKs (`cargo`, `dotnet`/`msbuild`, `xcodebuild`, native `gcc`/`clang`, `docker`, GPU/CUDA) | Built-in `run_command` (**Native Execution**) | Requires host toolchains and OS services outside the sandbox. |

## PTC Runtime Contract

- **Async & result shape**: Every `ptc.<ns>.<fn>(args)` call is async (`await ptc.<ns>.<fn>(...)`) in **both** TS/JS and Python 3, returning `{ ok, data, error }`.
- **Return convention**: QuickJS TS/JS supports top-level `await` & `return`; Monty Python 3 supports top-level `await` and returns its **final expression** (do not write top-level `return`).
- **Built-in `ptc.preset.*`**: `exec`, `grep`, `glob`, `diff`, `requestMount`, `sessionInfo`, `listMounts` (`commit` / `discard` stay off unless enabled via `ptc.allow_overlay_commit`).
- **Discovery first**: Call `ptc_discover` (`action: "search"` uses native Rust BM25) before invoking unfamiliar **ToolPack** or **Federated MCP Server** namespaces; full read-only stubs live at `/home/agent/nanocell/tools/`.

## Workspace & Security Conventions

- The active Antigravity **Workspace** is mounted Copy-on-Write at `/home/agent/workspace` (`~/workspace` in Bash). In JS `fs` and Python `Path`, use relative paths or `/home/agent/workspace` (not `~`, which is only expanded by Bash).
- Default **Workspace Sync Mode** is `auto-commit`, keeping successful writes immediately visible to **Native Execution** builds and diff review. Switch to `staged-cow` via `session` before risky experiments.
- Never access or request mounts for hard-denied host paths (`~/.ssh`, `~/.gnupg`, `~/.aws`, `~/.kube`, `~/.git-credentials`, `~/.gemini/antigravity*`, `~/.config/nanoneko/handoff.json`).
