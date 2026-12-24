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

## 1. Inspect Handoff Status

Call lazy tool `session` with `action: "handoff_status"` or run:

```bash
node <plugin-root>/scripts/nanoneko-ctl.mjs mcp status
```

## 2. Adopt or Release an Antigravity MCP Server

Never mutate Antigravity's `mcp_config.json` without explicit user consent. Guide the user to run (or run after explicit approval):

```bash
# Adopt a global MCP server and disable Antigravity's direct registration
node <plugin-root>/scripts/nanoneko-ctl.mjs mcp adopt <server-name> --disable-agy

# Adopt a workspace MCP server
node <plugin-root>/scripts/nanoneko-ctl.mjs mcp adopt <server-name> --workspace <path> --disable-agy

# Release a single server and restore its original Antigravity state
node <plugin-root>/scripts/nanoneko-ctl.mjs mcp release <server-name>
```

Every handoff is recorded in the external **Handoff Ledger** at `~/.config/nanoneko/handoff.json`, outside the plugin installation directory.

## 3. Restore & Uninstall Safely

Because `agy plugin uninstall` does not invoke plugin cleanup hooks, always restore handed-off servers first:

```bash
# Restore all handed-off MCP servers without uninstalling
node <plugin-root>/scripts/nanoneko-ctl.mjs mcp restore

# Restore all handed-off MCP servers and uninstall the nanoneko plugin
node <plugin-root>/scripts/nanoneko-ctl.mjs uninstall
```
