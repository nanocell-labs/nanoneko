import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {
  PtcReply,
  type PtcMcpToolDefinition,
  type PtcToolResponse,
} from '@nanocell/core';
import type { FederatedMcpServerSpec } from '../config/schema.js';

export interface ConnectedMcpServer {
  readonly serverName: string;
  readonly spec: FederatedMcpServerSpec;
  readonly status: 'connected' | 'error';
  readonly description?: string;
  readonly tools: readonly PtcMcpToolDefinition[];
  readonly error?: string;
}

interface ActiveClientHandle {
  readonly serverName: string;
  readonly spec: FederatedMcpServerSpec;
  readonly specKey: string;
  readonly client: Client;
  readonly transport: StdioClientTransport | StreamableHTTPClientTransport;
  readonly tools: PtcMcpToolDefinition[];
  readonly description?: string;
}

function filterTools(
  tools: PtcMcpToolDefinition[],
  spec: FederatedMcpServerSpec
): PtcMcpToolDefinition[] {
  let filtered = tools;
  if (spec.enabledTools && spec.enabledTools.length > 0) {
    const allow = new Set(spec.enabledTools);
    filtered = filtered.filter((t) => allow.has(t.name));
  }
  if (spec.disabledTools && spec.disabledTools.length > 0) {
    const deny = new Set(spec.disabledTools);
    filtered = filtered.filter((t) => !deny.has(t.name));
  }
  return filtered;
}

