import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import type { HostMountMode } from '@nanocell/core';
import type { WorkspaceSyncMode } from '@nanocell/harness-runtime';
import { loadNanonekoConfig } from '../config/loader.js';
import type { NetworkPolicyMode, OsSandboxBackendChoice } from '../config/schema.js';
import { readGlobalConfigDocument } from '../config/writer.js';
import type { McpFederationHub } from '../federation/ptc-hub.js';
import {
  listGlobalConfig,
  patchGlobalConfigValues,
  resetGlobalConfig,
  setGlobalConfigValue,
  unsetGlobalConfigValue,
} from '../management/config-service.js';
import {
  addMcpServer,
  adoptMcpServer,
  getMcpManagementSnapshot,
  releaseMcpServer,
  removeMcpServer,
  restoreAllMcpServers,
  setMcpServerEnabled,
  testMcpServerConnectivity,
} from '../management/mcp-service.js';
import {
  checkToolboxUpdates,
  configureToolbox,
  installToolbox,
  listToolboxes,
  setToolboxEnabled,
  uninstallToolbox,
  updateToolboxes,
  type ToolboxPackageRunner,
} from '../management/toolbox-service.js';
import { MONITOR_UI_RESOURCE_URI } from '../monitor/ui-html.js';
import type { SessionManager } from '../session/session-manager.js';
import type { SandboxTelemetryCollector } from '../telemetry/collector.js';
import { readAggregatedTelemetry, resolveFocusedSession } from '../telemetry/reader.js';
import type { AggregatedTelemetry } from '../telemetry/types.js';

export interface ToolDispatchContext {
  readonly sessions: SessionManager;
  readonly hub: McpFederationHub;
  readonly telemetry?: SandboxTelemetryCollector;
  readonly telemetryInstancesDir?: string;
  readonly clientSupportsUi?: boolean;
  readonly configPath?: string;
  readonly toolboxesDir?: string;
  readonly globalAgyMcpConfigPath?: string;
  readonly toolboxRunner?: ToolboxPackageRunner;
  readonly env?: NodeJS.ProcessEnv;
  readonly homeDir?: string;
}

export interface ToolCallOutput {
  content: Array<{ type: 'text'; text: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

const SESSION_TARGET_PROPS = {
  sessionId: {
    type: 'string',
    description:
      'Optional nanoneko session ID (usually rootConversationId from SessionStart). Omit to use the latest bound session.',
  },
  workspace: {
    type: 'string',
    description:
      'Optional absolute host workspace directory override when SessionStart hook metadata is unavailable.',
  },
} as const;

export const NANONEKO_TOOL_DEFINITIONS: readonly Tool[] = [
  {
    name: 'ptc',
    description:
      'Execute TypeScript, JavaScript (QuickJS-NG + Oxc), or Python 3 (Monty) inside the nanoneko Core Sandbox. Use for >=3-file batch reads/edits, structured data parsing/filtering (JSON, YAML, TOML, CSV, logs), installed WASI ToolPack WIT workflows (Office/PDF/diagrams/Typst), or Federated MCP Server composition without chat context bloat. All ptc.* calls are async (await ptc.<ns>.<fn>(...) -> { ok, data, error }) in both TS/JS and Python; built-in ptc.preset.{exec,grep,glob,diff,requestMount,sessionInfo,listMounts} (commit/discard opt-in). QuickJS TS/JS: top-level await & return, globals fs.{readFile,readBytes,writeFile,exists,stat,readdir,mkdir,rm}, fetch, ptc.*, node:{fs,path,url,buffer}, zod, yaml, toml, papaparse, csv, dayjs, axios, dotenv, uuid, nanoid. Monty Python 3: top-level await & final-expression return (no top-level return), global ptc, pathlib, os, json, re, csv, subprocess, requests, urllib, yaml, toml, difflib, dateutil. Use relative paths or /home/agent/workspace (not ~) in JS/Python file APIs; keep host-native builds on run_command.',
    inputSchema: {
      type: 'object',
      properties: {
        code: {
          type: 'string',
          description: 'Program source code to execute (TypeScript, JavaScript, or Python 3).',
        },
        language: {
          type: 'string',
          enum: ['ts', 'js', 'py'],
          description: 'Scripting runtime language: "ts" (default), "js", or "py".',
        },
        cwd: {
          type: 'string',
          description: 'Optional working directory (guest or host path; defaults to ~/workspace).',
        },
        timeoutMs: {
          type: 'number',
          description: 'Optional execution timeout in milliseconds (default 60000, max 600000).',
        },
        atomic: {
          type: 'boolean',
          description:
            'Snapshot VFS before execution and roll back automatically on error/timeout.',
        },
        env: {
          type: 'object',
          additionalProperties: { type: 'string' },
          description: 'Optional extra environment variables for this run.',
        },
        requestNetworkDomains: {
          type: 'array',
          items: { type: 'string' },
          description:
            'Optional outbound domains to pre-authorize via MCP Elicitation when Network Policy Mode is "ask".',
        },
        ...SESSION_TARGET_PROPS,
      },
      required: ['code'],
    },
    _meta: {
      'antigravity/alwaysLoad': true,
    },
  },
  {
    name: 'exec',
    description:
      'Execute a Bash 5 / WASI 0.3 shell pipeline inside the nanoneko Core Sandbox (with optional lazy escalation to OS Sandbox). Ideal for fast single-shot or piped POSIX commands (rg, jq, awk, sed, find, tar, sqlite3, read-only git), atomic CoW scripts, or Linux OS Sandbox fallback. When logic requires multi-file loops, branching, structured parsing/aggregation, or calling ptc.* tools, prefer `ptc` instead. Do NOT use for host-native compiler builds (cargo, dotnet/msbuild, xcodebuild, docker); use Antigravity run_command for Native Execution.',
    inputSchema: {
      type: 'object',
      properties: {
        script: {
          type: 'string',
          description: 'Bash 5 script or pipeline to execute.',
        },
        runtime: {
          type: 'string',
          enum: ['auto', 'bash', 'os'],
          description:
            'Execution runtime: "auto" (default, Core Sandbox with optional OS Sandbox escalation), "bash" (Core Sandbox only), or "os" (force OS Sandbox).',
        },
        cwd: {
          type: 'string',
          description: 'Optional working directory (defaults to ~/workspace).',
        },
        stdin: {
          type: 'string',
          description: 'Optional UTF-8 stdin payload.',
        },
        env: {
          type: 'object',
          additionalProperties: { type: 'string' },
          description: 'Optional extra environment variables.',
        },
        timeoutMs: {
          type: 'number',
          description: 'Optional timeout in milliseconds (default 60000, max 600000).',
        },
        atomic: {
          type: 'boolean',
          description: 'Snapshot VFS before execution and roll back on error/timeout.',
        },
        rollbackOnNonZeroExit: {
          type: 'boolean',
          description: 'When atomic is true, also roll back VFS if exitCode is non-zero.',
        },
        requestNetworkDomains: {
          type: 'array',
          items: { type: 'string' },
          description:
            'Optional outbound domains to pre-authorize via MCP Elicitation when Network Policy Mode is "ask".',
        },
        ...SESSION_TARGET_PROPS,
      },
      required: ['script'],
    },
    _meta: {
      'antigravity/alwaysLoad': true,
    },
  },
  {
    name: 'ptc_discover',
    description:
      'Discover registered ptc.* namespaces (built-in ptc.preset.* primitives, enabled WASI ToolPack WIT interfaces, and Federated MCP Servers), run native Rust BM25 keyword search, and inspect TypeScript/Python declarations without executing sandbox code.',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['all', 'list', 'search', 'stubs'],
          description: 'Discovery action: "all", "list", "search", or "stubs".',
        },
        namespace: {
          type: 'string',
          description:
            'Target PTC namespace (required for "list", optional filter for "search" / "stubs").',
        },
        query: {
          type: 'string',
          description: 'BM25 search query (required for action "search").',
        },
        language: {
          type: 'string',
          enum: ['ts', 'py'],
          description: 'Declaration syntax language ("ts" default or "py").',
        },
        full: {
          type: 'boolean',
          description:
            'When action is "all", expand every namespace without progressive truncation.',
        },
        limit: {
          type: 'number',
          description: 'Maximum search hits (default 8, max 8).',
        },
        ...SESSION_TARGET_PROPS,
      },
      required: ['action'],
    },
  },
  {
    name: 'snapshot',
    description:
      'Manage Composite Snapshots and Copy-on-Write Overlays for the active nanoneko Session (create, list, diff, rollback, commit, discard).',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['create', 'list', 'diff', 'rollback', 'commit', 'discard'],
          description: 'Snapshot or overlay lifecycle action.',
        },
        label: {
          type: 'string',
          description: 'Optional human-readable label when creating a snapshot.',
        },
        snapshotId: {
          type: 'string',
          description: 'Snapshot ID (required for "rollback").',
        },
        guestPath: {
          type: 'string',
          description: 'Optional guest mount path scope for "diff", "commit", or "discard".',
        },
        ...SESSION_TARGET_PROPS,
      },
      required: ['action'],
    },
  },
  {
    name: 'mount',
    description:
      'List active Host Mounts and Alias Mounts, request a new session-scoped Host Mount via MCP Elicitation (enforcing the Single-Overlay Invariant), or unmount an extra Host Mount.',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['list', 'request', 'unmount'],
          description: 'Mount action: "list", "request", or "unmount".',
        },
        hostDir: {
          type: 'string',
          description: 'Absolute host directory path (or guest path for "unmount").',
        },
        mode: {
          type: 'string',
          enum: ['ro', 'cow'],
          description: 'Requested mount mode for "request": "ro" (default) or "cow".',
        },
        reason: {
          type: 'string',
          description: 'Human-readable justification shown in the MCP Elicitation approval prompt.',
        },
        ...SESSION_TARGET_PROPS,
      },
      required: ['action'],
    },
  },
  {
    name: 'session',
    description:
      'Inspect or reset the active nanoneko Session, switch Workspace Sync Mode, Network Policy Mode, or OS Sandbox backend, or inspect MCP Handoff status.',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'info',
            'reset',
            'set_sync_mode',
            'set_network_mode',
            'set_os_backend',
            'handoff_status',
          ],
          description: 'Session inspection or configuration action.',
        },
        syncMode: {
          type: 'string',
          enum: ['auto-commit', 'staged-cow'],
          description: 'Target Workspace Sync Mode (for "set_sync_mode").',
        },
        networkMode: {
          type: 'string',
          enum: ['allow', 'ask', 'bypass', 'deny'],
          description: 'Target Network Policy Mode (for "set_network_mode").',
        },
        osBackend: {
          type: 'string',
          enum: ['auto', 'native', 'wasm-os', 'off'],
          description: 'Target OS Sandbox backend (for "set_os_backend").',
        },
        ...SESSION_TARGET_PROPS,
      },
      required: ['action'],
    },
  },
  {
    name: 'monitor',
    description:
      'Inspect live Nanoneko Sandbox Monitor telemetry (Session runtime state, Core/OS Sandbox status, process/VFS/Overlay occupancy, and live/recent calls). Opens the Sandbox Console (Monitor, MCP Servers, ToolPacks, Settings) in Antigravity App and returns a plain-text status summary in Antigravity CLI.',
    inputSchema: {
      type: 'object',
      properties: {
        ...SESSION_TARGET_PROPS,
      },
    },
    _meta: {
      ui: {
        resourceUri: MONITOR_UI_RESOURCE_URI,
      },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: 'Sandbox Console', tabKey: 'resourceUri' },
          { type: 'global', title: 'Sandbox Console' },
        ],
      },
    },
  },
];

