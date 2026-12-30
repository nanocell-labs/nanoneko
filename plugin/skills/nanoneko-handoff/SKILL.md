---
name: nanoneko-handoff
description: >-
  Manage nanoneko Federated MCP Servers and MCP Handoff (adopting user-configured
  Antigravity MCP servers into ptc.* federation, optionally disabling
  Antigravity's direct copy, testing connectivity, and restoring all handed-off
  servers before uninstalling nanoneko). Use when managing MCP servers, MCP
  Handoff, or uninstalling the nanoneko plugin safely.
---

# Nanoneko MCP Management, Handoff & Safe Uninstall

**MCP Handoff** moves user-configured servers from `~/.gemini/config/mcp_config.json` or `<workspace>/.agents/mcp_config.json` into `nanoneko` as **Federated MCP Servers** (`ptc.<server>.*`) so agents can compose and filter them programmatically in code without bloating chat context.

> Marketplace OAuth-managed plugins are excluded from handoff and remain managed by Antigravity.

## 1. Visual Management (Antigravity App Sandbox Console)

In **Antigravity App**, users can open the **Sandbox Console** (`monitor` tool → **MCP Servers** tab) to inspect configured servers, add/edit/enable/disable/remove direct `stdio` or HTTP servers, test live connectivity, and adopt/release/restore Antigravity MCP candidates with immediate session hot-sync.

## 2. CLI Management (`nanoneko-ctl mcp`)

The commands below assume `@nanocell/agy-nanoneko` is installed globally (`nanoneko-ctl`, aliased as `nanoneko`, on `PATH`). If installed from a release archive or source without the global CLI, substitute `node ~/.gemini/config/plugins/nanoneko/scripts/nanoneko-ctl.mjs` (on Windows PowerShell: `node "$HOME/.gemini/config/plugins/nanoneko/scripts/nanoneko-ctl.mjs"`) for `nanoneko-ctl`.

Inspect handoff and federated MCP status (or call lazy tool `session(action: "handoff_status")`):

```bash
nanoneko-ctl mcp status
nanoneko-ctl mcp discover
```

Never mutate Antigravity's `mcp_config.json` without explicit user consent. Guide the user to run (or run after explicit approval):

```bash
# Adopt a global MCP server and disable Antigravity's direct registration
nanoneko-ctl mcp adopt <server-name> --disable-agy

# Adopt a workspace MCP server
nanoneko-ctl mcp adopt <server-name> --workspace <path> --disable-agy

# Release a single server and restore its original Antigravity state
nanoneko-ctl mcp release <server-name>

# Add, test, toggle, or remove direct Federated MCP Servers in config.toml
nanoneko-ctl mcp add <name> --command <cmd> --arg <value>
nanoneko-ctl mcp add <name> --url https://mcp.example.com/mcp
nanoneko-ctl mcp test <name>
nanoneko-ctl mcp enable <name>
nanoneko-ctl mcp disable <name>
nanoneko-ctl mcp remove <name>
```

Every handoff is recorded in the external **Handoff Ledger** at `~/.config/nanoneko/handoff.json`, outside the plugin installation directory.

## 3. Restore & Uninstall Safely

Because `agy plugin uninstall` does not invoke plugin cleanup hooks, always restore handed-off servers (and any chained CLI `statusLine`) first.

Restore all handed-off MCP servers without uninstalling:

```bash
nanoneko-ctl mcp restore
```

Restore all handed-off MCP servers and CLI `statusLine`, uninstall the `nanoneko` plugin, and remove the global package (`--keep-handoff` / `--keep-statusline` to preserve either):

```bash
# npm
nanoneko-ctl uninstall
npm uninstall -g @nanocell/agy-nanoneko

# pnpm
nanoneko-ctl uninstall
pnpm remove -g @nanocell/agy-nanoneko

# Vite+ (vp)
nanoneko-ctl uninstall
vp uninstall -g @nanocell/agy-nanoneko
```

When uninstalling without the global CLI (archive or source install), run `mcp restore` (and `statusline uninstall` if configured) with the bundled script as a separate step before `agy plugin uninstall nanoneko` so the plugin directory is not locked while being removed.

On macOS / Linux:

```bash
node ~/.gemini/config/plugins/nanoneko/scripts/nanoneko-ctl.mjs mcp restore
agy plugin uninstall nanoneko
```

On Windows (PowerShell):

```powershell
node "$HOME/.gemini/config/plugins/nanoneko/scripts/nanoneko-ctl.mjs" mcp restore
agy plugin uninstall nanoneko
```
