---
name: nanoneko-ptc
description: >-
  Write and run Programmatic Tool Calling (PTC) scripts in nanoneko using
  QuickJS TypeScript/JavaScript or Monty Python 3 with progressive ptc.* tool
  discovery. Use when orchestrating loops, filtering large outputs, composing
  federated MCP tools, or batch-processing workspace files without context bloat.
---

# Nanoneko PTC Workflow

Use `mcp_nanoneko_sandbox_ptc` to execute in-process TypeScript (`language: "ts"`), JavaScript (`language: "js"`), or Python 3 (`language: "py"`) programs inside the **Core Sandbox**.

## 1. Discover Available `ptc.*` Tools First

Before calling unfamiliar external tools, inspect the catalog without bloating context:

1. Call the lazy `ptc_discover` tool (`action: "all"`, `action: "search"`, or `action: "list"`) — or query `ptc.all()`, `ptc.search("keyword")`, and `ptc.list("namespace")` directly inside a short PTC probe.
2. Full generated type declarations are mounted read-only at `~/nanocell/tools/` (`index.d.ts`, `__init__.pyi`, `<namespace>.d.ts`, `<namespace>.pyi`).

## 2. Write Focused PTC Programs

- Filter, aggregate, and deduplicate large datasets inside the script and return only the concise summary (`return` value or `console.log`/`print`).
- In TypeScript/JS (`language: "ts"` or `"js"`):
  - `import ptc from 'ptc'` (or use global `ptc`) to call `await ptc.<namespace>.<tool>(args)`.
  - Use `fs.readFile`, `fs.readBytes`, `fs.writeFile`, `fs.exists`, `fs.stat`, `fs.readdir`, `fs.mkdir`, `fs.rm` (or `import nodeFs from 'node:fs'`) against `~/workspace` (relative paths default to `~/workspace`).
  - Use built-in `fetch` / `axios` when outbound network is allowed by the session's **Network Policy Mode**.
- In Python 3 (`language: "py"`):
  - `import ptc` and call `await ptc.<namespace>.<tool>(...)`.
  - Use `pathlib.Path` / `open()` against `~/workspace`.

## 3. Guardrails & Escalation

- Pass `atomic: true` when mutating multiple files so exceptions automatically roll back the **Session** filesystem.
- If a script encounters a blocked domain under `ask` network mode, re-run with `requestNetworkDomains: ["example.com"]` to trigger interactive MCP Elicitation approval.
- Keep host-native builds (`cargo`, `dotnet`, `xcodebuild`, `docker`) in Antigravity's native `run_command` (**Native Execution**).