/**
 * Internal read-only polling tool advertised only when the MCP client declares
 * `io.modelcontextprotocol/ui` support during `initialize`, keeping non-UI CLI
 * clients and models free of extra polling tool declarations.
 */
export const MONITOR_POLL_TOOL_DEFINITION: Tool = {
  name: 'monitor_poll',
  description: 'Read-only live telemetry polling endpoint used by the Sandbox Console Monitor tab.',
  inputSchema: {
    type: 'object',
    properties: {
      sessionId: {
        type: 'string',
        description: 'Optional Session ID focus hint.',
      },
    },
  },
  _meta: {
    ui: {
      resourceUri: MONITOR_UI_RESOURCE_URI,
      visibility: ['app'],
    },
  },
};

export const CONSOLE_CONFIG_TOOL_DEFINITION: Tool = {
  name: 'console_config',
  description:
    'App-only Sandbox Console settings endpoint for reading and atomically updating global config.toml preferences.',
  inputSchema: {
    type: 'object',
    properties: {
      action: {
        type: 'string',
        enum: ['list', 'set', 'patch', 'unset', 'reset'],
      },
      key: { type: 'string' },
      value: {},
      patch: { type: 'object' },
      includeExtensionsAndMcp: { type: 'boolean' },
    },
    required: ['action'],
  },
  _meta: {
    ui: {
      resourceUri: MONITOR_UI_RESOURCE_URI,
      visibility: ['app'],
    },
  },
};

