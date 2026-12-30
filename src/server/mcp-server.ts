import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ErrorCode,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  McpError,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import {
  getGlobalAgyMcpConfigPath,
  getHandoffLedgerPath,
  getTelemetryInstancesDir,
  getToolboxesDir,
} from '../config/defaults.js';
import { loadNanonekoConfig } from '../config/loader.js';
import { HandoffLedger } from '../federation/handoff-ledger.js';
import { McpFederationHub } from '../federation/ptc-hub.js';
import type { ToolboxPackageRunner } from '../management/toolbox-service.js';
import { createMonitorLocalizationService } from '../monitor/i18n.js';
import {
  MONITOR_UI_MIME_TYPE,
  MONITOR_UI_RESOURCE_URI,
  renderMonitorHtml,
} from '../monitor/ui-html.js';
import { SessionManager, type SessionManagerOptions } from '../session/session-manager.js';
import { SessionBindingRegistry } from '../session/session-registry.js';
import { SandboxTelemetryCollector } from '../telemetry/collector.js';
import { createMcpMountApprovalPrompt, createMcpNetworkApprovalPrompt } from './elicitation.js';
import {
  APP_ONLY_TOOL_DEFINITIONS,
  NANONEKO_TOOL_DEFINITIONS,
  dispatchNanonekoTool,
} from './tools.js';

export const NANONEKO_SERVER_INSTRUCTIONS =
  'Nanoneko provides a containerless Nanocell Core Sandbox (QuickJS TS/JS, Monty Python 3, Brush Bash 5 + WASI 0.3), ' +
  'optional lazy pure-Rust OS Sandbox fallback, transactional CoW snapshots, WASI ToolPacks, a Federated MCP-to-PTC hub, and the Sandbox Console (`monitor`). ' +
  'Route to `ptc` for >=3-file batch reads/edits, structured JSON/YAML/TOML/CSV/log transforms, or programmatic calls to `ptc.preset.{exec,grep,glob,diff}` / ToolPack WIT / Federated MCP tools (use `ptc_discover` first for unfamiliar namespaces). ' +
  'Route to `exec` for POSIX/WASI shell pipelines and atomic CoW scripts; use built-in `read_file`/`edit_file` for 1-2 targeted file reads/edits; ' +
  'keep host-native compiler builds (cargo, dotnet/msbuild, xcodebuild, docker) on Antigravity `run_command`.';

export interface CreateNanonekoMcpServerOptions {
  readonly version?: string;
  readonly registry?: SessionBindingRegistry;
  readonly ledger?: HandoffLedger;
  readonly configPath?: string;
  readonly toolboxesDir?: string;
  readonly globalAgyMcpConfigPath?: string;
  readonly toolboxRunner?: ToolboxPackageRunner;
  readonly env?: NodeJS.ProcessEnv;
  readonly homeDir?: string;
  readonly telemetryInstancesDir?: string;
  readonly persistTelemetry?: boolean;
  readonly sessionManagerOptions?: Partial<SessionManagerOptions>;
}

export interface NanonekoMcpServerRuntime {
  readonly server: Server;
  readonly sessions: SessionManager;
  readonly hub: McpFederationHub;
  readonly telemetry: SandboxTelemetryCollector;
  dispose(): Promise<void>;
}

/**
 * Detect whether the connected MCP client advertised MCP Apps (`io.modelcontextprotocol/ui`)
 * support during `initialize`. Used to keep app-only polling tools hidden from non-UI CLI clients.
 */
export function clientSupportsMcpAppsUi(server: Server): boolean {
  const caps = server.getClientCapabilities() as
    | {
        extensions?: Record<string, unknown>;
        experimental?: Record<string, unknown>;
      }
    | undefined;
  if (!caps) return false;
  return Boolean(
    caps.extensions?.['io.modelcontextprotocol/ui'] ||
    caps.experimental?.['io.modelcontextprotocol/ui'],
  );
}

