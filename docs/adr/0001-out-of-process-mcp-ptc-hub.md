# Out-of-Process MCP-to-PTC Hub Instead of Host Built-In Tool Bridging

Status: accepted

Google Antigravity executes plugins out-of-process (via `stdio` or Streamable HTTP MCP servers, synchronous shell hooks, and App-only sidecars) and does not expose an in-process runtime hook or reverse RPC channel for invoking built-in Antigravity tools (`read_file`, `write_file`, `edit_file`, `run_command`, `search_web`, browser tools, or subagents) from inside a plugin. We therefore design `nanoneko` as a parallel **Core Sandbox** / **OS Sandbox** and **MCP-to-PTC Hub** exposed through a native Antigravity plugin (`sandbox` MCP server with 2 eager tools `ptc` and `exec` plus 4 lazy management tools), while keeping host-native toolchain builds in **Native Execution**.

## Considered Options

- **Parallel MCP-to-PTC Hub (chosen)**: Expose Nanocell's in-process TypeScript/JavaScript (QuickJS) and Python (Monty) PTC runtimes, WASI 0.3 shell, transactional VFS, and explicitly federated downstream MCP servers (`ptc.<server>.*`) through a native Antigravity MCP server. Pair with concise plugin rules, skills, and an optional strict `sandbox-worker` custom agent.
- **Intercept built-in tools via `PreToolUse` hooks**: `PreToolUse` hooks can deny calls or shallow-overwrite arguments on the same tool, but cannot transparently redirect built-in tools into a different MCP tool, cannot bridge multi-tool PTC scripts, and would break host-native toolchain builds (`cargo`, `msbuild`, `xcodebuild`, `docker`).
- **Build on Antigravity `run_workflow` (`call_tool`)**: Antigravity's dynamic workflow `call_tool` runs in a host Python subprocess managed by Antigravity itself, supports only a fixed built-in subset (excluding `run_command` and arbitrary MCP servers), and cannot embed Nanocell as an execution backend.

## Consequences

- PTC programs inside a **Session** can programmatically compose sandbox VFS/shell primitives, WASI 0.3 toolboxes, policy-guarded HTTP, and any **Federated MCP Server** registered through Nanocell's `PtcToolBus`, avoiding intermediate tool-result context bloat.
- PTC programs cannot directly call Antigravity's built-in host tools (`search_web`, `browser_*`, `invoke_subagent`, or Marketplace OAuth MCP plugins hosted exclusively by Antigravity); those remain invoked directly by the Antigravity agent outside `nanoneko`.
- Plugin rules (`rules/AGENTS.md`) explicitly instruct the agent to keep native-toolchain builds in **Native Execution** while using `nanoneko` for isolated scripting, WASI pipelines, snapshots, and federated PTC orchestration.