export const CONSOLE_MCP_TOOL_DEFINITION: Tool = {
  name: 'console_mcp',
  description:
    'App-only Sandbox Console MCP management endpoint for configured Federated MCP Servers, MCP Handoff, live connectivity tests, and hub hot-reconciliation.',
  inputSchema: {
    type: 'object',
    properties: {
      action: {
        type: 'string',
        enum: [
          'status',
          'add',
          'remove',
          'enable',
          'disable',
          'adopt',
          'release',
          'restore',
          'test',
        ],
      },
      name: { type: 'string' },
      type: { type: 'string', enum: ['stdio', 'http'] },
      command: { type: 'string' },
      args: { type: 'array', items: { type: 'string' } },
      env: { type: 'object', additionalProperties: { type: 'string' } },
      cwd: { type: 'string' },
      url: { type: 'string' },
      headers: { type: 'object', additionalProperties: { type: 'string' } },
      description: { type: 'string' },
      enabledTools: { type: 'array', items: { type: 'string' } },
      disabledTools: { type: 'array', items: { type: 'string' } },
      timeoutSeconds: { type: 'number' },
      disabled: { type: 'boolean' },
      workspaceDir: { type: 'string' },
      disableInAgy: { type: 'boolean' },
      sourceConfigPath: { type: 'string' },
      timeoutMs: { type: 'number' },
    },
    required: ['action'],
  },
  _meta: {
    ui: {
      resourceUri: MONITOR_UI_RESOURCE_URI,
      visibility: ['app'],
    },
  },
};

export const CONSOLE_TOOLBOX_TOOL_DEFINITION: Tool = {
  name: 'console_toolbox',
  description:
    'App-only Sandbox Console ToolPack management endpoint for installing, checking updates, atomically upgrading, configuring, and toggling WASI 0.3 ToolPacks.',
  inputSchema: {
    type: 'object',
    properties: {
      action: {
        type: 'string',
        enum: [
          'list',
          'install',
          'check_updates',
          'update',
          'uninstall',
          'enable',
          'disable',
          'config',
        ],
      },
      id: { type: 'string' },
      specifier: { type: 'string' },
      all: { type: 'boolean' },
      preset: {},
      commands: {},
      include: {},
      exclude: {},
      enabled: { type: 'boolean' },
    },
    required: ['action'],
  },
  _meta: {
    ui: {
      resourceUri: MONITOR_UI_RESOURCE_URI,
      visibility: ['app'],
    },
  },
};

export const APP_ONLY_TOOL_DEFINITIONS: readonly Tool[] = [
  MONITOR_POLL_TOOL_DEFINITION,
  CONSOLE_CONFIG_TOOL_DEFINITION,
  CONSOLE_MCP_TOOL_DEFINITION,
  CONSOLE_TOOLBOX_TOOL_DEFINITION,
];

export const APP_ONLY_TOOL_NAMES: ReadonlySet<string> = new Set(
  APP_ONLY_TOOL_DEFINITIONS.map((t) => t.name),
);

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function optString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

function optNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function optBool(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined;
}

function optStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
}

function optStringMap(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (typeof v === 'string') out[k] = v;
  }
  return out;
}

function okResult(text: string, structuredContent: Record<string, unknown>): ToolCallOutput {
  return {
    content: [{ type: 'text', text }],
    structuredContent,
  };
}

function errResult(message: string, structuredContent?: Record<string, unknown>): ToolCallOutput {
  return {
    isError: true,
    content: [{ type: 'text', text: message }],
    ...(structuredContent ? { structuredContent } : {}),
  };
}

function formatExecText(params: {
  runtime: string;
  escalatedFrom?: string;
  exitCode: number;
  durationMs: number;
  stdout: string;
  stderr: string;
  value?: unknown;
  error?: string;
  rolledBack?: boolean;
  blockedDomains?: readonly string[];
}): string {
  const lines: string[] = [];
  const runtimeLabel = params.escalatedFrom
    ? `${params.runtime} (escalated from ${params.escalatedFrom})`
    : params.runtime;
  const durationLabel = `${params.durationMs.toFixed(1)}ms`;
  lines.push(`[nanoneko:${runtimeLabel}] exit=${params.exitCode} (${durationLabel})`);
  if (params.stdout.trimEnd().length > 0) {
    lines.push(params.stdout.trimEnd());
  }
  if (params.value !== undefined) {
    const rendered =
      typeof params.value === 'string' ? params.value : JSON.stringify(params.value, null, 2);
    lines.push(`Return value:\n${rendered}`);
  }
  if (params.stderr.trimEnd().length > 0) {
    lines.push(`stderr:\n${params.stderr.trimEnd()}`);
  }
  if (params.error) {
    lines.push(`error: ${params.error}`);
  }
  if (
    params.rolledBack &&
    !params.error?.includes('rolled back') &&
    !params.stderr.includes('rolled back')
  ) {
    lines.push('VFS rollback: atomic rollback applied.');
  }
  if (params.blockedDomains && params.blockedDomains.length > 0) {
    lines.push(
      `Blocked domains: ${params.blockedDomains.join(', ')} (re-run with requestNetworkDomains or adjust Network Policy Mode)`,
    );
  }
  return lines.join('\n');
}

interface ToolHandlerInput {
  readonly ctx: ToolDispatchContext;
  readonly args: Record<string, unknown>;
  readonly sessionReq: { readonly sessionId?: string; readonly workspace?: string };
  readonly signal?: AbortSignal;
}

type ToolHandler = (input: ToolHandlerInput) => Promise<ToolCallOutput>;

async function handlePtcTool({
  ctx,
  args,
  sessionReq,
  signal,
}: ToolHandlerInput): Promise<ToolCallOutput> {
  const code = typeof args.code === 'string' ? args.code : '';
  if (!code.trim()) {
    return errResult('Missing required non-empty parameter "code".');
  }
  const languageRaw = optString(args.language) ?? 'ts';
  if (languageRaw !== 'ts' && languageRaw !== 'js' && languageRaw !== 'py') {
    return errResult(`Invalid language '${languageRaw}' (expected 'ts' | 'js' | 'py').`);
  }

  const session = await ctx.sessions.getOrCreate(sessionReq);
  const callId = ctx.telemetry?.beginCall({
    sessionId: session.sessionId,
    tool: 'ptc',
    runtime: languageRaw,
    rawPreview: code,
    atomic: optBool(args.atomic),
  });
  const startedMs = Date.now();

  try {
    const result = await session.execPtc({
      code,
      language: languageRaw,
      cwd: optString(args.cwd),
      env: optStringMap(args.env),
      timeoutMs: optNumber(args.timeoutMs),
      atomic: optBool(args.atomic),
      requestNetworkDomains: optStringArray(args.requestNetworkDomains),
      signal,
    });

    if (callId) {
      ctx.telemetry?.endCall({
        callId,
        runtime: result.runtime,
        exitCode: result.exitCode,
        ok: result.exitCode === 0,
        durationMs: result.durationMs,
        rolledBack: result.rolledBack,
        stdoutTruncated: result.stdoutTruncated,
        stderrTruncated: result.stderrTruncated,
        syncDiff: result.syncCommit,
        blockedDomains: result.blockedDomains,
      });
    }

    const text = formatExecText(result);
    const structured: Record<string, unknown> = {
      sessionId: session.sessionId,
      ...result,
    };
    return result.exitCode === 0 ? okResult(text, structured) : errResult(text, structured);
  } catch (err) {
    if (callId) {
      ctx.telemetry?.endCall({
        callId,
        runtime: languageRaw,
        exitCode: 1,
        ok: false,
        durationMs: Date.now() - startedMs,
      });
    }
    throw err;
  }
}

