import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  parseToml,
  type HostMountMode,
  type OsSandboxBackend,
  type TomlTable,
} from '@nanocell/core';
import type { WorkspaceSyncMode } from '@nanocell/harness-runtime';
import { getNanonekoConfigPath, writeTextAtomic } from './defaults.js';
import { parseNanonekoToml } from './loader.js';
import type {
  NetworkPolicyMode,
  OsDistroChoice,
  PreApprovedMountConfig,
  StoredMcpServerSpec,
  ToolboxConfigEntry,
  UiLocaleChoice,
} from './schema.js';

export interface StoredLimitsDocument {
  perToolMemoryMiB?: number;
  quickJsMemoryMiB?: number;
  maxOutputBytes?: number;
  defaultTimeoutMs?: number;
  maxTimeoutMs?: number;
  tmpMaxMiB?: number;
  tmpMaxNodes?: number;
}

export interface StoredNetworkDocument {
  mode?: NetworkPolicyMode;
  allowDomains?: string[];
  denyDomains?: string[];
  allowCidrs?: string[];
  denyCidrs?: string[];
  proxyUrl?: string;
}

export interface StoredOsDocument {
  enabled?: boolean;
  backend?: OsSandboxBackend;
  distro?: OsDistroChoice;
  network?: boolean;
  persist?: boolean;
  memoryMiB?: number;
}

export interface StoredSecurityDocument {
  allowWorkspaceSecrets?: boolean;
  denySubpaths?: string[];
  hardDenyPaths?: string[];
}

export interface GlobalConfigDocument {
  workspaceSync?: WorkspaceSyncMode;
  ptc?: {
    allowOverlayCommit?: boolean;
  };
  ui?: {
    locale?: UiLocaleChoice;
  };
  os?: StoredOsDocument;
  network?: StoredNetworkDocument;
  limits?: StoredLimitsDocument;
  security?: StoredSecurityDocument;
  mounts: PreApprovedMountConfig[];
  skills: string[];
  trustedProjects: string[];
  toolboxes: Record<string, ToolboxConfigEntry>;
  mcpServers: Record<string, StoredMcpServerSpec>;
}

const BARE_TOML_KEY_RE = /^[A-Za-z0-9_-]+$/;

function formatTomlKey(key: string): string {
  return BARE_TOML_KEY_RE.test(key) ? key : JSON.stringify(key);
}

function formatTomlString(value: string): string {
  return JSON.stringify(value);
}

function formatTomlStringArray(values: readonly string[]): string {
  return `[${values.map((v) => formatTomlString(v)).join(', ')}]`;
}

function asTable(value: unknown): TomlTable | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as TomlTable;
  }
  return undefined;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

function asBool(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined;
}

function asPositiveNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

function asStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
}

function asStringRecord(value: unknown): Record<string, string> | undefined {
  const table = asTable(value);
  if (!table) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(table)) {
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
      out[k] = String(v);
    }
  }
  return out;
}

function parseRawMcpServersPreservingDisabled(
  rawMcp: TomlTable | undefined,
): Record<string, StoredMcpServerSpec> {
  const out: Record<string, StoredMcpServerSpec> = {};
  const serversTable = asTable(rawMcp?.servers) ?? rawMcp;
  if (!serversTable) return out;

  for (const [name, rawEntry] of Object.entries(serversTable)) {
    const entry = asTable(rawEntry);
    if (!entry) continue;

    const disabled = asBool(entry.disabled);
    const url = asString(entry.url) ?? asString(entry.server_url) ?? asString(entry.serverUrl);
    const command = asString(entry.command);
    const description = asString(entry.description);
    const enabledTools = asStringArray(entry.enabled_tools ?? entry.enabledTools);
    const disabledTools = asStringArray(entry.disabled_tools ?? entry.disabledTools);
    const timeoutSeconds = asPositiveNumber(entry.timeout_seconds ?? entry.timeoutSeconds);

    if (url) {
      out[name] = {
        type: 'http',
        url,
        ...(asStringRecord(entry.headers) ? { headers: asStringRecord(entry.headers) } : {}),
        ...(description ? { description } : {}),
        ...(enabledTools ? { enabledTools } : {}),
        ...(disabledTools ? { disabledTools } : {}),
        ...(timeoutSeconds !== undefined ? { timeoutSeconds } : {}),
        ...(disabled !== undefined ? { disabled } : {}),
      };
      continue;
    }

    if (command) {
      const cwd = asString(entry.cwd);
      const args = asStringArray(entry.args);
      const env = asStringRecord(entry.env);
      out[name] = {
        type: 'stdio',
        command,
        ...(args ? { args } : {}),
        ...(env ? { env } : {}),
        ...(cwd ? { cwd } : {}),
        ...(description ? { description } : {}),
        ...(enabledTools ? { enabledTools } : {}),
        ...(disabledTools ? { disabledTools } : {}),
        ...(timeoutSeconds !== undefined ? { timeoutSeconds } : {}),
        ...(disabled !== undefined ? { disabled } : {}),
      };
    }
  }
  return out;
}

