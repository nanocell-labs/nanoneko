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
import {
  DEFAULT_MAX_OUTPUT_BYTES,
  DEFAULT_PER_TOOL_MEMORY_BYTES,
  DEFAULT_QUICKJS_MEMORY_BYTES,
  DEFAULT_TIMEOUT_MS,
  DEFAULT_TMP_MAX_BYTES,
  DEFAULT_TMP_MAX_NODES,
  MAX_TIMEOUT_MS,
  canonicalizePath,
  expandHome,
  getNanonekoConfigPath,
} from './defaults.js';
import type {
  FederatedMcpServerSpec,
  NanonekoConfig,
  NetworkConfig,
  NetworkPolicyMode,
  OsDistroChoice,
  OsSandboxConfig,
  PreApprovedMountConfig,
  PtcConfig,
  ResourceLimitsConfig,
  ToolboxConfigEntry,
  UiConfig,
  UiLocaleChoice,
} from './schema.js';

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

function parseWorkspaceSync(value: unknown): WorkspaceSyncMode | undefined {
  const raw = asString(value);
  if (!raw) return undefined;
  if (raw === 'auto-commit' || raw === 'staged-cow') return raw;
  throw new Error(`Invalid workspace_sync '${raw}' (expected 'auto-commit' or 'staged-cow')`);
}

function parseNetworkMode(value: unknown): NetworkPolicyMode | undefined {
  const raw = asString(value);
  if (!raw) return undefined;
  if (raw === 'allow' || raw === 'ask' || raw === 'bypass' || raw === 'deny') return raw;
  throw new Error(`Invalid network.mode '${raw}' (expected 'allow' | 'ask' | 'bypass' | 'deny')`);
}

function parseOsBackend(value: unknown): OsSandboxBackend | undefined {
  const raw = asString(value);
  if (!raw) return undefined;
  if (raw === 'auto' || raw === 'native' || raw === 'wasm-os') return raw;
  throw new Error(`Invalid os.backend '${raw}' (expected 'auto' | 'native' | 'wasm-os')`);
}

function parseOsDistro(value: unknown): OsDistroChoice | undefined {
  const raw = asString(value);
  if (!raw) return undefined;
  if (raw === 'debian' || raw === 'alpine' || raw === 'busybox') return raw;
  throw new Error(`Invalid os.distro '${raw}' (expected 'debian' | 'alpine' | 'busybox')`);
}

function parseUiLocale(value: unknown): UiLocaleChoice | undefined {
  const raw = asString(value);
  if (!raw) return undefined;
  if (raw === 'auto' || raw === 'en-US' || raw === 'zh-CN') return raw;
  throw new Error(`Invalid ui.locale '${raw}' (expected 'auto' | 'en-US' | 'zh-CN')`);
}

function parseHostMountMode(value: unknown, fallback: HostMountMode = 'ro'): HostMountMode {
  const raw = asString(value);
  if (!raw) return fallback;
  if (raw === 'ro' || raw === 'cow') return raw;
  throw new Error(`Invalid mount mode '${raw}' (expected 'ro' or 'cow')`);
}

function parseMcpServers(
  rawMcp: TomlTable | undefined,
  baseDir: string,
  homeDir: string,
): Record<string, FederatedMcpServerSpec> {
  const out: Record<string, FederatedMcpServerSpec> = {};
  const serversTable = asTable(rawMcp?.servers) ?? rawMcp;
  if (!serversTable) return out;

  for (const [name, rawEntry] of Object.entries(serversTable)) {
    const entry = asTable(rawEntry);
    if (!entry) continue;
    if (asBool(entry.disabled) === true) continue;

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
        headers: asStringRecord(entry.headers),
        description,
        enabledTools,
        disabledTools,
        timeoutSeconds,
      };
      continue;
    }

    if (command) {
      const rawCwd = asString(entry.cwd);
      const cwd = rawCwd ? path.resolve(baseDir, expandHome(rawCwd, homeDir)) : undefined;
      out[name] = {
        type: 'stdio',
        command,
        args: asStringArray(entry.args),
        env: asStringRecord(entry.env),
        cwd,
        description,
        enabledTools,
        disabledTools,
        timeoutSeconds,
      };
    }
  }
  return out;
}

