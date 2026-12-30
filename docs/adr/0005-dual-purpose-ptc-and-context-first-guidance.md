# Dual-Purpose PTC Positioning, Context-First Guidance, and Scoped Local Primitives

Status: accepted

In real Antigravity sessions, agents rarely invoke `ptc` when no external **Federated MCP Server** is configured, because the default `ptc.*` catalog exposes only session metadata helpers, QuickJS (`ts`/`js`) lacks a shell execution bridge comparable to Monty Python's `subprocess`, and plugin guidance frames `ptc` primarily around external MCP orchestration. We therefore reposition `ptc` as a dual-purpose engine—serving both standalone local batch processing/structured data transformation and federated/WIT tool orchestration—using context-first guidance (without `PreToolUse` interception) paired with a minimal set of policy-enforced local `ptc.preset.*` primitives.

## Considered Options

- **Context-first guidance + minimal local `ptc.preset.*` primitives + opt-in overlay commit (chosen)**:
  - Refactor `plugin/rules/AGENTS.md`, `plugin/skills/nanoneko-ptc/SKILL.md`, `plugin/agents/sandbox-worker.md`, MCP server instructions, and eager tool descriptions to advertise built-in libraries (`zod`, `yaml`, `toml`, `papaparse`, `dayjs`, `axios`, `requests`, `difflib`, `subprocess`) and clear routing thresholds between `ptc`, `exec`, `read_file`, and **Native Execution**.
  - Enrich the `SessionStart` hook with two channels: a compact model-visible `systemMessage` listing currently active `ptc.*` namespaces (**ToolPack** WIT interfaces, **Federated MCP Servers**, and local presets) plus routing triggers, and a zero-model-token `metadata.user_markdown` prompt shown to the user only when adoptable non-OAuth MCP servers are detected.
  - Delegate `ptc_discover(action: "search")` directly to Nanocell's native Rust BM25 search (`cell.ptc.search` / `renderSearch`).
  - Add four policy-enforced local primitives under `ptc.preset.*`: `exec` (Core Sandbox shell/WASI execution for QuickJS and Monty), `grep` (structured `rg --json` matches), `glob` (workspace path matching), and `diff` (read-only **Overlay** diff). Keep `commit` and `discard` off by default, exposed under `ptc.preset.*` only when the user explicitly enables `ptc.allow_overlay_commit` in global configuration (or a trusted project configuration); untrusted workspace configs are strictly prevented from enabling it.
- **Add `PreToolUse` hook interception to block or rewrite `run_command`**: Rejected because synchronous `PreToolUse` hooks add per-call process latency across every tool invocation, risk breaking host-SDK or virtual-environment scripts, and cannot transparently redirect a built-in tool call into an MCP `ptc` call.
- **Expose `commit`/`discard` unconditionally in `ptc.preset.*`**: Rejected because scripted agents running exploratory code under `staged-cow` should not silently flush unreviewed **Overlay** edits to host disk unless the user explicitly opts in.

## Consequences

- Agents gain immediate value from `ptc` on standalone repositories (structured search, multi-file transforms, data aggregation, and **ToolPack** WIT calls) even before adopting any external **Federated MCP Server**.
- Zero runtime latency is added to non-Nanoneko Antigravity tool calls.
- All local `ptc.preset.*` primitives execute strictly inside the **Session**'s mirrored `PolicyVfs` and active **Network Policy Mode**, preserving hard-deny and workspace-secret isolation.