export function createEmptyGlobalConfigDocument(): GlobalConfigDocument {
  return {
    mounts: [],
    skills: [],
    trustedProjects: [],
    toolboxes: {},
    mcpServers: {},
  };
}

/**
 * Parse a global `~/.config/nanoneko/config.toml` into an editable document structure
 * while preserving raw relative/tilde paths and disabled `[mcp.servers.*]` entries.
 */
export function parseGlobalConfigDocument(tomlText: string): GlobalConfigDocument {
  // Validate with the canonical loader parser first so invalid enum values fail early.
  parseNanonekoToml(tomlText);

  const raw = parseToml(tomlText);
  const doc = createEmptyGlobalConfigDocument();

  const workspaceSync = asString(raw.workspace_sync ?? raw.workspaceSync);
  if (workspaceSync === 'auto-commit' || workspaceSync === 'staged-cow') {
    doc.workspaceSync = workspaceSync;
  }

  const ptcTable = asTable(raw.ptc);
  if (ptcTable) {
    const allowOverlayCommit = asBool(ptcTable.allow_overlay_commit ?? ptcTable.allowOverlayCommit);
    if (allowOverlayCommit !== undefined) {
      doc.ptc = { allowOverlayCommit };
    }
  }

  const uiTable = asTable(raw.ui);
  if (uiTable) {
    const locale = asString(uiTable.locale);
    if (locale === 'auto' || locale === 'en-US' || locale === 'zh-CN') {
      doc.ui = { locale };
    }
  }

  if (typeof raw.os === 'boolean') {
    doc.os = { enabled: raw.os };
  } else {
    const osTable = asTable(raw.os);
    if (osTable) {
      const osDoc: StoredOsDocument = {};
      const enabled = asBool(osTable.enabled);
      const backend = asString(osTable.backend);
      const distro = asString(osTable.distro);
      const network = asBool(osTable.network);
      const persist = asBool(osTable.persist);
      const memoryMiB = asPositiveNumber(osTable.memory_mib ?? osTable.memoryMiB);
      if (enabled !== undefined) osDoc.enabled = enabled;
      if (backend === 'auto' || backend === 'native' || backend === 'wasm-os') {
        osDoc.backend = backend;
      }
      if (distro === 'debian' || distro === 'alpine' || distro === 'busybox') {
        osDoc.distro = distro;
      }
      if (network !== undefined) osDoc.network = network;
      if (persist !== undefined) osDoc.persist = persist;
      if (memoryMiB !== undefined) osDoc.memoryMiB = Math.round(memoryMiB);
      if (Object.keys(osDoc).length > 0) doc.os = osDoc;
    }
  }

  const netTable = asTable(raw.network);
  if (netTable) {
    const netDoc: StoredNetworkDocument = {};
    const mode = asString(netTable.mode);
    if (mode === 'allow' || mode === 'ask' || mode === 'bypass' || mode === 'deny') {
      netDoc.mode = mode;
    }
    const allowDomains = asStringArray(netTable.allow_domains ?? netTable.allowDomains);
    const denyDomains = asStringArray(netTable.deny_domains ?? netTable.denyDomains);
    const allowCidrs = asStringArray(netTable.allow_cidrs ?? netTable.allowCidrs);
    const denyCidrs = asStringArray(netTable.deny_cidrs ?? netTable.denyCidrs);
    const proxyUrl = asString(netTable.proxy_url ?? netTable.proxyUrl);
    if (allowDomains !== undefined) netDoc.allowDomains = allowDomains;
    if (denyDomains !== undefined) netDoc.denyDomains = denyDomains;
    if (allowCidrs !== undefined) netDoc.allowCidrs = allowCidrs;
    if (denyCidrs !== undefined) netDoc.denyCidrs = denyCidrs;
    if (proxyUrl !== undefined) netDoc.proxyUrl = proxyUrl;
    if (Object.keys(netDoc).length > 0) doc.network = netDoc;
  }

  const limitsTable = asTable(raw.limits);
  if (limitsTable) {
    const limitsDoc: StoredLimitsDocument = {};
    const perTool = asPositiveNumber(
      limitsTable.per_tool_memory_mib ?? limitsTable.perToolMemoryMiB,
    );
    const qjs = asPositiveNumber(limitsTable.quickjs_memory_mib ?? limitsTable.quickJsMemoryMiB);
    const maxOutput = asPositiveNumber(limitsTable.max_output_bytes ?? limitsTable.maxOutputBytes);
    const defTimeout = asPositiveNumber(
      limitsTable.default_timeout_ms ?? limitsTable.defaultTimeoutMs,
    );
    const maxTimeout = asPositiveNumber(limitsTable.max_timeout_ms ?? limitsTable.maxTimeoutMs);
    const tmpMiB = asPositiveNumber(limitsTable.tmp_max_mib ?? limitsTable.tmpMaxMiB);
    const tmpNodes = asPositiveNumber(limitsTable.tmp_max_nodes ?? limitsTable.tmpMaxNodes);
    if (perTool !== undefined) limitsDoc.perToolMemoryMiB = Math.round(perTool);
    if (qjs !== undefined) limitsDoc.quickJsMemoryMiB = Math.round(qjs);
    if (maxOutput !== undefined) limitsDoc.maxOutputBytes = Math.round(maxOutput);
    if (defTimeout !== undefined) limitsDoc.defaultTimeoutMs = Math.round(defTimeout);
    if (maxTimeout !== undefined) limitsDoc.maxTimeoutMs = Math.round(maxTimeout);
    if (tmpMiB !== undefined) limitsDoc.tmpMaxMiB = Math.round(tmpMiB);
    if (tmpNodes !== undefined) limitsDoc.tmpMaxNodes = Math.round(tmpNodes);
    if (Object.keys(limitsDoc).length > 0) doc.limits = limitsDoc;
  }

  const secTable = asTable(raw.security);
  const allowWorkspaceSecrets = asBool(
    secTable?.allow_workspace_secrets ??
      secTable?.allowWorkspaceSecrets ??
      raw.allow_workspace_secrets,
  );
  const denySubpaths = asStringArray(secTable?.deny_subpaths ?? secTable?.denySubpaths);
  const hardDenyPaths = asStringArray(secTable?.hard_deny_paths ?? secTable?.hardDenyPaths);
  if (
    allowWorkspaceSecrets !== undefined ||
    denySubpaths !== undefined ||
    hardDenyPaths !== undefined
  ) {
    doc.security = {
      ...(allowWorkspaceSecrets !== undefined ? { allowWorkspaceSecrets } : {}),
      ...(denySubpaths !== undefined ? { denySubpaths } : {}),
      ...(hardDenyPaths !== undefined ? { hardDenyPaths } : {}),
    };
  }

  if (Array.isArray(raw.mounts)) {
    for (const item of raw.mounts) {
      const t = asTable(item);
      if (!t) continue;
      const hostDir = asString(t.host_dir ?? t.hostDir ?? t.path);
      if (!hostDir) continue;
      const rawMode = asString(t.mode);
      const mode: HostMountMode = rawMode === 'cow' ? 'cow' : 'ro';
      const subDeny = asStringArray(t.deny_subpaths ?? t.denySubpaths);
      doc.mounts.push({
        hostDir,
        mode,
        ...(subDeny && subDeny.length > 0 ? { denySubpaths: subDeny } : {}),
      });
    }
  }

  doc.skills = asStringArray(raw.skills) ?? [];
  doc.trustedProjects = asStringArray(raw.trusted_projects ?? raw.trustedProjects) ?? [];

  const rawToolboxes = asTable(raw.toolboxes);
  if (rawToolboxes) {
    for (const [id, rawEntry] of Object.entries(rawToolboxes)) {
      const entry = asTable(rawEntry);
      if (!entry) continue;
      doc.toolboxes[id] = {
        enabled: asBool(entry.enabled) === true,
        source: asString(entry.source) ?? `@nanocell/toolbox-${id}`,
        ...(asString(entry.preset) ? { preset: asString(entry.preset) } : {}),
        ...(asStringArray(entry.commands) ? { commands: asStringArray(entry.commands) } : {}),
        ...(asStringArray(entry.include) ? { include: asStringArray(entry.include) } : {}),
        ...(asStringArray(entry.exclude) ? { exclude: asStringArray(entry.exclude) } : {}),
      };
    }
  }

  doc.mcpServers = parseRawMcpServersPreservingDisabled(asTable(raw.mcp));
  return doc;
}