async function handleExecTool({
  ctx,
  args,
  sessionReq,
  signal,
}: ToolHandlerInput): Promise<ToolCallOutput> {
  const script = typeof args.script === 'string' ? args.script : '';
  if (!script.trim()) {
    return errResult('Missing required non-empty parameter "script".');
  }
  const runtimeRaw = optString(args.runtime) ?? 'auto';
  if (runtimeRaw !== 'auto' && runtimeRaw !== 'bash' && runtimeRaw !== 'os') {
    return errResult(`Invalid runtime '${runtimeRaw}' (expected 'auto' | 'bash' | 'os').`);
  }

  const session = await ctx.sessions.getOrCreate(sessionReq);
  const callId = ctx.telemetry?.beginCall({
    sessionId: session.sessionId,
    tool: 'exec',
    runtime: runtimeRaw === 'auto' ? 'bash' : runtimeRaw,
    rawPreview: script,
    atomic: optBool(args.atomic),
  });
  const startedMs = Date.now();

  try {
    const result = await session.execShell({
      script,
      runtime: runtimeRaw,
      cwd: optString(args.cwd),
      stdin: typeof args.stdin === 'string' ? args.stdin : undefined,
      env: optStringMap(args.env),
      timeoutMs: optNumber(args.timeoutMs),
      atomic: optBool(args.atomic),
      rollbackOnNonZeroExit: optBool(args.rollbackOnNonZeroExit),
      requestNetworkDomains: optStringArray(args.requestNetworkDomains),
      signal,
      onEscalate: (from, to) => {
        if (callId) {
          ctx.telemetry?.markCallEscalated(callId, to, from);
        }
      },
    });

    if (callId) {
      ctx.telemetry?.endCall({
        callId,
        runtime: result.runtime,
        exitCode: result.exitCode,
        ok: result.exitCode === 0,
        durationMs: result.durationMs,
        escalatedFrom: result.escalatedFrom,
        rolledBack: result.rolledBack,
        stdoutTruncated: result.stdoutTruncated,
        stderrTruncated: result.stderrTruncated,
        syncDiff: result.syncCommit,
        blockedDomains: result.blockedDomains,
      });
    }

    const text = formatExecText(result);
    const structured: Record<string, unknown> = {
      sessionId: session.sessionId,
      ...result,
    };
    return result.exitCode === 0 ? okResult(text, structured) : errResult(text, structured);
  } catch (err) {
    if (callId) {
      ctx.telemetry?.endCall({
        callId,
        runtime: runtimeRaw,
        exitCode: 1,
        ok: false,
        durationMs: Date.now() - startedMs,
      });
    }
    throw err;
  }
}

async function handlePtcDiscoverTool({
  ctx,
  args,
  sessionReq,
}: ToolHandlerInput): Promise<ToolCallOutput> {
  const action = optString(args.action);
  const language = (optString(args.language) === 'py' ? 'py' : 'ts') as 'ts' | 'py';
  const session = await ctx.sessions.getOrCreate(sessionReq);

  if (action === 'all') {
    const full = optBool(args.full) === true;
    const rendered = session.cell.ptc.all({
      language,
      displayToolsDir: session.cell.ptcToolsDir,
      full,
    });
    return okResult(rendered, {
      sessionId: session.sessionId,
      action,
      language,
      namespaces: session.cell.ptc.listNamespaces(),
      catalog: rendered,
    });
  }
  if (action === 'list') {
    const ns = optString(args.namespace);
    if (!ns) return errResult('Action "list" requires "namespace".');
    const rendered = session.cell.ptc.listNamespace(ns, language);
    return okResult(rendered, {
      sessionId: session.sessionId,
      action,
      namespace: ns,
      language,
      declarations: rendered,
    });
  }
  if (action === 'search') {
    const query = optString(args.query);
    if (!query) return errResult('Action "search" requires "query".');
    const limit = Math.min(Math.max(1, Math.floor(optNumber(args.limit) ?? 8)), 8);
    const ns = optString(args.namespace);
    const explicitLang = optString(args.language);
    const format: 'agent' | 'ts' | 'py' =
      explicitLang === 'py' ? 'py' : explicitLang === 'ts' ? 'ts' : 'agent';

    const matches = session.cell.ptc.search(query, {
      limit,
      ...(ns ? { namespace: ns } : {}),
    });

    const rendered =
      matches.length === 0
        ? `No PTC tools matched query "${query}".`
        : session.cell.ptc.renderSearch(query, {
            limit,
            ...(ns ? { namespace: ns } : {}),
            format,
          });

    return okResult(rendered, {
      sessionId: session.sessionId,
      action,
      query,
      matches: matches.map((m) => ({
        namespace: m.namespace,
        name: m.tool_name,
        ptcCall: m.ptc_call,
        description: m.description,
        score: m.score,
      })),
    });
  }
  if (action === 'stubs') {
    const ns = optString(args.namespace);
    const stubs = ns
      ? session.cell.ptc.listNamespace(ns, language)
      : session.cell.ptc.generateStubs(language);
    return okResult(stubs, {
      sessionId: session.sessionId,
      action,
      language,
      ...(ns ? { namespace: ns } : {}),
      stubs,
    });
  }
  return errResult(
    `Invalid ptc_discover action '${String(action)}' (expected 'all' | 'list' | 'search' | 'stubs').`,
  );
}

async function handleSnapshotTool({
  ctx,
  args,
  sessionReq,
}: ToolHandlerInput): Promise<ToolCallOutput> {
  const action = optString(args.action);
  const session = await ctx.sessions.getOrCreate(sessionReq);

  if (action === 'create') {
    const snap = session.createSnapshot(optString(args.label));
    ctx.telemetry?.notifySessionStateChanged(session.sessionId);
    return okResult(`Created snapshot ${snap.id}${snap.name ? ` (${snap.name})` : ''}.`, {
      sessionId: session.sessionId,
      snapshot: snap,
    });
  }
  if (action === 'list') {
    const snapshots = session.listSnapshots();
    const summary =
      snapshots.length === 0
        ? 'No active snapshots.'
        : snapshots
            .map(
              (s) =>
                `- ${s.id}${s.name ? ` (${s.name})` : ''} @ ${new Date(s.createdAt).toISOString()}`,
            )
            .join('\n');
    return okResult(summary, { sessionId: session.sessionId, snapshots });
  }
  if (action === 'diff') {
    const groups = session.diffOverlay(optString(args.guestPath));
    const totalChanges = groups.reduce((acc, g) => acc + g.diffs.length, 0);
    const lines =
      totalChanges === 0
        ? ['No staged Copy-on-Write changes.']
        : groups.flatMap((g) =>
            g.diffs.map((d) => `[${g.guestPath}] ${d.kind.toUpperCase()} ${d.path}`),
          );
    return okResult(lines.join('\n'), {
      sessionId: session.sessionId,
      totalChanges,
      groups,
    });
  }
  if (action === 'rollback') {
    const snapshotId = optString(args.snapshotId);
    if (!snapshotId) return errResult('Action "rollback" requires "snapshotId".');
    session.rollbackSnapshot(snapshotId);
    ctx.telemetry?.notifySessionStateChanged(session.sessionId);
    return okResult(`Rolled back session '${session.sessionId}' to snapshot ${snapshotId}.`, {
      sessionId: session.sessionId,
      rolledBackTo: snapshotId,
    });
  }
  if (action === 'commit') {
    const res = session.commitOverlay(optString(args.guestPath));
    ctx.telemetry?.notifySessionStateChanged(session.sessionId);
    return okResult(
      `Committed overlay changes to host: +${res.added} added, ~${res.modified} modified, -${res.deleted} deleted.`,
      { sessionId: session.sessionId, commit: res },
    );
  }
  if (action === 'discard') {
    session.discardOverlay(optString(args.guestPath));
    ctx.telemetry?.notifySessionStateChanged(session.sessionId);
    return okResult('Discarded staged overlay changes.', {
      sessionId: session.sessionId,
      discarded: true,
    });
  }
  return errResult(
    `Invalid snapshot action '${String(action)}' (expected 'create' | 'list' | 'diff' | 'rollback' | 'commit' | 'discard').`,
  );
}

