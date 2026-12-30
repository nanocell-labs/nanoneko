---
name: nanoneko-ptc
description: >-
  Write and run Programmatic Tool Calling (PTC) scripts in nanoneko using
  QuickJS TypeScript/JavaScript or Monty Python 3 with built-in ptc.preset.*
  primitives, rich bundled libraries, and progressive Rust BM25 ptc.* discovery.
  Use for multi-file batch inspection/refactoring (>=3 files), structured
  JSON/YAML/TOML/CSV/log filtering, WASI ToolPack WIT calls (Office/PDF/diagrams/Typst),
  or Federated MCP Server orchestration without chat context bloat.
---

# Nanoneko PTC Workflow

Use `mcp_nanoneko_sandbox_ptc` to run in-process TypeScript (`language: "ts"`, default), JavaScript (`language: "js"`), or Python 3 (`language: "py"`) inside the **Core Sandbox**. `ptc` is designed for **both** standalone local repository work and external/WASI tool composition.

## 1. When to Choose `ptc` vs `exec` vs Built-In Tools

- **Use `ptc`** when a task touches `>=3` files, parses/transforms structured data (JSON, YAML, TOML, CSV, NDJSON, logs), chains conditional logic/loops over search results, processes documents/diagrams/images/Typst with installed **ToolPacks**, or invokes/filters **Federated MCP Server** tools.
- **Use `exec`** for concise single-shot or piped POSIX/WASI commands (`rg`, `jq`, `awk`, `sed`, `find`, `tar`, `sqlite3`, read-only `git`) or when Linux **OS Sandbox** escalation is needed.
- **Use `read_file` / `edit_file`** for 1–2 targeted file reads or edits.
- **Use `run_command` (Native Execution)** for host-native builds (`cargo`, `dotnet`/`msbuild`, `xcodebuild`, `docker`, host SDKs).

## 2. Runtime Contract & Built-In Local Primitives (`ptc.preset.*`)

- **Async & return shape**: Every `ptc.<ns>.<fn>(args)` call MUST be `await`ed in **both** TS/JS and Python 3 and returns `{ ok, data, error }`.
- **Script return values**: QuickJS TS/JS supports top-level `await` & `return`; Monty Python 3 supports top-level `await` and returns its **final expression** (never use top-level `return` in Python).
- **Paths**: Use workspace-relative paths or `/home/agent/workspace` in JS `fs` and Python `Path` (`~` is expanded by Bash, not JS/Python file APIs).

All `ptc.preset.*` tools enforce the **Session**'s live `PolicyVfs` (workspace secrets and hard-deny isolation) and active **Network Policy Mode**:

- `await ptc.preset.glob({ pattern: "src/**/*.ts", ignore: ["dist/**"] })` — fast VFS globbing.
- `await ptc.preset.grep({ pattern: "TODO|FIXME", glob: "*.ts", maxMatches: 100 })` — structured `rg --json` matches (`{ path, line, text, submatches }`).
- `await ptc.preset.exec({ script: "git status --short" })` — run Core Sandbox Bash 5 / WASI 0.3 commands directly from QuickJS TS/JS or Monty Python 3.
- `await ptc.preset.diff({})` — read-only inspection of staged Copy-on-Write **Overlay** changes.
- `await ptc.preset.requestMount({ hostDir, mode: "ro", reason })` — request an interactive session-scoped **Host Mount**.
- `await ptc.preset.sessionInfo()` / `await ptc.preset.listMounts()` — inspect active session modes and mounts.
- `ptc.preset.commit` / `ptc.preset.discard` — **disabled by default**; registered only when the user explicitly enables `[ptc] allow_overlay_commit = true` in configuration.

## 3. Built-In Libraries (Zero `npm install` / `pip install`)

| Runtime | Globals & Built-In Modules |
| --- | --- |
| **QuickJS TS/JS** (`ts` / `js`) | Top-level `await` & `return`; globals `fs.{readFile,readBytes,writeFile,exists,stat,readdir,mkdir,rm}`, `fetch`, `ptc.*`; Node-compatible `node:fs`, `node:fs/promises`, `node:path`, `node:url`, `node:buffer`, `node:process`, `node:events`, `node:util`, `node:assert`; bundled `zod`, `yaml` (`js-yaml`), `toml` (`smol-toml`), `papaparse`, `csv` (`csv-parse/sync`, `csv-stringify/sync`), `dayjs`, `axios`, `dotenv`, `uuid`, `nanoid`. |
| **Monty Python 3** (`py`) | Top-level `await` & final-expression return; global `ptc` (or `import ptc`); core `pathlib`, `os`, `sys`, `json`, `re`, `math`, `datetime`, `collections`, `itertools`, `functools`, `csv`, `hashlib`, `base64`; bundled `subprocess`, `requests`, `urllib`, `urllib3`, `http`, `yaml`, `toml`, `difflib`, `dateutil`, `argparse`, `configparser`, `dotenv`, `shlex`, `tempfile`, `textwrap`, `uuid`, `zoneinfo`. |

## 4. Discover Unfamiliar `ptc.*` Namespaces First

1. Call the lazy `ptc_discover` tool:
   - `action: "search", query: "<keywords>"` — native Rust BM25 search across local presets, enabled WASI **ToolPack** WIT interfaces, and **Federated MCP Servers**.
   - `action: "all"` or `action: "list", namespace: "<ns>"` — inspect compact signatures.
2. Full generated stubs are mounted read-only at `/home/agent/nanocell/tools/` (`index.d.ts`, `__init__.pyi`, `<namespace>.d.ts`, `<namespace>.pyi`).

## 5. High-Signal PTC Idioms

```ts
// QuickJS TypeScript: multi-file structured scan in one round-trip (returns concise summary only)
import YAML from 'yaml';

const { data: files } = await ptc.preset.glob({ pattern: '**/*.{yml,yaml}' });
const report = [];
for (const rel of files.matches) {
  const doc = YAML.parse(fs.readFile(rel));
  if (doc?.jobs) report.push({ file: rel, jobs: Object.keys(doc.jobs) });
}
return report;
```

```python
# Monty Python 3: top-level await + final expression as return value (no top-level `return`)
from pathlib import Path

diff = await ptc.preset.diff()
pkg_len = len(Path("package.json").read_text(encoding="utf-8"))
{"pkg_len": pkg_len, "staged_changes": diff["data"]["totalChanges"]}
```

## 6. Guardrails & Atomic Safety

- Pass `atomic: true` when mutating multiple files so any thrown exception automatically rolls back the **Session** VFS (including writes performed via `ptc.preset.exec`).
- Filter and aggregate raw outputs inside the script; return only the structured summary or diff counts.
- If a script encounters a blocked domain under `ask` network mode, re-run with `requestNetworkDomains: ["example.com"]` to trigger interactive MCP Elicitation approval.
