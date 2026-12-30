# Nanoneko

A lightweight sandbox and Programmatic Tool Calling (PTC) plugin for Google Antigravity, providing containerless execution, Copy-on-Write workspace isolation, and federated MCP tool orchestration across desktop and CLI sessions.

## Language

### Execution Topology

**Core Sandbox**:
The containerless in-process execution layer combining scripting runtimes and a POSIX shell toolchain over a **Session** virtual filesystem.
_Avoid_: L1, L2, embedded tier, local tier

**OS Sandbox**:
The optional outer operating-system execution layer providing full OS or Linux userland isolation for workloads that exceed the **Core Sandbox**.
_Avoid_: L3, fallback VM, Linux tier

**Session**:
An isolated sandbox execution boundary bound to a **Workspace**, owning its virtual filesystem state, mount table, capability policies, and active **PTC Tool** catalog.
_Avoid_: Cell, sandbox instance, container

**Workspace**:
A host project directory attached to a **Session** as its primary working directory.
_Avoid_: Project dir, working folder, repo root

**Native Execution**:
Execution performed directly through Antigravity's host tools rather than inside a **Session**, reserved for workloads that depend on host-installed toolchains, compilers, or system daemons.
_Avoid_: Unsandboxed fallback, host bypass

### Filesystem & Isolation

**Host Mount**:
A host directory attached into a **Session** in either read-only or Copy-on-Write mode.
_Avoid_: Bind mount, folder share, host dir

**Alias Mount**:
An additional mount path pointing to the exact same underlying **Host Mount** instance with zero duplication, ensuring overlapping paths share a single **Overlay** and are excluded from duplicate diffing or commits.
_Avoid_: Mirror mount, duplicate overlay, hard mount

**Overlay**:
The isolated writable upper layer of a Copy-on-Write **Host Mount** that holds staged file changes until committed to or discarded from the host **Workspace**.
_Avoid_: Diff layer, scratch layer, shadow dir

**Workspace Sync Mode**:
The strategy governing when **Overlay** changes propagate to the host **Workspace** — either **Auto-Commit** (synced after each successful operation for seamless **Native Execution** interoperability) or **Staged CoW** (held in the **Overlay** until explicitly committed or discarded).
_Avoid_: Flush policy, writeback mode

**Mount Grant**:
A **Session**-scoped read or write authorization for a host directory outside the **Workspace**, automatically promoted from file requests to their parent directory.
_Avoid_: Path permit, folder token, bind override

**Composite Snapshot**:
A point-in-time checkpoint spanning a **Session** filesystem and its tracked writable mounts, enabling atomic rollback.
_Avoid_: Full backup, global snapshot, checkpoint

**Policy-Enforced Access**:
Filesystem and network access evaluated against **Session** capability rules (`rw`, `ro`, `list`, or `deny`), matching the exact boundary visible to sandboxed code.
_Avoid_: Restricted mode, guarded access

**Network Policy Mode**:
The outbound guest network policy applied to a **Session** — `allow` (public internet allowed with private-network SSRF protection), `ask` (default-deny with per-domain interactive grants), `bypass` (unrestricted outbound including private and loopback addresses), or `deny` (offline guest while host-side **Federated MCP Server** calls remain available).
_Avoid_: Firewall toggle, offline flag, internet mode

### Programmatic Tool Calling & Federation

**PTC Tool**:
A structured host or external capability exposed to in-process scripting runtimes under a two-tier namespace catalog for programmatic composition.
_Avoid_: Function tool, callback tool, script helper

**ToolPack**:
A declarative bundle of sandboxed WebAssembly CLI commands and typed **PTC Tool** interfaces installed into a **Session** as an optional capability extension.
_Avoid_: Plugin pack, wasm bundle, extra toolbox

**Federated MCP Server**:
An external Model Context Protocol server connected to by Nanoneko and exposed inside a **Session** as a namespaced **PTC Tool** catalog.
_Avoid_: Downstream server, child MCP, proxied plugin

**MCP Handoff**:
The reversible transfer of an Antigravity-registered MCP server into **Federated MCP Server** management by disabling Antigravity's direct registration and recording its prior state in the **Handoff Ledger** for restoration upon detachment or uninstall.
_Avoid_: MCP hijack, MCP shadowing, MCP takeover

**Handoff Ledger**:
The persistent record stored outside the plugin installation directory that tracks every active **MCP Handoff** and its pre-handoff configuration state so restoration survives plugin upgrades or uninstallation.
_Avoid_: Backup file, override cache, state dump

### Console & Observability

**Sandbox Console**:
The multi-tab interactive Antigravity App surface uniting the read-only **Sandbox Monitor** view with unified management views for **Federated MCP Servers**, **ToolPacks**, and global sandbox settings.
_Avoid_: Admin dashboard, plugin popup, settings modal

**Sandbox Monitor**:
The read-only observability surface presenting live **Session** runtime state, resource occupancy, and invocation activity across Antigravity desktop and CLI environments.
_Avoid_: Status capsule, dashboard widget, sidecar panel

**Telemetry Snapshot**:
An ephemeral, per-process runtime state record published by a live Nanoneko server for cross-process observability without background daemons or open network ports.
_Avoid_: Metrics dump, heartbeat cache, status log

**Status Line Chain**:
A reversible wrapper in Antigravity CLI's status line configuration that preserves and delegates to any pre-existing status command while appending Nanoneko's live status output.
_Avoid_: Statusline override, prompt hook, bar injector