function mapMcpToolResultToPtcReply(result: {
  content?: unknown;
  structuredContent?: unknown;
  isError?: unknown;
}): PtcToolResponse {
  const isError = result.isError === true;
  const contentBlocks = Array.isArray(result.content)
    ? (result.content as Array<{ type?: string; text?: string }>)
    : [];
  const textParts = contentBlocks
    .filter((b) => b && b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text!);
  const combinedText = textParts.join('\n');

  if (isError) {
    return PtcReply.error(combinedText || 'Downstream MCP tool returned an error');
  }

  if (result.structuredContent !== undefined) {
    return PtcReply.json(result.structuredContent);
  }

  if (textParts.length === 1) {
    const trimmed = textParts[0]!.trim();
    if (
      (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
      (trimmed.startsWith('[') && trimmed.endsWith(']'))
    ) {
      try {
        return PtcReply.json(JSON.parse(trimmed));
      } catch {
        // Fall through to plain text
      }
    }
  }

  if (combinedText.length > 0) {
    return PtcReply.text(combinedText);
  }

  return PtcReply.json(result.content ?? null);
}

/**
 * Pool of downstream MCP Client connections (`stdio` and Streamable HTTP) powering
 * nanoneko's **Federated MCP Server** PTC bridge.
 */
export class McpClientPool {
  private readonly active = new Map<string, ActiveClientHandle>();
  private readonly errors = new Map<string, { spec: FederatedMcpServerSpec; error: string }>();

  async syncServers(servers: Readonly<Record<string, FederatedMcpServerSpec>>): Promise<void> {
    const desiredNames = new Set(Object.keys(servers));

    // Close removed or changed servers
    for (const [name, handle] of Array.from(this.active.entries())) {
      const nextSpec = servers[name];
      if (!desiredNames.has(name) || JSON.stringify(nextSpec) !== handle.specKey) {
        await this.disconnectServer(name);
      }
    }

    // Clear stale error records for removed servers
    for (const name of Array.from(this.errors.keys())) {
      if (!desiredNames.has(name)) {
        this.errors.delete(name);
      }
    }

    // Connect missing servers in parallel with isolated failure handling
    const toConnect = Object.entries(servers).filter(([name]) => !this.active.has(name));
    await Promise.all(
      toConnect.map(([name, spec]) => this.connectServer(name, spec))
    );
  }

  async connectServer(serverName: string, spec: FederatedMcpServerSpec): Promise<void> {
    const specKey = JSON.stringify(spec);
    const existing = this.active.get(serverName);
    if (existing && existing.specKey === specKey) {
      return;
    }
    if (existing) {
      await this.disconnectServer(serverName);
    }

    const client = new Client(
      { name: 'nanoneko-federation', version: '0.1.0' },
      { capabilities: {} }
    );

    let transport: StdioClientTransport | StreamableHTTPClientTransport;
    try {
      if (spec.type === 'stdio') {
        transport = new StdioClientTransport({
          command: spec.command,
          args: spec.args ? [...spec.args] : [],
          env: spec.env ? { ...process.env, ...spec.env } as Record<string, string> : undefined,
          cwd: spec.cwd,
          stderr: 'pipe',
        });
      } else {
        transport = new StreamableHTTPClientTransport(new URL(spec.url), {
          requestInit: spec.headers
            ? { headers: { ...spec.headers } }
            : undefined,
        });
      }

      await client.connect(transport);
      const listed = await client.listTools();
      const rawTools: PtcMcpToolDefinition[] = listed.tools.map((tool) => ({
        name: tool.name,
        description: tool.description ?? '',
        inputSchema: tool.inputSchema as Record<string, unknown>,
        ...(tool.outputSchema
          ? { outputSchema: tool.outputSchema as Record<string, unknown> }
          : {}),
      }));

      const tools = filterTools(rawTools, spec);
      this.errors.delete(serverName);
      this.active.set(serverName, {
        serverName,
        spec,
        specKey,
        client,
        transport,
        tools,
        description: spec.description,
      });
    } catch (err) {
      try {
        await client.close();
      } catch {
        // ignore close failure
      }
      const message = err instanceof Error ? err.message : String(err);
      this.errors.set(serverName, { spec, error: message });
    }
  }

  async disconnectServer(serverName: string): Promise<void> {
    const handle = this.active.get(serverName);
    this.active.delete(serverName);
    this.errors.delete(serverName);
    if (!handle) return;
    try {
      await handle.client.close();
    } catch {
      // ignore teardown errors
    }
  }

  listServers(): ConnectedMcpServer[] {
    const out: ConnectedMcpServer[] = [];
    for (const handle of this.active.values()) {
      out.push({
        serverName: handle.serverName,
        spec: handle.spec,
        status: 'connected',
        description: handle.description,
        tools: handle.tools,
      });
    }
    for (const [serverName, info] of this.errors.entries()) {
      out.push({
        serverName,
        spec: info.spec,
        status: 'error',
        description: info.spec.description,
        tools: [],
        error: info.error,
      });
    }
    return out.sort((a, b) => a.serverName.localeCompare(b.serverName));
  }

  async callTool(
    serverName: string,
    toolName: string,
    args: Record<string, unknown>,
    signal?: AbortSignal
  ): Promise<PtcToolResponse> {
    const handle = this.active.get(serverName);
    if (!handle) {
      const errInfo = this.errors.get(serverName);
      return PtcReply.error(
        errInfo
          ? `Federated MCP server '${serverName}' is unavailable: ${errInfo.error}`
          : `Federated MCP server '${serverName}' is not connected`
      );
    }

    try {
      const timeoutMs = (handle.spec.timeoutSeconds ?? 180) * 1000;
      const res = await handle.client.callTool(
        {
          name: toolName,
          arguments: args,
        },
        undefined,
        {
          signal,
          timeout: timeoutMs,
        }
      );
      return mapMcpToolResultToPtcReply(res as {
        content?: unknown;
        structuredContent?: unknown;
        isError?: unknown;
      });
    } catch (err) {
      return PtcReply.error(err instanceof Error ? err.message : String(err));
    }
  }

  async closeAll(): Promise<void> {
    const names = Array.from(this.active.keys());
    await Promise.all(names.map((name) => this.disconnectServer(name)));
    this.errors.clear();
  }
}
