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

  constructor(opts: { pool?: McpClientPool; ledger?: HandoffLedger } = {}) {
    this.pool = opts.pool ?? new McpClientPool();
    this.ledger = opts.ledger ?? new HandoffLedger();
  }

  /**
   * Merge explicit config servers with adopted Handoff Ledger servers scoped to this
   * session's Workspace (explicit config wins on name collision), reconcile the shared
   * pool against all active sessions, and bind only this session's servers onto `session`.
   */
  async bindSession(session: SandboxSession): Promise<ConnectedMcpServer[]> {
    const merged: Record<string, FederatedMcpServerSpec> = {
      ...this.ledger.getAdoptedServerSpecs(session.primaryWorkspaceHostDir),
      ...session.config.mcpServers,
    };

    this.sessionSpecs.set(session.sessionId, merged);
    await this.reconcilePool();

    this.registerPresetPtcTools(session);

    const sessionServers: ConnectedMcpServer[] = [];
    for (const [serverName, spec] of Object.entries(merged)) {
      const srv = this.pool.getServer(serverName, spec);
      if (!srv) continue;
      sessionServers.push(srv);
      if (srv.status !== 'connected' || srv.tools.length === 0) continue;

      session.cell.ptc.unregisterNamespace(srv.serverName);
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

    return sessionServers;
  }

  async unbindSession(sessionId: string): Promise<void> {
    if (!this.sessionSpecs.delete(sessionId)) return;
    await this.reconcilePool();
  }

  async close(): Promise<void> {
    this.sessionSpecs.clear();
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