export function createNanonekoMcpServer(
  opts: CreateNanonekoMcpServerOptions = {},
): NanonekoMcpServerRuntime {
  const serverVersion = opts.version ?? '0.2.0';
  const server = new Server(
    {
      name: 'nanoneko-sandbox',
      version: serverVersion,
    },
    {
      capabilities: {
        tools: {},
        resources: {},
      },
      instructions: NANONEKO_SERVER_INSTRUCTIONS,
    },
  );

  const globalAgyMcpConfigPath =
    opts.globalAgyMcpConfigPath ?? getGlobalAgyMcpConfigPath(opts.env, opts.homeDir);
  const toolboxesDir = opts.toolboxesDir ?? getToolboxesDir(opts.env, opts.homeDir);

  const hub = new McpFederationHub({
    ledger:
      opts.ledger ??
      new HandoffLedger({
        ledgerPath: getHandoffLedgerPath(opts.env, opts.homeDir),
        globalAgyMcpConfigPath,
      }),
  });

  let telemetry: SandboxTelemetryCollector | null = null;
  const baseMountApproval =
    opts.sessionManagerOptions?.onMountApproval ?? createMcpMountApprovalPrompt(server);
  const baseNetworkApproval =
    opts.sessionManagerOptions?.onNetworkApproval ?? createMcpNetworkApprovalPrompt(server);

  const sessions = new SessionManager({
    registry: opts.registry,
    configPath: opts.configPath,
    env: opts.env,
    homeDir: opts.homeDir,
    ...opts.sessionManagerOptions,
    onMountApproval: async (request) => {
      telemetry?.setAwaitingApproval(request.sessionId, {
        kind: 'mount',
        target: request.grantDir,
      });
      try {
        return await baseMountApproval(request);
      } finally {
        telemetry?.clearAwaitingApproval(request.sessionId);
      }
    },
    onNetworkApproval: async (request) => {
      telemetry?.setAwaitingApproval(request.sessionId, {
        kind: 'network',
        target: request.domains.join(', '),
      });
      try {
        return await baseNetworkApproval(request);
      } finally {
        telemetry?.clearAwaitingApproval(request.sessionId);
      }
    },
    onSessionAudit: (sessionId, ev) => {
      telemetry?.recordAudit(sessionId, ev);
      opts.sessionManagerOptions?.onSessionAudit?.(sessionId, ev);
    },
    onSessionStateChange: (sessionId) => {
      telemetry?.notifySessionStateChanged(sessionId);
      opts.sessionManagerOptions?.onSessionStateChange?.(sessionId);
    },
    onSessionCreated: async (session) => {
      await hub.bindSession(session);
      await opts.sessionManagerOptions?.onSessionCreated?.(session);
      telemetry?.notifySessionStateChanged(session.sessionId);
    },
    onSessionDisposed: (sessionId) => {
      void hub.unbindSession(sessionId);
      telemetry?.notifySessionDisposed(sessionId);
      opts.sessionManagerOptions?.onSessionDisposed?.(sessionId);
    },
  });

  const telemetryInstancesDir =
    opts.telemetryInstancesDir ?? getTelemetryInstancesDir(opts.env, opts.homeDir);

  telemetry = new SandboxTelemetryCollector({
    sessions,
    hub,
    serverVersion,
    instancesDir: telemetryInstancesDir,
    persistToDisk: opts.persistTelemetry ?? true,
  });

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const tools = clientSupportsMcpAppsUi(server)
      ? [...NANONEKO_TOOL_DEFINITIONS, ...APP_ONLY_TOOL_DEFINITIONS]
      : [...NANONEKO_TOOL_DEFINITIONS];
    return { tools };
  });

  server.setRequestHandler(ListResourcesRequestSchema, async () => ({
    resources: [
      {
        uri: MONITOR_UI_RESOURCE_URI,
        name: 'Sandbox Console',
        description:
          'Unified Antigravity App console: read-only Sandbox Monitor telemetry, Federated MCP Servers, WASI ToolPacks, and Settings.',
        mimeType: MONITOR_UI_MIME_TYPE,
      },
    ],
  }));

  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    if (request.params.uri !== MONITOR_UI_RESOURCE_URI) {
      throw new McpError(ErrorCode.InvalidParams, `Unknown resource URI '${request.params.uri}'.`);
    }
    let configLocale: string | undefined;
    try {
      const cfg = loadNanonekoConfig({
        configPath: opts.configPath,
        env: opts.env,
        homeDir: opts.homeDir,
      });
      configLocale = cfg.ui.locale;
    } catch {
      // Fall back to env/system/base locale if config.toml has syntax errors.
    }
    const i18n = createMonitorLocalizationService({
      configLocale,
      env: opts.env,
    });
    return {
      contents: [
        {
          uri: MONITOR_UI_RESOURCE_URI,
          mimeType: MONITOR_UI_MIME_TYPE,
          text: renderMonitorHtml({ serverVersion, i18n }),
          _meta: {
            ui: {
              // Default-deny CSP: zero external scripts, fonts, or network origins.
              csp: {},
            },
          },
        },
      ],
    };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    const out = await dispatchNanonekoTool(
      {
        sessions,
        hub,
        telemetry: telemetry ?? undefined,
        telemetryInstancesDir,
        clientSupportsUi: clientSupportsMcpAppsUi(server),
        configPath: opts.configPath,
        toolboxesDir,
        globalAgyMcpConfigPath,
        toolboxRunner: opts.toolboxRunner,
        env: opts.env,
        homeDir: opts.homeDir,
      },
      request.params.name,
      request.params.arguments,
      extra.signal,
    );
    return out as unknown as Record<string, unknown>;
  });

  let disposed = false;
  const dispose = async () => {
    if (disposed) return;
    disposed = true;
    telemetry?.dispose();
    await sessions.disposeAll();
    await hub.close();
  };

  return { server, sessions, hub, telemetry, dispose };
}

export async function startStdioMcpServer(
  opts: CreateNanonekoMcpServerOptions = {},
): Promise<NanonekoMcpServerRuntime> {
  const runtime = createNanonekoMcpServer(opts);
  const transport = new StdioServerTransport();

  const shutdown = () => {
    void runtime.dispose().finally(() => {
      process.exit(0);
    });
  };

  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  runtime.server.onclose = () => {
    void runtime.dispose();
  };

  await runtime.server.connect(transport);
  return runtime;
}