function parseMounts(
  rawMounts: unknown,
  baseDir: string,
  homeDir: string,
): PreApprovedMountConfig[] {
  if (!Array.isArray(rawMounts)) return [];
  const out: PreApprovedMountConfig[] = [];
  for (const item of rawMounts) {
    const table = asTable(item);
    if (!table) continue;
    const rawHostDir = asString(table.host_dir ?? table.hostDir ?? table.path);
    if (!rawHostDir) continue;
    const hostDir = path.resolve(baseDir, expandHome(rawHostDir, homeDir));
    const mode = parseHostMountMode(table.mode, 'ro');
    const denySubpaths = asStringArray(table.deny_subpaths ?? table.denySubpaths);
    out.push({ hostDir, mode, denySubpaths });
  }
  return out;
}

function parseToolboxes(rawToolboxes: TomlTable | undefined): Record<string, ToolboxConfigEntry> {
  const out: Record<string, ToolboxConfigEntry> = {};
  if (!rawToolboxes) return out;
  for (const [key, rawEntry] of Object.entries(rawToolboxes)) {
    const entry = asTable(rawEntry);
    if (!entry) continue;
    out[key] = {
      enabled: asBool(entry.enabled) === true,
      source: asString(entry.source) ?? `@nanocell/toolbox-${key}`,
      preset: asString(entry.preset),
      commands: asStringArray(entry.commands),
      include: asStringArray(entry.include),
      exclude: asStringArray(entry.exclude),
    };
  }
  return out;
}

export function createDefaultConfig(): NanonekoConfig {
  return {
    workspaceSync: 'auto-commit',
    ptc: {
      allowOverlayCommit: false,
    },
    ui: {
      locale: 'auto',
    },
    os: {
      enabled: true,
      backend: 'auto',
    },
    network: {
      mode: 'allow',
      allowDomains: [],
      denyDomains: [],
      allowCidrs: [],
      denyCidrs: [],
    },
    limits: {
      perToolMemoryBytes: DEFAULT_PER_TOOL_MEMORY_BYTES,
      quickJsMemoryBytes: DEFAULT_QUICKJS_MEMORY_BYTES,
      maxOutputBytes: DEFAULT_MAX_OUTPUT_BYTES,
      defaultTimeoutMs: DEFAULT_TIMEOUT_MS,
      maxTimeoutMs: MAX_TIMEOUT_MS,
      tmpMaxBytes: DEFAULT_TMP_MAX_BYTES,
      tmpMaxNodes: DEFAULT_TMP_MAX_NODES,
    },
    allowWorkspaceSecrets: false,
    extraDenySubpaths: [],
    extraHardDenyHostPaths: [],
    preApprovedMounts: [],
    skills: [],
    toolboxes: {},
    mcpServers: {},
    trustedProjects: [],
    warnings: [],
  };
}

interface ParsedPartialConfig {
  workspaceSync?: WorkspaceSyncMode;
  ptc?: Partial<PtcConfig>;
  ui?: Partial<UiConfig>;
  os?: Partial<OsSandboxConfig>;
  network?: Partial<NetworkConfig>;
  limits?: Partial<ResourceLimitsConfig>;
  allowWorkspaceSecrets?: boolean;
  extraDenySubpaths: string[];
  extraHardDenyHostPaths: string[];
  preApprovedMounts: PreApprovedMountConfig[];
  skills: string[];
  toolboxes: Record<string, ToolboxConfigEntry>;
  mcpServers: Record<string, FederatedMcpServerSpec>;
  trustedProjects: string[];
}