/**
 * Read global `config.toml` into a mutable {@link GlobalConfigDocument}.
 * Returns an empty document when the file does not exist yet.
 */
export function readGlobalConfigDocument(
  opts: { configPath?: string; env?: NodeJS.ProcessEnv; homeDir?: string } = {},
): {
  readonly configPath: string;
  readonly exists: boolean;
  readonly document: GlobalConfigDocument;
} {
  const env = opts.env ?? process.env;
  const homeDir = opts.homeDir ?? os.homedir();
  const configPath = path.resolve(opts.configPath ?? getNanonekoConfigPath(env, homeDir));
  if (!fs.existsSync(configPath)) {
    return { configPath, exists: false, document: createEmptyGlobalConfigDocument() };
  }
  const text = fs.readFileSync(configPath, 'utf8');
  return {
    configPath,
    exists: true,
    document: parseGlobalConfigDocument(text),
  };
}

/**
 * Serialize a {@link GlobalConfigDocument} into canonical, deterministic TOML (UTF-8, LF).
 */
export function serializeGlobalConfigToml(doc: GlobalConfigDocument): string {
  const sections: string[] = [];

  const rootLines: string[] = [];
  if (doc.workspaceSync !== undefined) {
    rootLines.push(`workspace_sync = ${formatTomlString(doc.workspaceSync)}`);
  }
  if (doc.skills.length > 0) {
    rootLines.push(`skills = ${formatTomlStringArray(doc.skills)}`);
  }
  if (doc.trustedProjects.length > 0) {
    rootLines.push(`trusted_projects = ${formatTomlStringArray(doc.trustedProjects)}`);
  }
  if (rootLines.length > 0) {
    sections.push(rootLines.join('\n'));
  }

  if (doc.ptc?.allowOverlayCommit !== undefined) {
    sections.push(`[ptc]\nallow_overlay_commit = ${doc.ptc.allowOverlayCommit ? 'true' : 'false'}`);
  }

  if (doc.ui?.locale !== undefined) {
    sections.push(`[ui]\nlocale = ${formatTomlString(doc.ui.locale)}`);
  }

  if (doc.os) {
    const lines: string[] = [];
    if (doc.os.enabled !== undefined) lines.push(`enabled = ${doc.os.enabled ? 'true' : 'false'}`);
    if (doc.os.backend !== undefined) lines.push(`backend = ${formatTomlString(doc.os.backend)}`);
    if (doc.os.distro !== undefined) lines.push(`distro = ${formatTomlString(doc.os.distro)}`);
    if (doc.os.network !== undefined) lines.push(`network = ${doc.os.network ? 'true' : 'false'}`);
    if (doc.os.persist !== undefined) lines.push(`persist = ${doc.os.persist ? 'true' : 'false'}`);
    if (doc.os.memoryMiB !== undefined) lines.push(`memory_mib = ${Math.round(doc.os.memoryMiB)}`);
    if (lines.length > 0) sections.push(`[os]\n${lines.join('\n')}`);
  }

  if (doc.network) {
    const lines: string[] = [];
    if (doc.network.mode !== undefined) {
      lines.push(`mode = ${formatTomlString(doc.network.mode)}`);
    }
    if (doc.network.allowDomains && doc.network.allowDomains.length > 0) {
      lines.push(`allow_domains = ${formatTomlStringArray(doc.network.allowDomains)}`);
    }
    if (doc.network.denyDomains && doc.network.denyDomains.length > 0) {
      lines.push(`deny_domains = ${formatTomlStringArray(doc.network.denyDomains)}`);
    }
    if (doc.network.allowCidrs && doc.network.allowCidrs.length > 0) {
      lines.push(`allow_cidrs = ${formatTomlStringArray(doc.network.allowCidrs)}`);
    }
    if (doc.network.denyCidrs && doc.network.denyCidrs.length > 0) {
      lines.push(`deny_cidrs = ${formatTomlStringArray(doc.network.denyCidrs)}`);
    }
    if (doc.network.proxyUrl !== undefined && doc.network.proxyUrl.trim().length > 0) {
      lines.push(`proxy_url = ${formatTomlString(doc.network.proxyUrl.trim())}`);
    }
    if (lines.length > 0) sections.push(`[network]\n${lines.join('\n')}`);
  }

  if (doc.limits) {
    const lines: string[] = [];
    if (doc.limits.perToolMemoryMiB !== undefined) {
      lines.push(`per_tool_memory_mib = ${Math.round(doc.limits.perToolMemoryMiB)}`);
    }
    if (doc.limits.quickJsMemoryMiB !== undefined) {
      lines.push(`quickjs_memory_mib = ${Math.round(doc.limits.quickJsMemoryMiB)}`);
    }
    if (doc.limits.maxOutputBytes !== undefined) {
      lines.push(`max_output_bytes = ${Math.round(doc.limits.maxOutputBytes)}`);
    }
    if (doc.limits.defaultTimeoutMs !== undefined) {
      lines.push(`default_timeout_ms = ${Math.round(doc.limits.defaultTimeoutMs)}`);
    }
    if (doc.limits.maxTimeoutMs !== undefined) {
      lines.push(`max_timeout_ms = ${Math.round(doc.limits.maxTimeoutMs)}`);
    }
    if (doc.limits.tmpMaxMiB !== undefined) {
      lines.push(`tmp_max_mib = ${Math.round(doc.limits.tmpMaxMiB)}`);
    }
    if (doc.limits.tmpMaxNodes !== undefined) {
      lines.push(`tmp_max_nodes = ${Math.round(doc.limits.tmpMaxNodes)}`);
    }
    if (lines.length > 0) sections.push(`[limits]\n${lines.join('\n')}`);
  }

  if (doc.security) {
    const lines: string[] = [];
    if (doc.security.allowWorkspaceSecrets !== undefined) {
      lines.push(
        `allow_workspace_secrets = ${doc.security.allowWorkspaceSecrets ? 'true' : 'false'}`,
      );
    }
    if (doc.security.denySubpaths && doc.security.denySubpaths.length > 0) {
      lines.push(`deny_subpaths = ${formatTomlStringArray(doc.security.denySubpaths)}`);
    }
    if (doc.security.hardDenyPaths && doc.security.hardDenyPaths.length > 0) {
      lines.push(`hard_deny_paths = ${formatTomlStringArray(doc.security.hardDenyPaths)}`);
    }
    if (lines.length > 0) sections.push(`[security]\n${lines.join('\n')}`);
  }

  for (const mount of doc.mounts) {
    const lines = [
      '[[mounts]]',
      `host_dir = ${formatTomlString(mount.hostDir)}`,
      `mode = ${formatTomlString(mount.mode)}`,
    ];
    if (mount.denySubpaths && mount.denySubpaths.length > 0) {
      lines.push(`deny_subpaths = ${formatTomlStringArray(mount.denySubpaths)}`);
    }
    sections.push(lines.join('\n'));
  }

  for (const id of Object.keys(doc.toolboxes).sort()) {
    const entry = doc.toolboxes[id]!;
    const lines = [
      `[toolboxes.${formatTomlKey(id)}]`,
      `enabled = ${entry.enabled ? 'true' : 'false'}`,
      `source = ${formatTomlString(entry.source)}`,
    ];
    if (entry.preset) {
      lines.push(`preset = ${formatTomlString(entry.preset)}`);
    }
    if (entry.commands && entry.commands.length > 0) {
      lines.push(`commands = ${formatTomlStringArray(entry.commands)}`);
    }
    if (entry.include && entry.include.length > 0) {
      lines.push(`include = ${formatTomlStringArray(entry.include)}`);
    }
    if (entry.exclude && entry.exclude.length > 0) {
      lines.push(`exclude = ${formatTomlStringArray(entry.exclude)}`);
    }
    sections.push(lines.join('\n'));
  }

  for (const name of Object.keys(doc.mcpServers).sort()) {
    const spec = doc.mcpServers[name]!;
    const key = formatTomlKey(name);
    const lines = [`[mcp.servers.${key}]`];
    if (spec.disabled === true) {
      lines.push('disabled = true');
    }
    if (spec.type === 'stdio') {
      lines.push(`command = ${formatTomlString(spec.command)}`);
      if (spec.args && spec.args.length > 0) {
        lines.push(`args = ${formatTomlStringArray(spec.args)}`);
      }
      if (spec.cwd) {
        lines.push(`cwd = ${formatTomlString(spec.cwd)}`);
      }
    } else {
      lines.push(`url = ${formatTomlString(spec.url)}`);
    }
    if (spec.description) {
      lines.push(`description = ${formatTomlString(spec.description)}`);
    }
    if (spec.enabledTools && spec.enabledTools.length > 0) {
      lines.push(`enabled_tools = ${formatTomlStringArray(spec.enabledTools)}`);
    }
    if (spec.disabledTools && spec.disabledTools.length > 0) {
      lines.push(`disabled_tools = ${formatTomlStringArray(spec.disabledTools)}`);
    }
    if (spec.timeoutSeconds !== undefined) {
      lines.push(`timeout_seconds = ${Math.round(spec.timeoutSeconds)}`);
    }
    if (spec.type === 'stdio' && spec.env && Object.keys(spec.env).length > 0) {
      lines.push('', `[mcp.servers.${key}.env]`);
      for (const envKey of Object.keys(spec.env).sort()) {
        lines.push(`${formatTomlKey(envKey)} = ${formatTomlString(spec.env[envKey]!)}`);
      }
    }
    if (spec.type === 'http' && spec.headers && Object.keys(spec.headers).length > 0) {
      lines.push('', `[mcp.servers.${key}.headers]`);
      for (const hdrKey of Object.keys(spec.headers).sort()) {
        lines.push(`${formatTomlKey(hdrKey)} = ${formatTomlString(spec.headers[hdrKey]!)}`);
      }
    }
    sections.push(lines.join('\n'));
  }

  const header = '# Nanoneko global configuration (managed by nanoneko-ctl & Sandbox Console)\n';
  if (sections.length === 0) {
    return header;
  }
  return `${header}\n${sections.join('\n\n')}\n`;
}

/**
 * Validate and atomically write a {@link GlobalConfigDocument} to `config.toml`.
 * Performs a round-trip TOML parse check before touching disk.
 */
export function writeGlobalConfigDocument(
  configPath: string,
  doc: GlobalConfigDocument,
): { readonly configPath: string; readonly toml: string } {
  const resolved = path.resolve(configPath);
  const toml = serializeGlobalConfigToml(doc);
  // Guarantee serialized TOML round-trips cleanly through the canonical loader parser.
  parseNanonekoToml(toml);
  writeTextAtomic(resolved, toml);
  return { configPath: resolved, toml };
}

/**
 * Atomically read-modify-write global `config.toml`.
 */
export function updateGlobalConfigDocument(
  mutator: (doc: GlobalConfigDocument) => void,
  opts: { configPath?: string; env?: NodeJS.ProcessEnv; homeDir?: string } = {},
): { readonly configPath: string; readonly document: GlobalConfigDocument } {
  const { configPath, document } = readGlobalConfigDocument(opts);
  mutator(document);
  writeGlobalConfigDocument(configPath, document);
  return { configPath, document };
}
