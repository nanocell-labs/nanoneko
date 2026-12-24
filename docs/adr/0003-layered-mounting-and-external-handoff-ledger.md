# Layered Mounting, Single-Overlay Invariant, and External Handoff Ledger

Status: accepted

A global Antigravity plugin's MCP `stdio` process starts in the plugin directory rather than the user's project directory, and Antigravity provides no `PluginUninstall` lifecycle hook. We therefore combine a `SessionStart` hook for automatic **Workspace** binding, a strict 4-layer mount model enforcing a **Single-Overlay Invariant** via **Alias Mounts**, and an external **Handoff Ledger** stored outside the plugin directory for reversible **MCP Handoff**.

## Considered Options

- **`SessionStart` hook + 4-layer explicit mounts with `mountAlias` deduplication + external `~/.config/nanoneko/handoff.json` (chosen)**:
  - `SessionStart` writes `(rootConversationId -> workspacePaths, cwd)` to `${PLUGIN_DATA}/sessions/` and injects a compact session notice, while every MCP tool also accepts explicit `workspace`/`sessionId` overrides if hooks are disabled.
  - Only active **Workspaces** (Copy-on-Write, default `auto-commit` for interoperability with **Native Execution**), ephemeral memory `/tmp`, and explicitly approved **Mount Grants** (via MCP Elicitation) are mounted; host root `/` and `~/.gemini/antigravity*` are never mounted by default.
  - Overlapping ancestor/descendant mounts enforce a Single-Overlay Invariant: subpaths reuse existing mounts, and ancestor mounts wrapping an active **Workspace** immediately attach an **Alias Mount** (`cell.mountAlias`) at the overlapping child prefix.
  - **MCP Handoff** covers user global/workspace `mcp_config.json` servers only, requires explicit CLI or MCP Elicitation confirmation, and persists prior state in `~/.config/nanoneko/handoff.json` so `nanoneko-ctl mcp restore` / `nanoneko-ctl uninstall` can reliably re-enable handed-off servers even if the plugin directory is replaced or removed.
- **Mount host root `/` in `list` mode (DSH pattern)**: Unnecessary in Antigravity because the host already manages file discovery permissions, awkward across Windows multi-drive roots, and widens the surface area.
- **Default `staged-cow` sync mode**: Prevents host mutations until explicit commit, but causes split-brain failures whenever the agent edits files in `nanoneko` and immediately runs a host build via **Native Execution** (`run_command`). Kept as an opt-in **Workspace Sync Mode** instead.
- **Store handoff state inside `${PLUGIN_ROOT}` or auto-mirror all Antigravity MCP servers**: Storing state inside the plugin directory loses restoration metadata on `agy plugin uninstall`, and silently mirroring all servers causes duplicate processes and breaks Antigravity-managed Marketplace OAuth sessions.

## Consequences

- No host directory tree can ever be backed by two diverging Copy-on-Write **Overlays** within a **Session**, preventing duplicate file views and double-commit data loss.
- Sensitive host directories (`~/.ssh`, `~/.gnupg`, `~/.aws`, `~/.kube`, `~/.git-credentials`, `~/.gemini/antigravity*`, `~/.config/nanoneko/handoff.json`) are permanently hard-denied and cannot be granted interactively; workspace secret files default to `deny` unless explicitly overridden.
- Users who uninstall `nanoneko` via bare `agy plugin uninstall nanoneko` rather than `nanoneko-ctl uninstall` can still restore all previously disabled Antigravity MCP servers at any time from `~/.config/nanoneko/handoff.json`.