export function parseNanonekoToml(
  tomlText: string,
  opts: { baseDir?: string; homeDir?: string } = {},
): ParsedPartialConfig {
  const homeDir = opts.homeDir ?? os.homedir();
  const baseDir = opts.baseDir ?? homeDir;
  const raw = parseToml(tomlText);

  const workspaceSync = parseWorkspaceSync(raw.workspace_sync ?? raw.workspaceSync);

  let ptcCfg: Partial<PtcConfig> | undefined;
  const ptcTable = asTable(raw.ptc);
  if (ptcTable) {
    const allowOverlayCommit = asBool(ptcTable.allow_overlay_commit ?? ptcTable.allowOverlayCommit);
    if (allowOverlayCommit !== undefined) {
      ptcCfg = { allowOverlayCommit };
    }
  }

  let uiCfg: Partial<UiConfig> | undefined;
  const uiTable = asTable(raw.ui);
  if (uiTable) {
    const locale = parseUiLocale(uiTable.locale);
    if (locale !== undefined) {
      uiCfg = { locale };
    }
  }

  let osCfg: Partial<OsSandboxConfig> | undefined;
  if (typeof raw.os === 'boolean') {
    osCfg = { enabled: raw.os };
  } else {
    const osTable = asTable(raw.os);
    if (osTable) {
      osCfg = {
        enabled: asBool(osTable.enabled),
        backend: parseOsBackend(osTable.backend),
        distro: parseOsDistro(osTable.distro),
        network: asBool(osTable.network),
        persist: asBool(osTable.persist),
        memoryMiB: asPositiveNumber(osTable.memory_mib ?? osTable.memoryMiB),
      };
    }
  }

  let networkCfg: Partial<NetworkConfig> | undefined;
  const netTable = asTable(raw.network);
  if (netTable) {
    networkCfg = {
      mode: parseNetworkMode(netTable.mode),
      allowDomains: asStringArray(netTable.allow_domains ?? netTable.allowDomains),
      denyDomains: asStringArray(netTable.deny_domains ?? netTable.denyDomains),
      allowCidrs: asStringArray(netTable.allow_cidrs ?? netTable.allowCidrs),
      denyCidrs: asStringArray(netTable.deny_cidrs ?? netTable.denyCidrs),
      proxyUrl: asString(netTable.proxy_url ?? netTable.proxyUrl),
    };
  }

  let limitsCfg: Partial<ResourceLimitsConfig> | undefined;
  const limitsTable = asTable(raw.limits);
  if (limitsTable) {
    const perToolMiB = asPositiveNumber(
      limitsTable.per_tool_memory_mib ?? limitsTable.perToolMemoryMiB,
    );
    const qjsMiB = asPositiveNumber(limitsTable.quickjs_memory_mib ?? limitsTable.quickJsMemoryMiB);
    const tmpMiB = asPositiveNumber(limitsTable.tmp_max_mib ?? limitsTable.tmpMaxMiB);
    const maxOutputBytes = asPositiveNumber(
      limitsTable.max_output_bytes ?? limitsTable.maxOutputBytes,
    );
    const defaultTimeoutMs = asPositiveNumber(
      limitsTable.default_timeout_ms ?? limitsTable.defaultTimeoutMs,
    );
    const maxTimeoutMs = asPositiveNumber(limitsTable.max_timeout_ms ?? limitsTable.maxTimeoutMs);
    const tmpMaxNodes = asPositiveNumber(limitsTable.tmp_max_nodes ?? limitsTable.tmpMaxNodes);
    limitsCfg = {
      ...(perToolMiB !== undefined
        ? { perToolMemoryBytes: Math.round(perToolMiB * 1024 * 1024) }
        : {}),
      ...(qjsMiB !== undefined ? { quickJsMemoryBytes: Math.round(qjsMiB * 1024 * 1024) } : {}),
      ...(tmpMiB !== undefined ? { tmpMaxBytes: Math.round(tmpMiB * 1024 * 1024) } : {}),
      ...(maxOutputBytes !== undefined ? { maxOutputBytes: Math.round(maxOutputBytes) } : {}),
      ...(defaultTimeoutMs !== undefined ? { defaultTimeoutMs: Math.round(defaultTimeoutMs) } : {}),
      ...(maxTimeoutMs !== undefined ? { maxTimeoutMs: Math.round(maxTimeoutMs) } : {}),
      ...(tmpMaxNodes !== undefined ? { tmpMaxNodes: Math.round(tmpMaxNodes) } : {}),
    };
  }

  const securityTable = asTable(raw.security);
  const allowWorkspaceSecrets = asBool(
    securityTable?.allow_workspace_secrets ??
      securityTable?.allowWorkspaceSecrets ??
      raw.allow_workspace_secrets,
  );
  const extraDenySubpaths =
    asStringArray(securityTable?.deny_subpaths ?? securityTable?.denySubpaths) ?? [];
  const extraHardDenyHostPaths = (
    asStringArray(securityTable?.hard_deny_paths ?? securityTable?.hardDenyPaths) ?? []
  ).map((p) => path.resolve(baseDir, expandHome(p, homeDir)));

  const preApprovedMounts = parseMounts(raw.mounts, baseDir, homeDir);
  const skills = (asStringArray(raw.skills) ?? []).map((p) =>
    path.resolve(baseDir, expandHome(p, homeDir)),
  );
  const toolboxes = parseToolboxes(asTable(raw.toolboxes));
  const mcpServers = parseMcpServers(asTable(raw.mcp), baseDir, homeDir);
  const trustedProjects = (asStringArray(raw.trusted_projects ?? raw.trustedProjects) ?? []).map(
    (p) => canonicalizePath(expandHome(p, homeDir)),
  );

  return {
    workspaceSync,
    ptc: ptcCfg,
    ui: uiCfg,
    os: osCfg,
    network: networkCfg,
    limits: limitsCfg,
    allowWorkspaceSecrets,
    extraDenySubpaths,
    extraHardDenyHostPaths,
    preApprovedMounts,
    skills,
    toolboxes,
    mcpServers,
    trustedProjects,
  };
}