async function handleMountTool({
  ctx,
  args,
  sessionReq,
  signal,
}: ToolHandlerInput): Promise<ToolCallOutput> {
  const action = optString(args.action);
  const session = await ctx.sessions.getOrCreate(sessionReq);

  if (action === 'list') {
    const info = session.info();
    const lines = info.mounts.map(
      (m) => `- ${m.guestPath} [${m.kind}, ${m.mode}]${m.hostDir ? ` <- ${m.hostDir}` : ''}`,
    );
    if (info.shadowAliases.length > 0) {
      lines.push('Shadow Alias Mounts (Single-Overlay):');
      for (const s of info.shadowAliases) {
        lines.push(`  - ${s.aliasGuestPath} -> ${s.targetGuestPath}`);
      }
    }
    return okResult(lines.join('\n'), {
      sessionId: session.sessionId,
      mounts: info.mounts,
      shadowAliases: info.shadowAliases,
    });
  }

  if (action === 'request') {
    const hostDir = optString(args.hostDir);
    if (!hostDir) return errResult('Action "request" requires "hostDir".');
    const modeRaw = optString(args.mode) ?? 'ro';
    if (modeRaw !== 'ro' && modeRaw !== 'cow') {
      return errResult(`Invalid mount mode '${modeRaw}' (expected 'ro' or 'cow').`);
    }
    const outcome = await session.requestHostMount({
      hostDir,
      mode: modeRaw as HostMountMode,
      reason: optString(args.reason),
      signal,
    });
    if (!outcome.granted) {
      return errResult(
        `Mount request denied for '${outcome.hostDir}': ${outcome.reason ?? 'denied'}`,
        { sessionId: session.sessionId, ...outcome },
      );
    }
    ctx.telemetry?.notifySessionStateChanged(session.sessionId);
    return okResult(
      `Mounted '${outcome.hostDir}' at '${outcome.guestPath}' (${outcome.mode}${
        outcome.reused ? ', reused' : ''
      }${outcome.upgraded ? ', upgraded ro->cow' : ''}).`,
      { sessionId: session.sessionId, ...outcome },
    );
  }

  if (action === 'unmount') {
    const hostDir = optString(args.hostDir);
    if (!hostDir) return errResult('Action "unmount" requires "hostDir" (or guestPath).');
    const removed = session.unmountHostDir(hostDir);
    if (!removed) {
      return errResult(
        `Could not unmount '${hostDir}' (not found, or protected Workspace / /tmp mount).`,
        { sessionId: session.sessionId, unmounted: false },
      );
    }
    ctx.telemetry?.notifySessionStateChanged(session.sessionId);
    return okResult(`Unmounted extra host mount '${hostDir}'.`, {
      sessionId: session.sessionId,
      unmounted: true,
      target: hostDir,
    });
  }

  return errResult(
    `Invalid mount action '${String(action)}' (expected 'list' | 'request' | 'unmount').`,
  );
}

async function handleSessionTool({
  ctx,
  args,
  sessionReq,
}: ToolHandlerInput): Promise<ToolCallOutput> {
  const action = optString(args.action);

  if (action === 'handoff_status') {
    const entries = ctx.hub.ledger.listEntries();
    const servers = ctx.hub.pool.listServers();
    const lines = [
      `Handoff Ledger: ${ctx.hub.ledger.ledgerPath}`,
      `Adopted entries (${entries.length}):`,
      ...(entries.length === 0
        ? ['  (none)']
        : entries.map(
            (e) =>
              `  - ${e.serverName} (${e.scope}, disabledInAgy=${e.disabledInAgy}) <- ${e.sourceConfigPath}`,
          )),
      `Federated MCP connections (${servers.length}):`,
      ...(servers.length === 0
        ? ['  (none)']
        : servers.map(
            (s) =>
              `  - ${s.serverName}: ${s.status} (${s.tools.length} tool(s))${
                s.error ? ` — ${s.error}` : ''
              }`,
          )),
    ];
    return okResult(lines.join('\n'), {
      ledgerPath: ctx.hub.ledger.ledgerPath,
      entries,
      connectedServers: servers.map((s) => ({
        serverName: s.serverName,
        status: s.status,
        toolCount: s.tools.length,
        error: s.error,
      })),
    });
  }

  if (action === 'reset') {
    const rebuilt = await ctx.sessions.resetSession(sessionReq);
    const info = rebuilt.info();
    return okResult(`Reset nanoneko session '${info.sessionId}'.`, {
      session: info,
    });
  }

  if (action === 'set_os_backend') {
    const osBackend = optString(args.osBackend);
    if (
      osBackend !== 'auto' &&
      osBackend !== 'native' &&
      osBackend !== 'wasm-os' &&
      osBackend !== 'off'
    ) {
      return errResult(
        `Invalid osBackend '${String(osBackend)}' (expected 'auto' | 'native' | 'wasm-os' | 'off').`,
      );
    }
    const rebuilt = await ctx.sessions.resetSession({
      ...sessionReq,
      osBackend: osBackend as OsSandboxBackendChoice,
    });
    const info = rebuilt.info();
    return okResult(
      `Updated OS Sandbox backend for session '${info.sessionId}' to '${osBackend}' (available=${info.osSandbox.available}).`,
      { session: info },
    );
  }

  const session = await ctx.sessions.getOrCreate(sessionReq);

  if (action === 'info') {
    const info = session.info();
    const lines = [
      `Session: ${info.sessionId}`,
      `Workspace: ${info.primaryWorkspaceHostDir} -> ${info.workspaceGuestPath}`,
      `Sync Mode: ${info.workspaceSync}`,
      `Network Mode: ${info.networkMode}${
        info.grantedNetworkDomains.length > 0
          ? ` (session grants: ${info.grantedNetworkDomains.join(', ')})`
          : ''
      }`,
      `OS Sandbox: enabled=${info.osSandbox.enabled}, backend=${info.osSandbox.backend}, available=${info.osSandbox.available}, booted=${info.osSandbox.booted}`,
      `PTC Namespaces: ${info.ptcNamespaces.join(', ') || '(none)'}`,
      `Mounts: ${info.mounts.length} (${info.shadowAliases.length} shadow alias(es))`,
    ];
    if (info.warnings.length > 0) {
      lines.push(`Warnings:\n${info.warnings.map((w) => `  - ${w}`).join('\n')}`);
    }
    return okResult(lines.join('\n'), { session: info });
  }

  if (action === 'set_sync_mode') {
    const syncMode = optString(args.syncMode);
    if (syncMode !== 'auto-commit' && syncMode !== 'staged-cow') {
      return errResult(
        `Invalid syncMode '${String(syncMode)}' (expected 'auto-commit' | 'staged-cow').`,
      );
    }
    session.setWorkspaceSyncMode(syncMode as WorkspaceSyncMode);
    return okResult(
      `Workspace Sync Mode for session '${session.sessionId}' set to '${syncMode}'.`,
      { sessionId: session.sessionId, workspaceSync: syncMode },
    );
  }

  if (action === 'set_network_mode') {
    const networkMode = optString(args.networkMode);
    if (
      networkMode !== 'allow' &&
      networkMode !== 'ask' &&
      networkMode !== 'bypass' &&
      networkMode !== 'deny'
    ) {
      return errResult(
        `Invalid networkMode '${String(networkMode)}' (expected 'allow' | 'ask' | 'bypass' | 'deny').`,
      );
    }
    session.network.setMode(networkMode as NetworkPolicyMode);
    await session.syncOsNetworkPolicy();
    ctx.telemetry?.notifySessionStateChanged(session.sessionId);
    return okResult(
      `Network Policy Mode for session '${session.sessionId}' set to '${networkMode}'.`,
      { sessionId: session.sessionId, networkMode },
    );
  }

  return errResult(
    `Invalid session action '${String(action)}' (expected 'info' | 'reset' | 'set_sync_mode' | 'set_network_mode' | 'set_os_backend' | 'handoff_status').`,
  );
}

