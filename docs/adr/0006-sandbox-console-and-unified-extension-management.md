# Unified Sandbox Console, Persistent ToolPack Store, and CLI Parity

Status: accepted (extends [ADR-0004](./0004-official-surface-sandbox-observability.md); preserves the read-only **Sandbox Monitor** view and telemetry invariants)

Managing **Federated MCP Servers**, **MCP Handoff**, optional **ToolPacks**, and global configuration solely through manual `config.toml` edits creates friction and leaves `ptc.*` underutilized. We therefore promote the Antigravity App plugin panel into a single four-tab **Sandbox Console** (`Monitor`, `MCP Servers`, `ToolPacks`, `Settings`) while keeping the existing **Sandbox Monitor** tab design unchanged, store installed **ToolPacks** in a persistent user-scoped directory outside `${PLUGIN_ROOT}`, and back both the App UI and `nanoneko-ctl` CLI with one shared management service layer and configuration source of truth.

## Considered Options

- **Single four-tab Sandbox Console + dual-gated app-only management tools + persistent `~/.config/nanoneko/toolboxes/` store + full CLI parity (chosen)**:
  - Keep the existing `monitor` tool name and `ui://nanoneko/monitor.html` resource URI for compatibility; wrap the unmodified **Sandbox Monitor** view as the first tab (`Monitor`) alongside `MCP Servers`, `ToolPacks`, and `Settings`.
  - Protect all management read/write tools with two independent gates: `_meta.ui.visibility: ["app"]` AND dynamic registration only when MCP `initialize` declares `io.modelcontextprotocol/ui`. This guarantees neither Antigravity CLI nor any LLM agent can discover or invoke privileged configuration/install mutations.
  - Install optional npm **ToolPacks** (`@nanocell/toolbox-office`, `@nanocell/toolbox-typst`, or third-party packages) into `~/.config/nanoneko/toolboxes/` (outside `${PLUGIN_ROOT}`) so installed extensions survive plugin upgrades and are shared across App and CLI. Support manual version checks and atomic validated upgrades (validating `nanocell-toolbox.toml`, `abi = "wasip3"`, SHA-256 digests, and protected-command guards before committing, rolling back on failure, and preserving user `preset`/`commands`/`include`/`exclude` filters).
  - Write all management changes atomically to `~/.config/nanoneko/config.toml` (and `~/.config/nanoneko/handoff.json` + Antigravity `mcp_config.json` during explicit **MCP Handoff**), hot-reconciling **Federated MCP Server** changes in the live `McpFederationHub` and applying **ToolPack** reloads only when the target **Session** is idle (rejecting disruptive reloads while `ptc`/`exec` calls are in flight).
  - Execute npm package installs/updates exclusively in the host MCP server process so the HTML bundle preserves default-deny CSP (`_meta.ui.csp = {}`) with zero external network origins.
  - Ship 100% feature-equivalent CLI commands (`nanoneko-ctl mcp`, `nanoneko-ctl toolbox`, `nanoneko-ctl config`, plus TTY opt-in prompts during `nanoneko-ctl install`) over the exact same service layer.
- **Maintain separate App panels for monitoring and settings**: Rejected because duplicating entrypoints fragments sidebar navigation and splits shared i18n, theming, and telemetry state across multiple HTML bundles.
- **Install optional ToolPacks inside `${PLUGIN_ROOT}/node_modules/`**: Rejected because `agy plugin install` and plugin upgrades replace `${PLUGIN_ROOT}` and would wipe user-installed extensions.
- **Silent background auto-updates for ToolPacks**: Rejected to avoid unexpected network access, surprise ABI/command drift, or mid-session disruption.

## Consequences

- Antigravity App and Antigravity CLI maintain complete functional parity: every configuration, **ToolPack**, and **Federated MCP Server** action available in **Sandbox Console** is identically scriptable through `nanoneko-ctl`.
- The **Sandbox Monitor** tab remains strictly read-only with unchanged visual design, and telemetry snapshots remain redacted and ephemeral.
- Model context stays completely free of management write tool schemas across both App and CLI.