function networkRestrictivenessRank(mode: NetworkPolicyMode): number {
  switch (mode) {
    case 'bypass':
      return 0;
    case 'allow':
      return 1;
    case 'ask':
      return 2;
    case 'deny':
      return 3;
  }
}

export interface LoadNanonekoConfigOptions {
  readonly configPath?: string;
  readonly workspaceDir?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly homeDir?: string;
}

/**
 * Load user global `~/.config/nanoneko/config.toml` and optionally layer a workspace's
 * `<workspace>/.agents/nanoneko.toml` with Workspace Trust enforcement.
 */
export function loadNanonekoConfig(opts: LoadNanonekoConfigOptions = {}): NanonekoConfig {
  const env = opts.env ?? process.env;
  const homeDir = opts.homeDir ?? os.homedir();
  const base = createDefaultConfig();
  const warnings: string[] = [];

  const resolvedUserPath = opts.configPath
    ? path.resolve(expandHome(opts.configPath, homeDir))
    : getNanonekoConfigPath(env, homeDir);

  let merged: NanonekoConfig = { ...base };

  if (fs.existsSync(resolvedUserPath) && fs.statSync(resolvedUserPath).isFile()) {
    const content = fs.readFileSync(resolvedUserPath, 'utf8');
    const parsed = parseNanonekoToml(content, {
      baseDir: path.dirname(resolvedUserPath),
      homeDir,
    });
    merged = {
      configPath: resolvedUserPath,
      workspaceSync: parsed.workspaceSync ?? merged.workspaceSync,
      ptc: {
        allowOverlayCommit: parsed.ptc?.allowOverlayCommit ?? merged.ptc.allowOverlayCommit,
      },
      ui: {
        locale: parsed.ui?.locale ?? merged.ui.locale,
      },
      os: {
        enabled: parsed.os?.enabled ?? merged.os.enabled,
        backend: parsed.os?.backend ?? merged.os.backend,
        distro: parsed.os?.distro ?? merged.os.distro,
        network: parsed.os?.network ?? merged.os.network,
        persist: parsed.os?.persist ?? merged.os.persist,
        memoryMiB: parsed.os?.memoryMiB ?? merged.os.memoryMiB,
      },
      network: {
        mode: parsed.network?.mode ?? merged.network.mode,
        allowDomains: parsed.network?.allowDomains ?? merged.network.allowDomains,
        denyDomains: parsed.network?.denyDomains ?? merged.network.denyDomains,
        allowCidrs: parsed.network?.allowCidrs ?? merged.network.allowCidrs,
        denyCidrs: parsed.network?.denyCidrs ?? merged.network.denyCidrs,
        proxyUrl: parsed.network?.proxyUrl ?? merged.network.proxyUrl,
      },
      limits: (() => {
        const maxTimeoutMs = Math.min(
          parsed.limits?.maxTimeoutMs ?? merged.limits.maxTimeoutMs,
          MAX_TIMEOUT_MS,
        );
        const defaultTimeoutMs = Math.min(
          parsed.limits?.defaultTimeoutMs ?? merged.limits.defaultTimeoutMs,
          maxTimeoutMs,
        );
        return {
          perToolMemoryBytes: parsed.limits?.perToolMemoryBytes ?? merged.limits.perToolMemoryBytes,
          quickJsMemoryBytes: parsed.limits?.quickJsMemoryBytes ?? merged.limits.quickJsMemoryBytes,
          maxOutputBytes: Math.min(
            parsed.limits?.maxOutputBytes ?? merged.limits.maxOutputBytes,
            DEFAULT_MAX_OUTPUT_BYTES,
          ),
          defaultTimeoutMs,
          maxTimeoutMs,
          tmpMaxBytes: parsed.limits?.tmpMaxBytes ?? merged.limits.tmpMaxBytes,
          tmpMaxNodes: parsed.limits?.tmpMaxNodes ?? merged.limits.tmpMaxNodes,
        };
      })(),
      allowWorkspaceSecrets: parsed.allowWorkspaceSecrets ?? merged.allowWorkspaceSecrets,
      extraDenySubpaths: parsed.extraDenySubpaths,
      extraHardDenyHostPaths: parsed.extraHardDenyHostPaths,
      preApprovedMounts: parsed.preApprovedMounts,
      skills: parsed.skills,
      toolboxes: parsed.toolboxes,
      mcpServers: parsed.mcpServers,
      trustedProjects: parsed.trustedProjects,
      warnings,
    };
  }

  if (opts.workspaceDir) {
    const projectConfigPath = path.join(
      path.resolve(opts.workspaceDir),
      '.agents',
      'nanoneko.toml',
    );
    if (fs.existsSync(projectConfigPath) && fs.statSync(projectConfigPath).isFile()) {
      const canonicalWs = canonicalizePath(opts.workspaceDir);
      const isTrusted =
        env.NANONEKO_TRUST_PROJECT_CONFIG === '1' ||
        merged.trustedProjects.some((p) => canonicalizePath(p) === canonicalWs);

      const projContent = fs.readFileSync(projectConfigPath, 'utf8');
      const proj = parseNanonekoToml(projContent, {
        baseDir: path.resolve(opts.workspaceDir),
        homeDir,
      });

      // Only allow untrusted project configs to tighten workspace sync (`auto-commit -> staged-cow`).
      let nextSync = merged.workspaceSync;
      if (proj.workspaceSync) {
        if (
          isTrusted ||
          proj.workspaceSync === 'staged-cow' ||
          merged.workspaceSync === 'auto-commit'
        ) {
          nextSync = proj.workspaceSync;
        } else {
          warnings.push(
            `Ignored project workspace_sync='${proj.workspaceSync}' from untrusted workspace '${canonicalWs}' because user config requires 'staged-cow'.`,
          );
        }
      }
      const nextDenySubpaths = Array.from(
        new Set([...merged.extraDenySubpaths, ...proj.extraDenySubpaths]),
      );
      const nextHardDeny = Array.from(
        new Set([...merged.extraHardDenyHostPaths, ...proj.extraHardDenyHostPaths]),
      );
      const nextDenyDomains = Array.from(
        new Set([...merged.network.denyDomains, ...(proj.network?.denyDomains ?? [])]),
      );
      const nextDenyCidrs = Array.from(
        new Set([...merged.network.denyCidrs, ...(proj.network?.denyCidrs ?? [])]),
      );

      let nextNetMode = merged.network.mode;
      if (proj.network?.mode) {
        if (
          isTrusted ||
          networkRestrictivenessRank(proj.network.mode) >=
            networkRestrictivenessRank(merged.network.mode)
        ) {
          nextNetMode = proj.network.mode;
        } else {
          warnings.push(
            `Ignored project network.mode='${proj.network.mode}' from untrusted workspace '${canonicalWs}' (add path to trusted_projects in ~/.config/nanoneko/config.toml to allow).`,
          );
        }
      }

      let nextAllowDomains = [...merged.network.allowDomains];
      let nextAllowCidrs = [...merged.network.allowCidrs];
      let nextProxyUrl = merged.network.proxyUrl;
      let nextAllowSecrets = merged.allowWorkspaceSecrets;
      let nextMounts = [...merged.preApprovedMounts];
      let nextSkills = [...merged.skills];
      let nextToolboxes = { ...merged.toolboxes };
      let nextMcpServers = { ...merged.mcpServers };

      if (isTrusted) {
        if (proj.network?.allowDomains) {
          nextAllowDomains = Array.from(
            new Set([...nextAllowDomains, ...proj.network.allowDomains]),
          );
        }
        if (proj.network?.allowCidrs) {
          nextAllowCidrs = Array.from(new Set([...nextAllowCidrs, ...proj.network.allowCidrs]));
        }
        if (proj.network?.proxyUrl) {
          nextProxyUrl = proj.network.proxyUrl;
        }
        if (proj.allowWorkspaceSecrets !== undefined) {
          nextAllowSecrets = proj.allowWorkspaceSecrets;
        }
        if (proj.preApprovedMounts.length > 0) {
          nextMounts = [...nextMounts, ...proj.preApprovedMounts];
        }
        if (proj.skills.length > 0) {
          nextSkills = Array.from(new Set([...nextSkills, ...proj.skills]));
        }
        if (Object.keys(proj.toolboxes).length > 0) {
          nextToolboxes = { ...nextToolboxes, ...proj.toolboxes };
        }
        if (Object.keys(proj.mcpServers).length > 0) {
          nextMcpServers = { ...nextMcpServers, ...proj.mcpServers };
        }
      } else {
        if (proj.preApprovedMounts.length > 0) {
          warnings.push(
            `Ignored ${proj.preApprovedMounts.length} host mount(s) from untrusted project config '${projectConfigPath}'.`,
          );
        }
        if (Object.keys(proj.mcpServers).length > 0) {
          warnings.push(
            `Ignored ${Object.keys(proj.mcpServers).length} federated MCP server(s) from untrusted project config '${projectConfigPath}'.`,
          );
        }
        if (proj.allowWorkspaceSecrets === true) {
          warnings.push(
            `Ignored allow_workspace_secrets=true from untrusted project config '${projectConfigPath}'.`,
          );
        }
        if (proj.skills.length > 0) {
          warnings.push(
            `Ignored ${proj.skills.length} skills mount(s) from untrusted project config '${projectConfigPath}'.`,
          );
        }
        if (Object.values(proj.toolboxes).some((t) => t.enabled)) {
          warnings.push(
            `Ignored optional toolbox declaration(s) from untrusted project config '${projectConfigPath}'.`,
          );
        }
      }

      let nextAllowOverlayCommit = merged.ptc.allowOverlayCommit;
      if (proj.ptc?.allowOverlayCommit === false) {
        nextAllowOverlayCommit = false;
      } else if (proj.ptc?.allowOverlayCommit === true) {
        if (isTrusted) {
          nextAllowOverlayCommit = true;
        } else {
          warnings.push(
            `Ignored ptc.allow_overlay_commit=true from untrusted project config '${projectConfigPath}'.`,
          );
        }
      }

      const nextOsEnabled =
        proj.os?.enabled === false
          ? false
          : isTrusted && proj.os?.enabled !== undefined
            ? proj.os.enabled
            : merged.os.enabled;

      const nextOs: OsSandboxConfig = {
        ...merged.os,
        enabled: nextOsEnabled,
        ...(isTrusted
          ? {
              ...(proj.os?.backend ? { backend: proj.os.backend } : {}),
              ...(proj.os?.distro ? { distro: proj.os.distro } : {}),
              ...(proj.os?.network !== undefined ? { network: proj.os.network } : {}),
              ...(proj.os?.persist !== undefined ? { persist: proj.os.persist } : {}),
              ...(proj.os?.memoryMiB !== undefined ? { memoryMiB: proj.os.memoryMiB } : {}),
            }
          : proj.os?.network === false
            ? { network: false }
            : {}),
      };

      const nextMaxTimeoutMs = proj.limits?.maxTimeoutMs
        ? Math.min(
            proj.limits.maxTimeoutMs,
            isTrusted ? MAX_TIMEOUT_MS : merged.limits.maxTimeoutMs,
          )
        : merged.limits.maxTimeoutMs;
      const rawDefaultTimeoutMs = proj.limits?.defaultTimeoutMs
        ? isTrusted
          ? proj.limits.defaultTimeoutMs
          : Math.min(proj.limits.defaultTimeoutMs, merged.limits.defaultTimeoutMs)
        : merged.limits.defaultTimeoutMs;

      const nextLimits: ResourceLimitsConfig = {
        perToolMemoryBytes:
          isTrusted && proj.limits?.perToolMemoryBytes
            ? proj.limits.perToolMemoryBytes
            : merged.limits.perToolMemoryBytes,
        quickJsMemoryBytes:
          isTrusted && proj.limits?.quickJsMemoryBytes
            ? proj.limits.quickJsMemoryBytes
            : merged.limits.quickJsMemoryBytes,
        maxOutputBytes: proj.limits?.maxOutputBytes
          ? Math.min(
              proj.limits.maxOutputBytes,
              isTrusted ? DEFAULT_MAX_OUTPUT_BYTES : merged.limits.maxOutputBytes,
            )
          : merged.limits.maxOutputBytes,
        defaultTimeoutMs: Math.min(rawDefaultTimeoutMs, nextMaxTimeoutMs),
        maxTimeoutMs: nextMaxTimeoutMs,
        tmpMaxBytes:
          isTrusted && proj.limits?.tmpMaxBytes
            ? proj.limits.tmpMaxBytes
            : merged.limits.tmpMaxBytes,
        tmpMaxNodes:
          isTrusted && proj.limits?.tmpMaxNodes
            ? proj.limits.tmpMaxNodes
            : merged.limits.tmpMaxNodes,
      };

      merged = {
        ...merged,
        workspaceSync: nextSync,
        ptc: {
          allowOverlayCommit: nextAllowOverlayCommit,
        },
        os: nextOs,
        network: {
          ...merged.network,
          mode: nextNetMode,
          allowDomains: nextAllowDomains,
          denyDomains: nextDenyDomains,
          allowCidrs: nextAllowCidrs,
          denyCidrs: nextDenyCidrs,
          proxyUrl: nextProxyUrl,
        },
        limits: nextLimits,
        allowWorkspaceSecrets: nextAllowSecrets,
        extraDenySubpaths: nextDenySubpaths,
        extraHardDenyHostPaths: nextHardDeny,
        preApprovedMounts: nextMounts,
        skills: nextSkills,
        toolboxes: nextToolboxes,
        mcpServers: nextMcpServers,
        warnings,
      };
    }
  }

  return merged;
}
