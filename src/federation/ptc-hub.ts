import { PtcReply } from '@nanocell/core';
import type { FederatedMcpServerSpec } from '../config/schema.js';
import type { SandboxSession } from '../session/sandbox-session.js';
import { HandoffLedger } from './handoff-ledger.js';
import { McpClientPool, type ConnectedMcpServer } from './mcp-client-pool.js';

/**
 * Coordinates downstream **Federated MCP Servers** (explicit config + adopted Handoff
 * Ledger entries) and binds them into each active {@link SandboxSession}'s `ptc` catalog.
 */
export class McpFederationHub {
  readonly pool: McpClientPool;
  readonly ledger: HandoffLedger;

  constructor(opts: { pool?: McpClientPool; ledger?: HandoffLedger } = {}) {
    this.pool = opts.pool ?? new McpClientPool();
    this.ledger = opts.ledger ?? new HandoffLedger();
  }

  /**
   * Merge explicit config servers with adopted Handoff Ledger servers (explicit config
   * wins on name collision), reconcile downstream MCP connections, and bind all tools
   * onto the target {@link SandboxSession}.
   */
  async bindSession(session: SandboxSession): Promise<ConnectedMcpServer[]> {
    const merged: Record<string, FederatedMcpServerSpec> = {
      ...this.ledger.getAdoptedServerSpecs(),
      ...session.config.mcpServers,
    };

    await this.pool.syncServers(merged);
    const connected = this.pool.listServers();

    this.registerPresetPtcTools(session);

    for (const srv of connected) {
      if (srv.status !== 'connected' || srv.tools.length === 0) continue;
      session.cell.ptc.unregisterNamespace(srv.serverName);
      session.cell.ptc.registerMcp(
        {
          serverName: srv.serverName,
          description: srv.description ?? `Federated MCP server '${srv.serverName}'`,
          tools: [...srv.tools],
        },
        async (req) => {
          const rawName = req.name ?? '';
          const toolName = rawName.includes('.')
            ? rawName.slice(rawName.indexOf('.') + 1)
            : rawName;
          return this.pool.callTool(
            srv.serverName,
            toolName,
            (req.args ?? {}) as Record<string, unknown>,
            req.signal
          );
        }
      );
    }

    return connected;
  }

  async close(): Promise<void> {
    await this.pool.closeAll();
  }

  private registerPresetPtcTools(session: SandboxSession): void {
    session.cell.ptc.registerPreset([
      {
        name: 'sessionInfo',
        description: 'Inspect active nanoneko session mounts, sync mode, network mode, and OS sandbox state.',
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
