import { getGlobalAgyMcpConfigPath, getHandoffLedgerPath } from '../config/defaults.js';
import type { FederatedMcpServerSpec, StoredMcpServerSpec } from '../config/schema.js';
import { readGlobalConfigDocument, updateGlobalConfigDocument } from '../config/writer.js';
import {
  HandoffLedger,
  discoverAdoptableMcpServers,
  type AdoptServerResult,
  type AdoptableMcpCandidate,
  type HandoffEntry,
  type RestoreEntryOutcome,
} from '../federation/handoff-ledger.js';
import { McpClientPool } from '../federation/mcp-client-pool.js';
import type { McpFederationHub } from '../federation/ptc-hub.js';

const RESERVED_SERVER_NAMES = new Set(['nanoneko', 'nanoneko_sandbox', 'sandbox', 'preset']);
const SAFE_SERVER_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

export interface McpServiceOptions {
  readonly configPath?: string;
  readonly ledger?: HandoffLedger;
  readonly globalAgyMcpConfigPath?: string;
  readonly workspaceDir?: string;
  readonly hub?: McpFederationHub;
  readonly env?: NodeJS.ProcessEnv;
  readonly homeDir?: string;
}

export interface ManagedMcpServerView {
  readonly name: string;
  readonly origin: 'config' | 'handoff';
  readonly transport: 'stdio' | 'http';
  readonly target: string;
  readonly enabled: boolean;
  readonly description?: string;
  readonly scope?: 'global' | 'workspace';
  readonly sourceConfigPath?: string;
  readonly disabledInAgy?: boolean;
  readonly spec: StoredMcpServerSpec;
  readonly runtimeStatus: 'connected' | 'error' | 'idle' | 'disabled';
  readonly toolCount: number;
  readonly tools: ReadonlyArray<{ readonly name: string; readonly description: string }>;
  readonly error?: string;
}

export interface McpManagementSnapshot {
  readonly configPath: string;
  readonly ledgerPath: string;
  readonly configuredServers: readonly ManagedMcpServerView[];
  readonly adoptedServers: readonly ManagedMcpServerView[];
  readonly adoptableCandidates: readonly AdoptableMcpCandidate[];
}

export interface AddOrUpdateMcpServerInput {
  readonly name: string;
  readonly type: 'stdio' | 'http';
  readonly command?: string;
  readonly args?: readonly string[];
  readonly env?: Readonly<Record<string, string>>;
  readonly cwd?: string;
  readonly url?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly description?: string;
  readonly enabledTools?: readonly string[];
  readonly disabledTools?: readonly string[];
  readonly timeoutSeconds?: number;
  readonly disabled?: boolean;
}

export interface McpTestResult {
  readonly serverName: string;
  readonly ok: boolean;
  readonly latencyMs: number;
  readonly toolCount: number;
  readonly tools: ReadonlyArray<{ readonly name: string; readonly description: string }>;
  readonly error?: string;
}

function resolveLedger(opts: McpServiceOptions): HandoffLedger {
  if (opts.ledger) return opts.ledger;
  return new HandoffLedger({
    ledgerPath: getHandoffLedgerPath(opts.env, opts.homeDir),
    globalAgyMcpConfigPath:
      opts.globalAgyMcpConfigPath ?? getGlobalAgyMcpConfigPath(opts.env, opts.homeDir),
  });
}

function formatSpecTarget(spec: FederatedMcpServerSpec): string {
  if (spec.type === 'http') return spec.url;
  return [spec.command, ...(spec.args ?? [])].join(' ').trim();
}

export function validateMcpServerName(name: string): string {
  const trimmed = name.trim();
  if (!SAFE_SERVER_NAME_RE.test(trimmed)) {
    throw new Error(
      `Invalid MCP server name '${name}' (must match ${SAFE_SERVER_NAME_RE.source}).`,
    );
  }
  if (RESERVED_SERVER_NAMES.has(trimmed.toLowerCase())) {
    throw new Error(`Server name '${trimmed}' is reserved by nanoneko.`);
  }
  return trimmed;
}

