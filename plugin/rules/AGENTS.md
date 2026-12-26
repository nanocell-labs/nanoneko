# Nanoneko Sandbox & PTC Guidelines

`nanoneko` provides a lightweight, containerless **Core Sandbox** (QuickJS TS/JS, Monty Python 3, Brush Bash 5 + WASI 0.3 CLI tools), optional **OS Sandbox** fallback, transactional CoW snapshots, and a **Federated MCP Server** PTC hub via MCP server `nanoneko_sandbox`.

## When to Use `nanoneko`

- **`mcp_nanoneko_sandbox_ptc` (Eager)**: Prefer for multi-step data filtering, bulk file transformations, batch repository analysis, or programmatic composition of `ptc.*` tools so raw intermediate payloads stay out of chat context.
- **`mcp_nanoneko_sandbox_exec` (Eager)**: Prefer for fast cross-platform POSIX Bash 5 pipelines (`rg`, `jq`, `awk`, `sed`, `find`, `tar`, `git` read-only), atomic scripts (`atomic: true`), or isolated `staged-cow` experiments.
- **Lazy management tools** (`ptc_discover`, `snapshot`, `mount`, `session`, `monitor`): Load on demand to search `ptc.*` namespaces, create/rollback/commit **Composite Snapshots** and **Overlays**, request extra **Host Mounts**, switch sync/network/OS modes, or open the read-only **Sandbox Monitor**.

## Execution Boundary (Keep in Native Execution)

- **Do NOT run host-native toolchain builds inside `nanoneko`**: Always use Antigravity's built-in `run_command` (**Native Execution**) for `cargo`, `dotnet`/`msbuild`, `xcodebuild`, native `gcc`/`clang`, `docker`, GPU/CUDA workloads, or project builds relying on host SDKs.
- Built-in Antigravity tools (`read_file`, `write_file`, `edit_file`, `search_web`, browser tools, subagents) coexist normally alongside `nanoneko`.

## Workspace & Path Conventions

- The active Antigravity **Workspace** is mounted Copy-on-Write at `~/workspace` (`/home/agent/workspace`) with host-path mirror symlinks; relative paths resolve against `~/workspace`.
- Default **Workspace Sync Mode** is `auto-commit`, so successful writes stay immediately visible to Native Execution builds and diff review. Switch to `staged-cow` via `session` when running risky experiments.
- Never attempt to access or request mounts for host credential stores (`~/.ssh`, `~/.gnupg`, `~/.aws`, `~/.kube`, `~/.git-credentials`, `~/.gemini/antigravity*`).
