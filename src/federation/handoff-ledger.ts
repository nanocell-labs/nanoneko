import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  canonicalizePath,
  getGlobalAgyMcpConfigPath,
  getHandoffLedgerPath,
  getWorkspaceAgyMcpConfigPath,
  writeJsonAtomic,
} from '../config/defaults.js';
import type { FederatedMcpServerSpec } from '../config/schema.js';

export interface HandoffEntry {
  readonly serverName: string;
  readonly sourceConfigPath: string;
  readonly scope: 'global' | 'workspace';
  readonly workspaceDir?: string;
  readonly disabledInAgy: boolean;
  /** `null` indicates the `disabled` property was not set before handoff. */
  readonly previousDisabledValue: boolean | null;
  readonly adoptedAt: string;
  readonly spec: FederatedMcpServerSpec;
}

export interface HandoffLedgerFile {
  readonly version: 1;
  readonly entries: Record<string, HandoffEntry>;
}

export interface AdoptServerOptions {
  readonly serverName: string;
  readonly workspaceDir?: string;
  readonly disableInAgy?: boolean;
  readonly sourceConfigPath?: string;
}

export interface AdoptServerResult {
  readonly entry: HandoffEntry;
  readonly alreadyAdopted: boolean;
}

export interface RestoreEntryOutcome {
  readonly serverName: string;
  readonly sourceConfigPath: string;
  readonly status: 'restored' | 'not-disabled' | 'config-missing' | 'server-missing' | 'error';
  readonly message?: string;
}

export interface AdoptableMcpCandidate {
  readonly serverName: string;
  readonly scope: 'global' | 'workspace';
  readonly sourceConfigPath: string;
  readonly workspaceDir?: string;
  readonly transport: 'stdio' | 'http';
  readonly target: string;
  readonly alreadyDisabledInAgy: boolean;
}

export interface DiscoverAdoptableMcpOptions {
  readonly workspaceDir?: string;
  readonly globalAgyMcpConfigPath?: string;
  readonly ledger?: HandoffLedger;
  readonly alreadyConfiguredNames?: ReadonlySet<string>;
  readonly includeDisabled?: boolean;
  readonly env?: NodeJS.ProcessEnv;
  readonly homeDir?: string;
}

const SELF_SERVER_NAMES = new Set(['nanoneko', 'nanoneko_sandbox', 'sandbox']);

/**
 * Scan Antigravity's global (`~/.gemini/config/mcp_config.json`) and optional workspace
 * (`<workspace>/.agents/mcp_config.json`) configs for non-OAuth MCP servers eligible
 * for reversible **MCP Handoff** into nanoneko PTC federation.
 *
 * Fails gracefully if config files are missing or malformed so hooks and CLI status checks
 * never break on unreadable Antigravity configs.
 */