export function buildStoredMcpServerSpec(input: AddOrUpdateMcpServerInput): StoredMcpServerSpec {
  const description = input.description?.trim() || undefined;
  const enabledTools =
    input.enabledTools && input.enabledTools.length > 0 ? [...input.enabledTools] : undefined;
  const disabledTools =
    input.disabledTools && input.disabledTools.length > 0 ? [...input.disabledTools] : undefined;
  const timeoutSeconds =
    input.timeoutSeconds !== undefined &&
    Number.isFinite(input.timeoutSeconds) &&
    input.timeoutSeconds > 0
      ? Math.round(input.timeoutSeconds)
      : undefined;
  const disabled = input.disabled === true ? true : undefined;

  if (input.type === 'http') {
    const url = input.url?.trim() ?? '';
    if (!url) throw new Error('HTTP MCP server requires a non-empty "url".');
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new Error(`Invalid MCP server URL '${url}'.`);
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error(`MCP server URL must use http:// or https:// (got '${parsed.protocol}').`);
    }
    const headers =
      input.headers && Object.keys(input.headers).length > 0 ? { ...input.headers } : undefined;
    return {
      type: 'http',
      url,
      ...(headers ? { headers } : {}),
      ...(description ? { description } : {}),
      ...(enabledTools ? { enabledTools } : {}),
      ...(disabledTools ? { disabledTools } : {}),
      ...(timeoutSeconds !== undefined ? { timeoutSeconds } : {}),
      ...(disabled ? { disabled } : {}),
    };
  }

  const command = input.command?.trim() ?? '';
  if (!command) throw new Error('Stdio MCP server requires a non-empty "command".');
  const args = input.args && input.args.length > 0 ? [...input.args] : undefined;
  const env = input.env && Object.keys(input.env).length > 0 ? { ...input.env } : undefined;
  const cwd = input.cwd?.trim() || undefined;
  return {
    type: 'stdio',
    command,
    ...(args ? { args } : {}),
    ...(env ? { env } : {}),
    ...(cwd ? { cwd } : {}),
    ...(description ? { description } : {}),
    ...(enabledTools ? { enabledTools } : {}),
    ...(disabledTools ? { disabledTools } : {}),
    ...(timeoutSeconds !== undefined ? { timeoutSeconds } : {}),
    ...(disabled ? { disabled } : {}),
  };
}

export function getMcpManagementSnapshot(opts: McpServiceOptions = {}): McpManagementSnapshot {
  const { configPath, document } = readGlobalConfigDocument(opts);
  const ledger = resolveLedger(opts);
  const liveServers = opts.hub?.pool.listServers() ?? [];
  const liveByName = new Map(liveServers.map((s) => [s.serverName, s]));

  const configuredServers: ManagedMcpServerView[] = Object.keys(document.mcpServers)
    .sort()
    .map((name) => {
      const spec = document.mcpServers[name]!;
      const enabled = spec.disabled !== true;
      const live = enabled ? liveByName.get(name) : undefined;
      return {
        name,
        origin: 'config',
        transport: spec.type,
        target: formatSpecTarget(spec),
        enabled,
        ...(spec.description ? { description: spec.description } : {}),
        spec,
        runtimeStatus: !enabled ? 'disabled' : live ? live.status : 'idle',
        toolCount: live?.tools.length ?? 0,
        tools: (live?.tools ?? []).map((t) => ({ name: t.name, description: t.description ?? '' })),
        ...(live?.error ? { error: live.error } : {}),
      };
    });

  const adoptedEntries: HandoffEntry[] = ledger.listEntries();
  const adoptedServers: ManagedMcpServerView[] = adoptedEntries.map((entry) => {
    const live = liveByName.get(entry.serverName);
    return {
      name: entry.serverName,
      origin: 'handoff',
      transport: entry.spec.type,
      target: formatSpecTarget(entry.spec),
      enabled: true,
      ...(entry.spec.description ? { description: entry.spec.description } : {}),
      scope: entry.scope,
      sourceConfigPath: entry.sourceConfigPath,
      disabledInAgy: entry.disabledInAgy,
      spec: entry.spec,
      runtimeStatus: live ? live.status : 'idle',
      toolCount: live?.tools.length ?? 0,
      tools: (live?.tools ?? []).map((t) => ({ name: t.name, description: t.description ?? '' })),
      ...(live?.error ? { error: live.error } : {}),
    };
  });

  const alreadyConfiguredNames = new Set(Object.keys(document.mcpServers));
  const adoptableCandidates = discoverAdoptableMcpServers({
    workspaceDir: opts.workspaceDir,
    globalAgyMcpConfigPath:
      opts.globalAgyMcpConfigPath ?? getGlobalAgyMcpConfigPath(opts.env, opts.homeDir),
    ledger,
    alreadyConfiguredNames,
    env: opts.env,
    homeDir: opts.homeDir,
  });

  return {
    configPath,
    ledgerPath: ledger.ledgerPath,
    configuredServers,
    adoptedServers,
    adoptableCandidates,
  };
}

export function addMcpServer(
  input: AddOrUpdateMcpServerInput,
  opts: McpServiceOptions = {},
): McpManagementSnapshot {
  const name = validateMcpServerName(input.name);
  const spec = buildStoredMcpServerSpec(input);
  updateGlobalConfigDocument((doc) => {
    doc.mcpServers[name] = spec;
  }, opts);
  return getMcpManagementSnapshot(opts);
}

export function removeMcpServer(
  serverName: string,
  opts: McpServiceOptions = {},
): McpManagementSnapshot {
  const trimmed = serverName.trim();
  updateGlobalConfigDocument((doc) => {
    if (!doc.mcpServers[trimmed]) {
      throw new Error(`Configured MCP server '${trimmed}' not found in config.toml.`);
    }
    delete doc.mcpServers[trimmed];
  }, opts);
  return getMcpManagementSnapshot(opts);
}