function formatBytesHuman(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GiB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${bytes} B`;
}

function formatMonitorSummary(aggregated: AggregatedTelemetry, focusedSessionId?: string): string {
  if (aggregated.instances.length === 0) {
    return 'Nanoneko Sandbox Monitor: no active server instances.';
  }
  const lines: string[] = [
    `Nanoneko Sandbox Monitor (${aggregated.instances.length} server(s), ${aggregated.totalSessions} session(s), ${aggregated.activeCallsCount} active call(s), RSS ${formatBytesHuman(aggregated.totalRssBytes)})`,
  ];
  for (const inst of aggregated.instances) {
    const tag = aggregated.localPid === inst.pid ? 'local' : 'remote';
    lines.push(
      `- Server PID ${inst.pid} [${tag}] RSS=${formatBytesHuman(inst.process.rssBytes)} CPU=${inst.process.cpuPercent.toFixed(1)}% federated=${inst.federatedServers.filter((s) => s.status === 'connected').length}/${inst.federatedServers.length}`,
    );
    if (inst.sessions.length === 0) {
      lines.push('  (standby — no bound session yet)');
      continue;
    }
    for (const s of inst.sessions) {
      const marker = focusedSessionId === s.sessionId ? '*' : ' ';
      const osState = !s.osSandbox.enabled
        ? 'off'
        : s.osSandbox.booted
          ? `booted:${s.osSandbox.backend}`
          : s.osSandbox.available
            ? `standby:${s.osSandbox.backend}`
            : 'unavailable';
      const dirty =
        s.occupancy.overlayDirty.total === 0
          ? 'clean'
          : `+${s.occupancy.overlayDirty.added} ~${s.occupancy.overlayDirty.modified} -${s.occupancy.overlayDirty.deleted}`;
      lines.push(
        ` ${marker} Session ${s.sessionId} [${s.state}] sync=${s.workspaceSync} net=${s.networkMode} os=${osState} overlay=${dirty} snaps=${s.occupancy.snapshotCount} mounts=${s.occupancy.mountCount} tmp=${formatBytesHuman(s.occupancy.tmp.usedBytes)}/${formatBytesHuman(s.occupancy.tmp.maxBytes)} calls=${s.counters.totalCalls} (${s.counters.errorCalls} err)`,
      );
      for (const call of s.inFlight) {
        const elapsedMs = Math.max(0, aggregated.generatedAt - call.startedAt);
        lines.push(
          `    ▸ IN-FLIGHT ${call.tool}${call.runtime ? `:${call.runtime}` : ''} (${elapsedMs}ms)${
            call.awaitingApproval
              ? ` [awaiting ${call.awaitingApproval.kind}: ${call.awaitingApproval.target}]`
              : ''
          }${call.summary ? ` — ${call.summary}` : ''}`,
        );
      }
    }
  }
  return lines.join('\n');
}

function computeConsoleTabCounts(ctx: ToolDispatchContext): {
  readonly mcp: number;
  readonly toolboxes: number;
} {
  try {
    const { document } = readGlobalConfigDocument({
      configPath: ctx.configPath,
      env: ctx.env,
      homeDir: ctx.homeDir,
    });
    const configuredMcpCount = Object.keys(document.mcpServers).length;
    const adoptedMcpCount = ctx.hub.ledger.listEntries().length;
    const enabledToolboxesCount = Object.values(document.toolboxes).filter(
      (entry) => entry.enabled,
    ).length;
    return {
      mcp: configuredMcpCount + adoptedMcpCount,
      toolboxes: enabledToolboxesCount,
    };
  } catch {
    return { mcp: 0, toolboxes: 0 };
  }
}

function buildMonitorOutput(
  ctx: ToolDispatchContext,
  sessionReq: { readonly sessionId?: string; readonly workspace?: string },
  compactText: boolean,
): ToolCallOutput {
  const localSnapshot = ctx.telemetry?.getLiveSnapshot();
  const aggregated = readAggregatedTelemetry({
    instancesDir: ctx.telemetry?.instancesDir ?? ctx.telemetryInstancesDir,
    localSnapshot,
  });
  const focused = resolveFocusedSession(aggregated, {
    sessionId: sessionReq.sessionId,
    workspaceDir: sessionReq.workspace,
    allowLatestFallback: true,
  });
  const focusedSessionId = focused?.session.sessionId;
  const text = compactText
    ? `Telemetry snapshot: ${aggregated.instances.length} server(s), ${aggregated.totalSessions} session(s), ${aggregated.activeCallsCount} active call(s).`
    : formatMonitorSummary(aggregated, focusedSessionId);
  return okResult(text, {
    ...(focusedSessionId ? { focusedSessionId } : {}),
    consoleCounts: computeConsoleTabCounts(ctx),
    telemetry: aggregated,
  });
}

async function handleMonitorTool({ ctx, sessionReq }: ToolHandlerInput): Promise<ToolCallOutput> {
  return buildMonitorOutput(ctx, sessionReq, false);
}

async function handleMonitorPollTool({
  ctx,
  sessionReq,
}: ToolHandlerInput): Promise<ToolCallOutput> {
  return buildMonitorOutput(ctx, sessionReq, true);
}

async function handleConsoleConfigTool({ ctx, args }: ToolHandlerInput): Promise<ToolCallOutput> {
  const action = optString(args.action);
  const cfgOpts = {
    configPath: ctx.configPath,
    env: ctx.env,
    homeDir: ctx.homeDir,
  };

  if (action === 'list') {
    const config = listGlobalConfig(cfgOpts);
    return okResult(`Loaded configuration from ${config.configPath}.`, { config });
  }
  if (action === 'set') {
    const key = optString(args.key);
    if (!key) return errResult('Action "set" requires "key".');
    const config = setGlobalConfigValue(key, args.value, cfgOpts);
    const reloadOutcomes = key === 'ui.locale' ? [] : await ctx.sessions.reloadIdleSessions();
    return okResult(`Updated '${key}'.`, { config, reloadOutcomes });
  }
  if (action === 'patch') {
    const patch = asRecord(args.patch);
    const keys = Object.keys(patch);
    const config = patchGlobalConfigValues(patch, cfgOpts);
    const needsReload = keys.some((k) => k !== 'ui.locale');
    const reloadOutcomes = needsReload ? await ctx.sessions.reloadIdleSessions() : [];
    return okResult(`Updated ${keys.length} setting(s).`, { config, reloadOutcomes });
  }
  if (action === 'unset') {
    const key = optString(args.key);
    if (!key) return errResult('Action "unset" requires "key".');
    const config = unsetGlobalConfigValue(key, cfgOpts);
    const reloadOutcomes = key === 'ui.locale' ? [] : await ctx.sessions.reloadIdleSessions();
    return okResult(`Unset '${key}'.`, { config, reloadOutcomes });
  }
  if (action === 'reset') {
    const config = resetGlobalConfig({
      ...cfgOpts,
      includeExtensionsAndMcp: optBool(args.includeExtensionsAndMcp) === true,
    });
    const reloadOutcomes = await ctx.sessions.reloadIdleSessions();
    return okResult('Reset global settings to defaults.', { config, reloadOutcomes });
  }
  return errResult(`Invalid console_config action '${String(action)}'.`);
}

async function hotReconcileHubSessions(ctx: ToolDispatchContext): Promise<void> {
  const live = ctx.sessions.listSessions();
  if (live.length === 0) return;
  await ctx.hub.rebindAllSessions(live, (session) => {
    const fresh = loadNanonekoConfig({
      configPath: ctx.configPath,
      workspaceDir: session.primaryWorkspaceHostDir,
      env: ctx.env,
      homeDir: ctx.homeDir,
    });
    return fresh.mcpServers;
  });
  for (const session of live) {
    ctx.telemetry?.notifySessionStateChanged(session.sessionId);
  }
}

async function handleConsoleMcpTool({ ctx, args }: ToolHandlerInput): Promise<ToolCallOutput> {
  const action = optString(args.action);
  const liveSessions = ctx.sessions.listSessions();
  const workspaceDir =
    optString(args.workspaceDir) ?? liveSessions[0]?.primaryWorkspaceHostDir ?? undefined;
  const mcpOpts = {
    configPath: ctx.configPath,
    ledger: ctx.hub.ledger,
    globalAgyMcpConfigPath: ctx.globalAgyMcpConfigPath,
    workspaceDir,
    hub: ctx.hub,
    env: ctx.env,
    homeDir: ctx.homeDir,
  };

  if (action === 'status') {
    const snapshot = getMcpManagementSnapshot(mcpOpts);
    return okResult(
      `MCP servers: ${snapshot.configuredServers.length} configured, ${snapshot.adoptedServers.length} adopted, ${snapshot.adoptableCandidates.length} adoptable.`,
      { snapshot },
    );
  }

  if (action === 'add') {
    const name = optString(args.name);
    const type = optString(args.type) === 'http' ? 'http' : 'stdio';
    if (!name) return errResult('Action "add" requires "name".');
    addMcpServer(
      {
        name,
        type,
        command: optString(args.command),
        args: optStringArray(args.args),
        env: optStringMap(args.env),
        cwd: optString(args.cwd),
        url: optString(args.url),
        headers: optStringMap(args.headers),
        description: optString(args.description),
        enabledTools: optStringArray(args.enabledTools),
        disabledTools: optStringArray(args.disabledTools),
        timeoutSeconds: optNumber(args.timeoutSeconds),
        disabled: optBool(args.disabled),
      },
      mcpOpts,
    );
    await hotReconcileHubSessions(ctx);
    const snapshot = getMcpManagementSnapshot(mcpOpts);
    return okResult(`Saved MCP server '${name}'.`, { snapshot });
  }

  if (action === 'remove') {
    const name = optString(args.name);
    if (!name) return errResult('Action "remove" requires "name".');
    removeMcpServer(name, mcpOpts);
    await hotReconcileHubSessions(ctx);
    const snapshot = getMcpManagementSnapshot(mcpOpts);
    return okResult(`Removed MCP server '${name}'.`, { snapshot });
  }

  if (action === 'enable' || action === 'disable') {
    const name = optString(args.name);
    if (!name) return errResult(`Action "${action}" requires "name".`);
    setMcpServerEnabled(name, action === 'enable', mcpOpts);
    await hotReconcileHubSessions(ctx);
    const snapshot = getMcpManagementSnapshot(mcpOpts);
    return okResult(`${action === 'enable' ? 'Enabled' : 'Disabled'} MCP server '${name}'.`, {
      snapshot,
    });
  }

  if (action === 'adopt') {
    const name = optString(args.name);
    if (!name) return errResult('Action "adopt" requires "name".');
    const { result } = adoptMcpServer(
      {
        serverName: name,
        workspaceDir: optString(args.workspaceDir),
        disableInAgy: optBool(args.disableInAgy) !== false,
        sourceConfigPath: optString(args.sourceConfigPath),
      },
      mcpOpts,
    );
    await hotReconcileHubSessions(ctx);
    const snapshot = getMcpManagementSnapshot(mcpOpts);
    return okResult(`Adopted MCP server '${result.entry.serverName}'.`, { result, snapshot });
  }

  if (action === 'release') {
    const name = optString(args.name);
    if (!name) return errResult('Action "release" requires "name".');
    const { outcome } = releaseMcpServer(
      name,
      { workspaceDir: optString(args.workspaceDir) },
      mcpOpts,
    );
    if (outcome.status === 'error') {
      return errResult(outcome.message ?? `Failed to release '${name}'.`, { outcome });
    }
    await hotReconcileHubSessions(ctx);
    const snapshot = getMcpManagementSnapshot(mcpOpts);
    return okResult(`Released MCP server '${name}' (${outcome.status}).`, { outcome, snapshot });
  }

  if (action === 'restore') {
    const { outcomes } = restoreAllMcpServers(mcpOpts);
    await hotReconcileHubSessions(ctx);
    const snapshot = getMcpManagementSnapshot(mcpOpts);
    return okResult(`Restored ${outcomes.length} adopted MCP server(s).`, { outcomes, snapshot });
  }

  if (action === 'test') {
    const name = optString(args.name);
    if (!name) return errResult('Action "test" requires "name".');
    const testResult = await testMcpServerConnectivity(
      { serverName: name, timeoutMs: optNumber(args.timeoutMs) },
      mcpOpts,
    );
    return testResult.ok
      ? okResult(
          `Connected to '${name}' (${testResult.toolCount} tool(s), ${testResult.latencyMs}ms).`,
          {
            testResult,
          },
        )
      : errResult(testResult.error ?? `Failed to connect to '${name}'.`, { testResult });
  }

  return errResult(`Invalid console_mcp action '${String(action)}'.`);
}

function parseOptionalNullableStringArray(raw: unknown): readonly string[] | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  if (Array.isArray(raw)) {
    const clean = raw
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim())
      .filter(Boolean);
    return clean.length > 0 ? clean : null;
  }
  if (typeof raw === 'string') {
    const clean = raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    return clean.length > 0 ? clean : null;
  }
  return undefined;
}

async function handleConsoleToolboxTool({ ctx, args }: ToolHandlerInput): Promise<ToolCallOutput> {
  const action = optString(args.action);
  const tbOpts = {
    configPath: ctx.configPath,
    toolboxesDir: ctx.toolboxesDir,
    runner: ctx.toolboxRunner,
    env: ctx.env,
    homeDir: ctx.homeDir,
  };

  if (action === 'list') {
    const list = listToolboxes(tbOpts);
    return okResult(`Loaded ${list.installed.length} configured ToolPack(s).`, { list });
  }

  if (action === 'install') {
    const specifier = optString(args.specifier);
    if (!specifier) return errResult('Action "install" requires "specifier".');
    const res = await installToolbox(
      {
        specifier,
        id: optString(args.id),
        preset: optString(args.preset),
        commands: optStringArray(args.commands),
        include: optStringArray(args.include),
        exclude: optStringArray(args.exclude),
        enabled: optBool(args.enabled) !== false,
      },
      tbOpts,
    );
    const reloadOutcomes = await ctx.sessions.reloadIdleSessions();
    return okResult(`Installed ToolPack '${res.id}' v${res.version}.`, {
      ...res,
      reloadOutcomes,
    });
  }

  if (action === 'check_updates') {
    const checks = await checkToolboxUpdates(optString(args.id), tbOpts);
    return okResult(`Checked ${checks.length} ToolPack(s) for updates.`, { checks });
  }

  if (action === 'update') {
    const id = optString(args.id);
    const all = optBool(args.all) === true || !id;
    const res = await updateToolboxes({ id, all }, tbOpts);
    const reloadOutcomes = await ctx.sessions.reloadIdleSessions();
    const hasErr = res.outcomes.some((o) => o.status === 'rolled-back' || o.status === 'error');
    const summary = res.outcomes.map((o) => `${o.id}: ${o.status}`).join(', ');
    return hasErr
      ? errResult(`ToolPack update issues: ${summary}`, { ...res, reloadOutcomes })
      : okResult(`ToolPack update complete: ${summary}`, { ...res, reloadOutcomes });
  }

  if (action === 'uninstall') {
    const id = optString(args.id);
    if (!id) return errResult('Action "uninstall" requires "id".');
    const res = await uninstallToolbox(id, tbOpts);
    const reloadOutcomes = await ctx.sessions.reloadIdleSessions();
    return okResult(`Uninstalled ToolPack '${id}'.`, { ...res, reloadOutcomes });
  }

  if (action === 'enable' || action === 'disable') {
    const id = optString(args.id);
    if (!id) return errResult(`Action "${action}" requires "id".`);
    const list = setToolboxEnabled(id, action === 'enable', tbOpts);
    const reloadOutcomes = await ctx.sessions.reloadIdleSessions();
    return okResult(`${action === 'enable' ? 'Enabled' : 'Disabled'} ToolPack '${id}'.`, {
      list,
      reloadOutcomes,
    });
  }

  if (action === 'config') {
    const id = optString(args.id);
    if (!id) return errResult('Action "config" requires "id".');
    const preset =
      args.preset === undefined
        ? undefined
        : args.preset === null || (typeof args.preset === 'string' && !args.preset.trim())
          ? null
          : typeof args.preset === 'string'
            ? args.preset.trim()
            : undefined;
    const list = configureToolbox(
      id,
      {
        preset,
        commands: parseOptionalNullableStringArray(args.commands),
        include: parseOptionalNullableStringArray(args.include),
        exclude: parseOptionalNullableStringArray(args.exclude),
      },
      tbOpts,
    );
    const reloadOutcomes = await ctx.sessions.reloadIdleSessions();
    return okResult(`Updated ToolPack '${id}' configuration.`, { list, reloadOutcomes });
  }

  return errResult(`Invalid console_toolbox action '${String(action)}'.`);
}

const TOOL_HANDLERS: Readonly<Record<string, ToolHandler>> = {
  ptc: handlePtcTool,
  exec: handleExecTool,
  ptc_discover: handlePtcDiscoverTool,
  snapshot: handleSnapshotTool,
  mount: handleMountTool,
  session: handleSessionTool,
  monitor: handleMonitorTool,
  monitor_poll: handleMonitorPollTool,
  console_config: handleConsoleConfigTool,
  console_mcp: handleConsoleMcpTool,
  console_toolbox: handleConsoleToolboxTool,
};

export async function dispatchNanonekoTool(
  ctx: ToolDispatchContext,
  toolName: string,
  rawArgs: unknown,
  signal?: AbortSignal,
): Promise<ToolCallOutput> {
  const args = asRecord(rawArgs);
  const sessionReq = {
    sessionId: optString(args.sessionId),
    workspace: optString(args.workspace),
  };

  try {
    // Defense-in-depth second gate: never allow non-UI clients to invoke app-only Console tools
    // even if called directly by name without appearing in `tools/list`.
    if (APP_ONLY_TOOL_NAMES.has(toolName) && ctx.clientSupportsUi === false) {
      return errResult(`Tool '${toolName}' is restricted to MCP Apps UI clients.`);
    }
    const handler = TOOL_HANDLERS[toolName];
    if (!handler) {
      return errResult(`Unknown tool '${toolName}'.`);
    }
    return await handler({ ctx, args, sessionReq, signal });
  } catch (err) {
    return errResult(err instanceof Error ? err.message : String(err));
  }
}