export function discoverAdoptableMcpServers(
  opts: DiscoverAdoptableMcpOptions = {},
): AdoptableMcpCandidate[] {
  const globalPath = path.resolve(
    opts.globalAgyMcpConfigPath ?? getGlobalAgyMcpConfigPath(opts.env, opts.homeDir),
  );

  const adoptedKeys = new Set<string>();
  try {
    const entries = opts.ledger?.listEntries() ?? [];
    for (const entry of entries) {
      adoptedKeys.add(`${canonicalizePath(entry.sourceConfigPath)}::${entry.serverName}`);
    }
  } catch {
    // Ignore corrupt ledger during read-only candidate discovery.
  }

  const configured = opts.alreadyConfiguredNames ?? new Set<string>();
  const candidates: AdoptableMcpCandidate[] = [];
  const seen = new Set<string>();

  const scanFile = (configPath: string, scope: 'global' | 'workspace', workspaceDir?: string) => {
    if (!fs.existsSync(configPath)) return;
    let parsed: RawAgyMcpConfig;
    try {
      const raw = parseJsonc(fs.readFileSync(configPath, 'utf8'));
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
      parsed = raw as RawAgyMcpConfig;
    } catch {
      return;
    }
    const servers = parsed.mcpServers;
    if (!servers || typeof servers !== 'object' || Array.isArray(servers)) return;

    const canonicalConfig = canonicalizePath(configPath);
    for (const [serverName, rawEntry] of Object.entries(servers)) {
      if (!rawEntry || typeof rawEntry !== 'object' || Array.isArray(rawEntry)) continue;
      if (SELF_SERVER_NAMES.has(serverName)) continue;
      if (adoptedKeys.has(`${canonicalConfig}::${serverName}`)) continue;
      if (configured.has(serverName)) continue;

      const rawObj = rawEntry as Record<string, unknown>;
      const alreadyDisabledInAgy = rawObj.disabled === true;
      if (alreadyDisabledInAgy && !opts.includeDisabled) continue;
      if (rawObj.oauth !== undefined || rawObj.authProviderType === 'google_credentials') continue;

      let spec: FederatedMcpServerSpec;
      try {
        spec = extractFederatedSpec(serverName, rawObj, workspaceDir);
      } catch {
        continue;
      }

      const dedupeKey = `${scope}:${canonicalConfig}:${serverName}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      candidates.push({
        serverName,
        scope,
        sourceConfigPath: path.resolve(configPath),
        ...(workspaceDir ? { workspaceDir: path.resolve(workspaceDir) } : {}),
        transport: spec.type,
        target:
          spec.type === 'http' ? spec.url : [spec.command, ...(spec.args ?? [])].join(' ').trim(),
        alreadyDisabledInAgy,
      });
    }
  };

  scanFile(globalPath, 'global');
  if (opts.workspaceDir) {
    const wsDir = path.resolve(opts.workspaceDir);
    const wsConfigPath = getWorkspaceAgyMcpConfigPath(wsDir);
    if (canonicalizePath(wsConfigPath) !== canonicalizePath(globalPath)) {
      scanFile(wsConfigPath, 'workspace', wsDir);
    }
  }

  candidates.sort(
    (a, b) => a.serverName.localeCompare(b.serverName) || a.scope.localeCompare(b.scope),
  );
  return candidates;
}

/**
 * Strip `//`, `/* ... *\/` comments and trailing commas so Antigravity JSONC
 * `mcp_config.json` files parse reliably.
 */
export function parseJsonc(raw: string): unknown {
  let out = '';
  let inString = false;
  let escaped = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    const next = raw[i + 1];

    if (inLineComment) {
      if (ch === '\n') {
        inLineComment = false;
        out += ch;
      }
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === '/' && next === '/') {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i++;
      continue;
    }
    out += ch;
  }

  // Strip trailing commas before `}` or `]` outside strings
  let cleaned = '';
  inString = false;
  escaped = false;
  for (let i = 0; i < out.length; i++) {
    const ch = out[i]!;
    if (inString) {
      cleaned += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      cleaned += ch;
      continue;
    }
    if (ch === ',') {
      let j = i + 1;
      while (j < out.length && /\s/.test(out[j]!)) j++;
      if (out[j] === '}' || out[j] === ']') {
        continue;
      }
    }
    cleaned += ch;
  }

  return JSON.parse(cleaned);
}

function makeLedgerEntryKey(
  serverName: string,
  scope: 'global' | 'workspace',
  sourceConfigPath: string,
): string {
  if (scope === 'global') return serverName;
  return `workspace:${canonicalizePath(sourceConfigPath)}::${serverName}`;
}

interface RawAgyMcpConfig {
  mcpServers?: Record<string, Record<string, unknown>>;
  [key: string]: unknown;
}

function readAgyMcpConfig(configPath: string): RawAgyMcpConfig {
  if (!fs.existsSync(configPath)) {
    throw new Error(`Antigravity MCP config file not found: ${configPath}`);
  }
  const parsed = parseJsonc(fs.readFileSync(configPath, 'utf8'));
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Invalid MCP config JSON object in ${configPath}`);
  }
  return parsed as RawAgyMcpConfig;
}

function extractFederatedSpec(
  serverName: string,
  raw: Record<string, unknown>,
  baseDir?: string,
): FederatedMcpServerSpec {
  if (raw.oauth !== undefined) {
    throw new Error(
      `Server '${serverName}' uses OAuth managed by Antigravity and is excluded from MCP Handoff.`,
    );
  }
  if (raw.authProviderType === 'google_credentials') {
    throw new Error(
      `Server '${serverName}' uses Antigravity google_credentials auth and is excluded from MCP Handoff.`,
    );
  }

  const enabledTools = Array.isArray(raw.enabledTools)
    ? raw.enabledTools.filter((t): t is string => typeof t === 'string')
    : undefined;
  const disabledTools = Array.isArray(raw.disabledTools)
    ? raw.disabledTools.filter((t): t is string => typeof t === 'string')
    : undefined;
  const timeoutSeconds =
    typeof raw.timeoutSeconds === 'number' && Number.isFinite(raw.timeoutSeconds)
      ? raw.timeoutSeconds
      : undefined;

  const url =
    typeof raw.serverUrl === 'string' && raw.serverUrl.trim()
      ? raw.serverUrl.trim()
      : typeof raw.url === 'string' && raw.url.trim()
        ? raw.url.trim()
        : undefined;

  if (url) {
    const headers: Record<string, string> = {};
    if (raw.headers && typeof raw.headers === 'object' && !Array.isArray(raw.headers)) {
      for (const [k, v] of Object.entries(raw.headers as Record<string, unknown>)) {
        if (typeof v === 'string') headers[k] = v;
      }
    }
    return {
      type: 'http',
      url,
      ...(Object.keys(headers).length > 0 ? { headers } : {}),
      ...(enabledTools ? { enabledTools } : {}),
      ...(disabledTools ? { disabledTools } : {}),
      ...(timeoutSeconds !== undefined ? { timeoutSeconds } : {}),
    };
  }

  if (typeof raw.command === 'string' && raw.command.trim()) {
    const args = Array.isArray(raw.args)
      ? raw.args.filter((a): a is string => typeof a === 'string')
      : undefined;
    const env: Record<string, string> = {};
    if (raw.env && typeof raw.env === 'object' && !Array.isArray(raw.env)) {
      for (const [k, v] of Object.entries(raw.env as Record<string, unknown>)) {
        if (typeof v === 'string') env[k] = v;
      }
    }
    const rawCwd = typeof raw.cwd === 'string' && raw.cwd.trim() ? raw.cwd.trim() : undefined;
    const cwd = rawCwd ? (baseDir ? path.resolve(baseDir, rawCwd) : rawCwd) : undefined;
    return {
      type: 'stdio',
      command: raw.command.trim(),
      ...(args ? { args } : {}),
      ...(Object.keys(env).length > 0 ? { env } : {}),
      ...(cwd ? { cwd } : {}),
      ...(enabledTools ? { enabledTools } : {}),
      ...(disabledTools ? { disabledTools } : {}),
      ...(timeoutSeconds !== undefined ? { timeoutSeconds } : {}),
    };
  }

  throw new Error(
    `Server '${serverName}' declares neither 'command' nor 'serverUrl'/'url' and cannot be adopted.`,
  );
}

/**
 * Manages the external **Handoff Ledger** (`~/.config/nanoneko/handoff.json`) and
 * performs reversible **MCP Handoff** operations against Antigravity's global or
 * workspace `mcp_config.json` files.
 */
export class HandoffLedger {
  readonly ledgerPath: string;
  private readonly globalAgyMcpConfigPath: string;

  constructor(opts: { ledgerPath?: string; globalAgyMcpConfigPath?: string } = {}) {
    this.ledgerPath = path.resolve(opts.ledgerPath ?? getHandoffLedgerPath());
    this.globalAgyMcpConfigPath = path.resolve(
      opts.globalAgyMcpConfigPath ?? getGlobalAgyMcpConfigPath(),
    );
  }

  readLedger(): HandoffLedgerFile {
    if (!fs.existsSync(this.ledgerPath)) {
      return { version: 1, entries: {} };
    }
    let parsed: Partial<HandoffLedgerFile>;
    try {
      parsed = JSON.parse(fs.readFileSync(this.ledgerPath, 'utf8')) as Partial<HandoffLedgerFile>;
    } catch (err) {
      throw new Error(
        `Failed to parse Handoff Ledger at '${this.ledgerPath}': ${
          err instanceof Error ? err.message : String(err)
        }. Repair or inspect the file before modifying handoff state.`,
      );
    }
    if (
      parsed.version !== 1 ||
      !parsed.entries ||
      typeof parsed.entries !== 'object' ||
      Array.isArray(parsed.entries)
    ) {
      throw new Error(
        `Unsupported or corrupt Handoff Ledger format at '${this.ledgerPath}' (expected version 1).`,
      );
    }
    return { version: 1, entries: { ...parsed.entries } };
  }

  listEntries(): HandoffEntry[] {
    return Object.values(this.readLedger().entries).sort(
      (a, b) =>
        a.serverName.localeCompare(b.serverName) ||
        a.sourceConfigPath.localeCompare(b.sourceConfigPath),
    );
  }

  /**
   * Return adopted server specs applicable to `workspaceDir`: all global entries plus
   * workspace-scoped entries whose canonical `workspaceDir` matches `workspaceDir`.
   */
  getAdoptedServerSpecs(workspaceDir?: string): Record<string, FederatedMcpServerSpec> {
    const out: Record<string, FederatedMcpServerSpec> = {};
    const canonicalWs = workspaceDir ? canonicalizePath(workspaceDir) : undefined;
    const entries = this.listEntries();

    for (const entry of entries) {
      if (entry.scope === 'global') {
        out[entry.serverName] = entry.spec;
      }
    }
    if (canonicalWs) {
      for (const entry of entries) {
        if (
          entry.scope === 'workspace' &&
          entry.workspaceDir &&
          canonicalizePath(entry.workspaceDir) === canonicalWs
        ) {
          out[entry.serverName] = entry.spec;
        }
      }
    }
    return out;
  }

  /**
   * Adopt an MCP server from Antigravity's global or workspace `mcp_config.json` into
   * nanoneko PTC federation, optionally setting `"disabled": true` in Antigravity and
   * recording its original state in the external Handoff Ledger.
   */
  adopt(opts: AdoptServerOptions): AdoptServerResult {
    const serverName = opts.serverName.trim();
    if (!serverName) {
      throw new Error('Server name is required');
    }
    if (
      serverName === 'nanoneko' ||
      serverName === 'nanoneko_sandbox' ||
      serverName === 'sandbox'
    ) {
      throw new Error(`Cannot adopt nanoneko's own MCP server '${serverName}'`);
    }

    const scope: 'global' | 'workspace' = opts.workspaceDir ? 'workspace' : 'global';
    const sourceConfigPath = path.resolve(
      opts.sourceConfigPath ??
        (opts.workspaceDir
          ? getWorkspaceAgyMcpConfigPath(opts.workspaceDir)
          : this.globalAgyMcpConfigPath),
    );

    const agyCfg = readAgyMcpConfig(sourceConfigPath);
    const servers = agyCfg.mcpServers;
    if (!servers || !servers[serverName] || typeof servers[serverName] !== 'object') {
      throw new Error(`MCP server '${serverName}' not found in ${sourceConfigPath}`);
    }

    const rawServer = servers[serverName]!;
    const spec = extractFederatedSpec(
      serverName,
      rawServer,
      opts.workspaceDir ? path.resolve(opts.workspaceDir) : undefined,
    );
    const ledger = this.readLedger();
    const entryKey = makeLedgerEntryKey(serverName, scope, sourceConfigPath);

    // Also match legacy v1 entries that stored workspace servers under bare `serverName`.
    const canonicalSource = canonicalizePath(sourceConfigPath);
    let legacyKey: string | undefined;
    let existing = ledger.entries[entryKey];
    if (!existing && scope === 'workspace') {
      const legacyCandidate = ledger.entries[serverName];
      if (
        legacyCandidate &&
        canonicalizePath(legacyCandidate.sourceConfigPath) === canonicalSource
      ) {
        existing = legacyCandidate;
        legacyKey = serverName;
      }
    }

    const disableInAgy = opts.disableInAgy === true;

    // Preserve the true original `disabled` state across idempotent re-adoptions
    const previousDisabledValue: boolean | null = existing
      ? existing.previousDisabledValue
      : typeof rawServer.disabled === 'boolean'
        ? rawServer.disabled
        : null;

    const entry: HandoffEntry = {
      serverName,
      sourceConfigPath,
      scope,
      ...(opts.workspaceDir ? { workspaceDir: path.resolve(opts.workspaceDir) } : {}),
      disabledInAgy: disableInAgy || existing?.disabledInAgy === true,
      previousDisabledValue,
      adoptedAt: existing?.adoptedAt ?? new Date().toISOString(),
      spec,
    };

    // Persist the ledger FIRST so we can always recover even if an error happens later
    if (legacyKey && legacyKey !== entryKey) {
      delete ledger.entries[legacyKey];
    }
    ledger.entries[entryKey] = entry;
    writeJsonAtomic(this.ledgerPath, ledger);

    if (disableInAgy && rawServer.disabled !== true) {
      const updatedConfig: RawAgyMcpConfig = {
        ...agyCfg,
        mcpServers: {
          ...servers,
          [serverName]: {
            ...rawServer,
            disabled: true,
          },
        },
      };
      writeJsonAtomic(sourceConfigPath, updatedConfig);
    }

    return {
      entry,
      alreadyAdopted: existing !== undefined,
    };
  }

  /**
   * Release a single adopted server, restoring its original `disabled` state in
   * Antigravity's `mcp_config.json` and removing it from the Handoff Ledger only
   * when restoration succeeds (or the target config/server is already absent).
   */
  release(serverName: string, opts: { workspaceDir?: string } = {}): RestoreEntryOutcome {
    const ledger = this.readLedger();
    const canonicalWs = opts.workspaceDir ? canonicalizePath(opts.workspaceDir) : undefined;
    const matches = Object.entries(ledger.entries).filter(([, entry]) => {
      if (entry.serverName !== serverName) return false;
      if (canonicalWs) {
        return (
          entry.scope === 'workspace' &&
          entry.workspaceDir !== undefined &&
          canonicalizePath(entry.workspaceDir) === canonicalWs
        );
      }
      return true;
    });

    if (matches.length === 0) {
      return {
        serverName,
        sourceConfigPath: '',
        status: 'server-missing',
        message: `Server '${serverName}' is not present in the Handoff Ledger.`,
      };
    }

    if (matches.length > 1) {
      const paths = matches.map(([, e]) => e.sourceConfigPath).join(', ');
      return {
        serverName,
        sourceConfigPath: '',
        status: 'error',
        message: `Multiple adopted entries match '${serverName}' (${paths}). Pass --workspace <path> to disambiguate.`,
      };
    }

    const [entryKey, entry] = matches[0]!;
    const outcome = this.restoreEntryInConfig(entry);
    if (outcome.status !== 'error') {
      delete ledger.entries[entryKey];
      writeJsonAtomic(this.ledgerPath, ledger);
    }
    return outcome;
  }

  /**
   * Restore all handed-off servers recorded in the Handoff Ledger back to their
   * pre-handoff Antigravity `mcp_config.json` state and clear restored entries.
   */
  restoreAll(): RestoreEntryOutcome[] {
    const ledger = this.readLedger();
    const outcomes: RestoreEntryOutcome[] = [];

    for (const [entryKey, entry] of Object.entries(ledger.entries)) {
      const outcome = this.restoreEntryInConfig(entry);
      outcomes.push(outcome);
      if (outcome.status !== 'error') {
        delete ledger.entries[entryKey];
      }
    }

    writeJsonAtomic(this.ledgerPath, ledger);
    return outcomes;
  }

  private restoreEntryInConfig(entry: HandoffEntry): RestoreEntryOutcome {
    if (!entry.disabledInAgy) {
      return {
        serverName: entry.serverName,
        sourceConfigPath: entry.sourceConfigPath,
        status: 'not-disabled',
      };
    }

    if (!fs.existsSync(entry.sourceConfigPath)) {
      return {
        serverName: entry.serverName,
        sourceConfigPath: entry.sourceConfigPath,
        status: 'config-missing',
        message: `Original config file no longer exists: ${entry.sourceConfigPath}`,
      };
    }

    try {
      const agyCfg = readAgyMcpConfig(entry.sourceConfigPath);
      const servers = agyCfg.mcpServers;
      if (!servers || !servers[entry.serverName]) {
        return {
          serverName: entry.serverName,
          sourceConfigPath: entry.sourceConfigPath,
          status: 'server-missing',
          message: `Server '${entry.serverName}' was already removed from ${entry.sourceConfigPath}`,
        };
      }

      const cloned = { ...servers[entry.serverName]! };
      if (entry.previousDisabledValue === null) {
        delete cloned.disabled;
      } else {
        cloned.disabled = entry.previousDisabledValue;
      }

      const updatedConfig: RawAgyMcpConfig = {
        ...agyCfg,
        mcpServers: {
          ...servers,
          [entry.serverName]: cloned,
        },
      };
      writeJsonAtomic(entry.sourceConfigPath, updatedConfig);
      return {
        serverName: entry.serverName,
        sourceConfigPath: entry.sourceConfigPath,
        status: 'restored',
      };
    } catch (err) {
      return {
        serverName: entry.serverName,
        sourceConfigPath: entry.sourceConfigPath,
        status: 'error',
        message: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
