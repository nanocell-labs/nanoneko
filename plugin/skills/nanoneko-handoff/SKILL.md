---
name: nanoneko-handoff
description: >-
  Adopt user-configured Antigravity MCP servers into nanoneko PTC federation,
  optionally disabling Antigravity's direct copy, and restore all handed-off
  servers before uninstalling nanoneko. Use when managing MCP Handoff or
  uninstalling the nanoneko plugin safely.
---

# Nanoneko MCP Handoff & Safe Uninstall

**MCP Handoff** moves user-configured servers from `~/.gemini/config/mcp_config.json` or `<workspace>/.agents/mcp_config.json` into `nanoneko` as **Federated MCP Servers** (`ptc.<server>.*`) so agents can compose them programmatically in code without bloating chat context.

> Marketplace OAuth-managed plugins are excluded from handoff and remain managed by Antigravity.

The commands below assume `@nanocell/agy-nanoneko` is installed globally (`nanoneko-ctl`, aliased as `nanoneko`, on `PATH`). If installed from a release archive or source without the global CLI, substitute `node ~/.gemini/config/plugins/nanoneko/scripts/nanoneko-ctl.mjs` (on Windows PowerShell: `node "$HOME/.gemini/config/plugins/nanoneko/scripts/nanoneko-ctl.mjs"`) for `nanoneko-ctl`.

## 1. Inspect Handoff Status

Call lazy tool `session` with `action: "handoff_status"` or run:

```bash
nanoneko-ctl mcp status
```

## 2. Adopt or Release an Antigravity MCP Server

Never mutate Antigravity's `mcp_config.json` without explicit user consent. Guide the user to run (or run after explicit approval):

Adopt a global MCP server and disable Antigravity's direct registration:

```bash
nanoneko-ctl mcp adopt <server-name> --disable-agy
```

Adopt a workspace MCP server:

```bash
nanoneko-ctl mcp adopt <server-name> --workspace <path> --disable-agy
```

Release a single server and restore its original Antigravity state:

```bash
nanoneko-ctl mcp release <server-name>
```

Every handoff is recorded in the external **Handoff Ledger** at `~/.config/nanoneko/handoff.json`, outside the plugin installation directory.

## 3. Restore & Uninstall Safely

Because `agy plugin uninstall` does not invoke plugin cleanup hooks, always restore handed-off servers first.

Restore all handed-off MCP servers without uninstalling:

```bash
nanoneko-ctl mcp restore
```

Restore all handed-off MCP servers, uninstall the `nanoneko` plugin, and remove the global package (with npm):

```bash
nanoneko-ctl uninstall
npm uninstall -g @nanocell/agy-nanoneko
```

Or with pnpm:

```bash
nanoneko-ctl uninstall
pnpm remove -g @nanocell/agy-nanoneko
```

Or with Vite+ (`vp`):

```bash
nanoneko-ctl uninstall
vp uninstall -g @nanocell/agy-nanoneko
```

When uninstalling without the global CLI (archive or source install), run `mcp restore` with the bundled script as a separate step before `agy plugin uninstall nanoneko` so the plugin directory is not locked while being removed.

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
