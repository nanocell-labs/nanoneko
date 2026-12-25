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

export interface DesiredMcpServerEntry {
  readonly serverName: string;
  readonly spec: FederatedMcpServerSpec;
}

interface ActiveClientHandle {
  readonly poolKey: string;
  readonly serverName: string;
  readonly spec: FederatedMcpServerSpec;
  readonly client: Client;
  readonly transport: StdioClientTransport | StreamableHTTPClientTransport;
  readonly tools: PtcMcpToolDefinition[];
  readonly description?: string;
}

const MAX_STDERR_DIAGNOSTIC_BYTES = 2048;

export function makeMcpPoolKey(serverName: string, spec: FederatedMcpServerSpec): string {
  return `${serverName}\0${JSON.stringify(spec)}`;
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
  private readonly connecting = new Map<string, Promise<void>>();
  private readonly disconnecting = new Set<Promise<void>>();
  private readonly errors = new Map<
    string,
    { serverName: string; spec: FederatedMcpServerSpec; error: string }
  >();

  async syncServers(servers: Readonly<Record<string, FederatedMcpServerSpec>>): Promise<void> {
    const entries: DesiredMcpServerEntry[] = Object.entries(servers).map(([serverName, spec]) => ({
      serverName,
      spec,
    }));
    await this.syncServerEntries(entries);
  }

  async syncServerEntries(entries: readonly DesiredMcpServerEntry[]): Promise<void> {
    const desired = new Map<string, DesiredMcpServerEntry>();
    for (const entry of entries) {
      desired.set(makeMcpPoolKey(entry.serverName, entry.spec), entry);
    }

    // Close handles no longer needed by any active session.
    for (const poolKey of Array.from(this.active.keys())) {
      if (!desired.has(poolKey)) {
        await this.disconnectByKey(poolKey);
      }
    }

    for (const poolKey of Array.from(this.errors.keys())) {
      if (!desired.has(poolKey)) {
        this.errors.delete(poolKey);
      }
    }

    // Connect missing servers in parallel with isolated failure handling.
    const toConnect = Array.from(desired.values()).filter(
      (entry) => !this.active.has(makeMcpPoolKey(entry.serverName, entry.spec))
    );
    await Promise.all(
      toConnect.map((entry) => this.connectServer(entry.serverName, entry.spec))
    );
  }

  async connectServer(serverName: string, spec: FederatedMcpServerSpec): Promise<void> {
    const poolKey = makeMcpPoolKey(serverName, spec);
    if (this.active.has(poolKey)) {
      return;
    }

    const inflight = this.connecting.get(poolKey);
    if (inflight) {
      return inflight;
    }

    const task = (async () => {
      const client = new Client(
        { name: 'nanoneko-federation', version: '0.1.1' },
        { capabilities: {} }
      );

      let transport: StdioClientTransport | StreamableHTTPClientTransport;
      let startupStderr = '';
      let collectingStartupStderr = true;

      try {
        if (spec.type === 'stdio') {
          transport = new StdioClientTransport({
            command: spec.command,
            args: spec.args ? [...spec.args] : [],
            env: spec.env ? ({ ...process.env, ...spec.env } as Record<string, string>) : undefined,
            cwd: spec.cwd,
            stderr: 'pipe',
          });
          // Continuously drain piped stderr so verbose downstream MCP servers never deadlock
          // on a full OS pipe buffer; retain only a bounded snippet during startup for diagnostics.
          transport.stderr?.on('data', (chunk: Buffer | string) => {
            if (!collectingStartupStderr) return;
            const text = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
            startupStderr = (startupStderr + text).slice(-MAX_STDERR_DIAGNOSTIC_BYTES);
          });
        } else {
          transport = new StreamableHTTPClientTransport(new URL(spec.url), {
            requestInit: spec.headers ? { headers: { ...spec.headers } } : undefined,
          });
        }

        await client.connect(transport);
        const listed = await client.listTools();
        collectingStartupStderr = false;
        startupStderr = '';

        const rawTools: PtcMcpToolDefinition[] = listed.tools.map((tool) => ({
          name: tool.name,
          description: tool.description ?? '',
          inputSchema: tool.inputSchema as Record<string, unknown>,
          ...(tool.outputSchema
            ? { outputSchema: tool.outputSchema as Record<string, unknown> }
            : {}),
        }));

        const tools = filterTools(rawTools, spec);
        const handle: ActiveClientHandle = {
          poolKey,
          serverName,
          spec,
          client,
          transport,
          tools,
          description: spec.description,
        };

        const markClosed = () => {
          if (this.active.get(poolKey) === handle) {
            this.active.delete(poolKey);
          }
        };
        transport.onclose = markClosed;
        client.onclose = markClosed;

        this.errors.delete(poolKey);
        this.active.set(poolKey, handle);
      } catch (err) {
        collectingStartupStderr = false;
        try {
          await client.close();
        } catch {
          // ignore close failure
        }
        const baseMessage = err instanceof Error ? err.message : String(err);
        const detail = startupStderr.trim();
        const message = detail ? `${baseMessage} (stderr: ${detail})` : baseMessage;
        this.errors.set(poolKey, { serverName, spec, error: message });
      }
    })();

    this.connecting.set(poolKey, task);
    try {
      await task;
    } finally {
      if (this.connecting.get(poolKey) === task) {
        this.connecting.delete(poolKey);
      }
    }
  }

  async disconnectServer(serverName: string): Promise<void> {
    const keys = Array.from(this.active.values())
      .filter((h) => h.serverName === serverName)
      .map((h) => h.poolKey);
    for (const key of keys) {
      await this.disconnectByKey(key);
    }
    for (const [key, info] of Array.from(this.errors.entries())) {
      if (info.serverName === serverName) {
        this.errors.delete(key);
      }
    }
  }

  getServer(serverName: string, spec: FederatedMcpServerSpec): ConnectedMcpServer | undefined {
    const poolKey = makeMcpPoolKey(serverName, spec);
    const handle = this.active.get(poolKey);
    if (handle) {
      return {
        serverName: handle.serverName,
        spec: handle.spec,
        status: 'connected',
        description: handle.description,
        tools: handle.tools,
      };
    }
    const errInfo = this.errors.get(poolKey);
    if (errInfo) {
      return {
        serverName: errInfo.serverName,
        spec: errInfo.spec,
        status: 'error',
        description: errInfo.spec.description,
        tools: [],
        error: errInfo.error,
      };
    }
    return undefined;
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
    for (const info of this.errors.values()) {
      out.push({
        serverName: info.serverName,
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
    signal?: AbortSignal,
    spec?: FederatedMcpServerSpec
  ): Promise<PtcToolResponse> {
    const poolKey = spec ? makeMcpPoolKey(serverName, spec) : undefined;
    const handle = poolKey
      ? this.active.get(poolKey)
      : Array.from(this.active.values()).find((h) => h.serverName === serverName);

    if (!handle) {
      const errInfo = poolKey
        ? this.errors.get(poolKey)
        : Array.from(this.errors.values()).find((e) => e.serverName === serverName);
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
      return mapMcpToolResultToPtcReply(
        res as {
          content?: unknown;
          structuredContent?: unknown;
          isError?: unknown;
        }
      );
    } catch (err) {
      return PtcReply.error(err instanceof Error ? err.message : String(err));
    }
  }

  async closeAll(): Promise<void> {
    const keys = Array.from(this.active.keys());
    await Promise.all([
      ...keys.map((key) => this.disconnectByKey(key)),
      ...Array.from(this.disconnecting),
    ]);
    this.errors.clear();
  }

  private async disconnectByKey(poolKey: string): Promise<void> {
    const handle = this.active.get(poolKey);
    this.active.delete(poolKey);
    this.errors.delete(poolKey);
    if (!handle) return;
    handle.transport.onclose = undefined;
    handle.client.onclose = undefined;
    const closing = (async () => {
      try {
        await handle.client.close();
      } catch {
        // ignore teardown errors
      }
    })();
    this.disconnecting.add(closing);
    try {
      await closing;
    } finally {
      this.disconnecting.delete(closing);
    }
  }
}
