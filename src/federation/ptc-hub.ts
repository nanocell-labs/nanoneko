import { PtcReply } from '@nanocell/core';
import type { FederatedMcpServerSpec } from '../config/schema.js';
import type { SandboxSession } from '../session/sandbox-session.js';
import { HandoffLedger } from './handoff-ledger.js';
import {
  McpClientPool,
  type ConnectedMcpServer,
  type DesiredMcpServerEntry,
} from './mcp-client-pool.js';

/**
 * Coordinates downstream **Federated MCP Servers** (explicit config + adopted Handoff
 * Ledger entries) and binds each active {@link SandboxSession}'s own servers into its
 * `ptc` catalog without disconnecting or leaking servers belonging to other sessions.
 */
export class McpFederationHub {
  readonly pool: McpClientPool;
  readonly ledger: HandoffLedger;
  private readonly sessionSpecs = new Map<
    string,
    Readonly<Record<string, FederatedMcpServerSpec>>
  >();
  private readonly sessionBoundNamespaces = new Map<string, Set<string>>();

  constructor(opts: { pool?: McpClientPool; ledger?: HandoffLedger } = {}) {
    this.pool = opts.pool ?? new McpClientPool();
    this.ledger = opts.ledger ?? new HandoffLedger();
  }

  /**
   * Merge explicit config servers with adopted Handoff Ledger servers scoped to this
   * session's Workspace (explicit config wins on name collision), reconcile the shared
   * pool against all active sessions, and bind only this session's servers onto `session`.
   */
  async bindSession(
    session: SandboxSession,
    overrideConfigMcpServers?: Readonly<Record<string, FederatedMcpServerSpec>>,
  ): Promise<ConnectedMcpServer[]> {
    const merged: Record<string, FederatedMcpServerSpec> = {
      ...this.ledger.getAdoptedServerSpecs(session.primaryWorkspaceHostDir),
      ...(overrideConfigMcpServers ?? session.config.mcpServers),
    };

    // Unregister any previously federated MCP namespaces that were removed or disabled.
    const prevNamespaces = this.sessionBoundNamespaces.get(session.sessionId) ?? new Set<string>();
    for (const oldNs of prevNamespaces) {
      if (!(oldNs in merged)) {
        session.cell.ptc.unregisterNamespace(oldNs);
      }
    }

    this.sessionSpecs.set(session.sessionId, merged);
    await this.reconcilePool();

    this.registerPresetPtcTools(session);

    const nextNamespaces = new Set<string>();
    const sessionServers: ConnectedMcpServer[] = [];
    for (const [serverName, spec] of Object.entries(merged)) {
      const srv = this.pool.getServer(serverName, spec);
      if (!srv) continue;
      sessionServers.push(srv);
      session.cell.ptc.unregisterNamespace(srv.serverName);
      if (srv.status !== 'connected' || srv.tools.length === 0) continue;

      nextNamespaces.add(srv.serverName);
      session.cell.ptc.registerMcp(
        {
          serverName: srv.serverName,
          description: srv.description ?? `Federated MCP server '${srv.serverName}'`,
          tools: [...srv.tools],
        },
        async (req) => {
          // `PtcToolBus.dispatch` already populates `req.name` with the unqualified MCP tool name.
          const toolName = req.name || req.tool;
          return this.pool.callTool(
            srv.serverName,
            toolName,
            (req.args ?? {}) as Record<string, unknown>,
            req.signal,
            srv.spec,
          );
        },
      );
    }

    this.sessionBoundNamespaces.set(session.sessionId, nextNamespaces);
    return sessionServers;
  }

  /**
   * Hot-reconcile all live sessions against updated configuration & Handoff Ledger state.
   */
  async rebindAllSessions(
    sessions: readonly SandboxSession[],
    resolveConfigServers: (
      session: SandboxSession,
    ) => Readonly<Record<string, FederatedMcpServerSpec>>,
  ): Promise<void> {
    for (const session of sessions) {
      if (session.isDisposed) continue;
      await this.bindSession(session, resolveConfigServers(session));
    }
  }

  async unbindSession(sessionId: string): Promise<void> {
    this.sessionBoundNamespaces.delete(sessionId);
    if (!this.sessionSpecs.delete(sessionId)) return;
    await this.reconcilePool();
  }

  async close(): Promise<void> {
    this.sessionSpecs.clear();
    this.sessionBoundNamespaces.clear();
    await this.pool.closeAll();
  }

  private async reconcilePool(): Promise<void> {
    const union: DesiredMcpServerEntry[] = [];
    for (const specs of this.sessionSpecs.values()) {
      for (const [serverName, spec] of Object.entries(specs)) {
        union.push({ serverName, spec });
      }
    }
    await this.pool.syncServerEntries(union);
  }

  private registerPresetPtcTools(session: SandboxSession): void {
    session.cell.ptc.registerPreset([
      {
        name: 'sessionInfo',
        description:
          'Inspect active nanoneko session mounts, sync mode, network mode, and OS sandbox state.',
        parameters: { type: 'object', properties: {} },
        execute: () => PtcReply.json(session.info()),
      },
      {
        name: 'listMounts',
        description: 'List active Host Mounts and Alias Mounts in the current sandbox session.',
        parameters: { type: 'object', properties: {} },
        execute: () => PtcReply.json(session.info().mounts),
      },
    ]);
  }
}