export function setMcpServerEnabled(
  serverName: string,
  enabled: boolean,
  opts: McpServiceOptions = {},
): McpManagementSnapshot {
  const trimmed = serverName.trim();
  updateGlobalConfigDocument((doc) => {
    const existing = doc.mcpServers[trimmed];
    if (!existing) {
      throw new Error(`Configured MCP server '${trimmed}' not found in config.toml.`);
    }
    if (enabled) {
      const { disabled: _drop, ...rest } = existing;
      doc.mcpServers[trimmed] = rest;
    } else {
      doc.mcpServers[trimmed] = { ...existing, disabled: true };
    }
  }, opts);
  return getMcpManagementSnapshot(opts);
}

export function adoptMcpServer(
  params: {
    readonly serverName: string;
    readonly workspaceDir?: string;
    readonly disableInAgy?: boolean;
    readonly sourceConfigPath?: string;
  },
  opts: McpServiceOptions = {},
): { readonly result: AdoptServerResult; readonly snapshot: McpManagementSnapshot } {
  const ledger = resolveLedger(opts);
  const result = ledger.adopt({
    serverName: params.serverName,
    workspaceDir: params.workspaceDir,
    disableInAgy: params.disableInAgy,
    sourceConfigPath: params.sourceConfigPath,
  });
  return { result, snapshot: getMcpManagementSnapshot(opts) };
}

export function releaseMcpServer(
  serverName: string,
  params: { readonly workspaceDir?: string } = {},
  opts: McpServiceOptions = {},
): { readonly outcome: RestoreEntryOutcome; readonly snapshot: McpManagementSnapshot } {
  const ledger = resolveLedger(opts);
  const outcome = ledger.release(serverName, { workspaceDir: params.workspaceDir });
  return { outcome, snapshot: getMcpManagementSnapshot(opts) };
}

export function restoreAllMcpServers(opts: McpServiceOptions = {}): {
  readonly outcomes: readonly RestoreEntryOutcome[];
  readonly snapshot: McpManagementSnapshot;
} {
  const ledger = resolveLedger(opts);
  const outcomes = ledger.restoreAll();
  return { outcomes, snapshot: getMcpManagementSnapshot(opts) };
}

/**
 * Probe connectivity and list tools of a configured/adopted MCP server (or draft spec)
 * using an isolated short-lived {@link McpClientPool}.
 */
export async function testMcpServerConnectivity(
  target: {
    readonly serverName: string;
    readonly spec?: FederatedMcpServerSpec;
    readonly timeoutMs?: number;
  },
  opts: McpServiceOptions = {},
): Promise<McpTestResult> {
  let spec = target.spec;
  if (!spec) {
    const { document } = readGlobalConfigDocument(opts);
    const fromCfg = document.mcpServers[target.serverName];
    if (fromCfg) {
      const { disabled: _d, ...clean } = fromCfg;
      spec = clean;
    } else {
      const ledger = resolveLedger(opts);
      const adopted = ledger.getAdoptedServerSpecs(opts.workspaceDir)[target.serverName];
      const fallbackAny = ledger
        .listEntries()
        .find((e) => e.serverName === target.serverName)?.spec;
      spec = adopted ?? fallbackAny;
    }
  }

  if (!spec) {
    return {
      serverName: target.serverName,
      ok: false,
      latencyMs: 0,
      toolCount: 0,
      tools: [],
      error: `MCP server '${target.serverName}' not found in config.toml or Handoff Ledger.`,
    };
  }

  const startedAt = Date.now();
  const pool = new McpClientPool();
  const timeoutMs = Math.max(1000, Math.min(target.timeoutMs ?? 15_000, 60_000));
  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    await Promise.race([
      pool.connectServer(target.serverName, spec),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`Connection timed out after ${timeoutMs}ms`)),
          timeoutMs,
        );
      }),
    ]);

    const info = pool.getServer(target.serverName, spec);
    const latencyMs = Date.now() - startedAt;
    if (!info || info.status !== 'connected') {
      return {
        serverName: target.serverName,
        ok: false,
        latencyMs,
        toolCount: 0,
        tools: [],
        error: info?.error ?? 'Failed to connect to MCP server',
      };
    }

    return {
      serverName: target.serverName,
      ok: true,
      latencyMs,
      toolCount: info.tools.length,
      tools: info.tools.map((t) => ({ name: t.name, description: t.description ?? '' })),
    };
  } catch (err) {
    return {
      serverName: target.serverName,
      ok: false,
      latencyMs: Date.now() - startedAt,
      toolCount: 0,
      tools: [],
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    if (timer) clearTimeout(timer);
    await pool.closeAll();
  }
}
