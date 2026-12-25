import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { HandoffLedger } from '../federation/handoff-ledger.js';
import { McpFederationHub } from '../federation/ptc-hub.js';
import { SessionManager, type SessionManagerOptions } from '../session/session-manager.js';
import { SessionBindingRegistry } from '../session/session-registry.js';
import {
  createMcpMountApprovalPrompt,
  createMcpNetworkApprovalPrompt,
} from './elicitation.js';
import { NANONEKO_TOOL_DEFINITIONS, dispatchNanonekoTool } from './tools.js';

export const NANONEKO_SERVER_INSTRUCTIONS =
  'Nanoneko provides a lightweight Nanocell Core Sandbox (QuickJS TS/JS, Monty Python 3, Brush Bash 5 + WASI 0.3), ' +
  'optional lazy OS Sandbox fallback, transactional CoW snapshots, and a Federated MCP-to-PTC hub. ' +
  'Use `ptc` for multi-step scripting and federated tool orchestration, `exec` for POSIX/WASI pipelines, ' +
  'and keep host-native compiler builds (cargo, dotnet/msbuild, xcodebuild, docker) on Antigravity run_command.';

export interface CreateNanonekoMcpServerOptions {
  readonly version?: string;
  readonly registry?: SessionBindingRegistry;
  readonly ledger?: HandoffLedger;
  readonly configPath?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly homeDir?: string;
  readonly sessionManagerOptions?: Partial<SessionManagerOptions>;
}

export interface NanonekoMcpServerRuntime {
  readonly server: Server;
  readonly sessions: SessionManager;
  readonly hub: McpFederationHub;
  dispose(): Promise<void>;
}

export function createNanonekoMcpServer(
  opts: CreateNanonekoMcpServerOptions = {}
): NanonekoMcpServerRuntime {
  const server = new Server(
    {
      name: 'nanoneko-sandbox',
      version: opts.version ?? '0.1.1',
    },
    {
      capabilities: {
        tools: {},
      },
      instructions: NANONEKO_SERVER_INSTRUCTIONS,
    }
  );

  const hub = new McpFederationHub({
    ledger: opts.ledger ?? new HandoffLedger(),
  });

  const sessions = new SessionManager({
    registry: opts.registry,
    configPath: opts.configPath,
    env: opts.env,
    homeDir: opts.homeDir,
    onMountApproval: createMcpMountApprovalPrompt(server),
    onNetworkApproval: createMcpNetworkApprovalPrompt(server),
    ...(opts.sessionManagerOptions ?? {}),
    onSessionCreated: async (session) => {
      await hub.bindSession(session);
      await opts.sessionManagerOptions?.onSessionCreated?.(session);
    },
    onSessionDisposed: (sessionId) => {
      void hub.unbindSession(sessionId);
      opts.sessionManagerOptions?.onSessionDisposed?.(sessionId);
    },
  });

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [...NANONEKO_TOOL_DEFINITIONS],
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    const out = await dispatchNanonekoTool(
      { sessions, hub },
      request.params.name,
      request.params.arguments,
      extra.signal
    );
    return out as unknown as Record<string, unknown>;
  });

  let disposed = false;
  const dispose = async () => {
    if (disposed) return;
    disposed = true;
    await sessions.disposeAll();
    await hub.close();
  };

  return { server, sessions, hub, dispose };
}

export async function startStdioMcpServer(
  opts: CreateNanonekoMcpServerOptions = {}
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
