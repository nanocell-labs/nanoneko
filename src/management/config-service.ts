import type { OsSandboxBackend } from '@nanocell/core';
import type { WorkspaceSyncMode } from '@nanocell/harness-runtime';
import {
  DEFAULT_MAX_OUTPUT_BYTES,
  DEFAULT_PER_TOOL_MEMORY_BYTES,
  DEFAULT_QUICKJS_MEMORY_BYTES,
  DEFAULT_TIMEOUT_MS,
  DEFAULT_TMP_MAX_BYTES,
  DEFAULT_TMP_MAX_NODES,
  MAX_TIMEOUT_MS,
} from '../config/defaults.js';
import { loadNanonekoConfig } from '../config/loader.js';
import type {
  NanonekoConfig,
  NetworkPolicyMode,
  OsDistroChoice,
  UiLocaleChoice,
} from '../config/schema.js';
import {
  readGlobalConfigDocument,
  updateGlobalConfigDocument,
  type GlobalConfigDocument,
} from '../config/writer.js';

export type ConfigGroup = 'execution' | 'network' | 'os' | 'security' | 'ui';
export type ConfigValueType = 'enum' | 'boolean' | 'integer' | 'string' | 'string[]';

export interface ConfigKeySpec {
  readonly key: string;
  readonly group: ConfigGroup;
  readonly type: ConfigValueType;
  readonly description: string;
  readonly enumValues?: readonly string[];
  readonly min?: number;
  readonly max?: number;
  readonly defaultValue: unknown;
}

export const CONFIG_KEY_SPECS: readonly ConfigKeySpec[] = [
  // 1. Execution & PTC
  {
    key: 'workspace_sync',
    group: 'execution',
    type: 'enum',
    enumValues: ['auto-commit', 'staged-cow'],
    defaultValue: 'auto-commit',
    description: 'Default Workspace Copy-on-Write synchronization mode.',
  },
  {
    key: 'ptc.allow_overlay_commit',
    group: 'execution',
    type: 'boolean',
    defaultValue: false,
    description: 'Expose ptc.preset.commit and ptc.preset.discard to PTC scripts (default false).',
  },
  {
    key: 'limits.default_timeout_ms',
    group: 'execution',
    type: 'integer',
    min: 1000,
    max: MAX_TIMEOUT_MS,
    defaultValue: DEFAULT_TIMEOUT_MS,
    description: 'Default execution timeout in milliseconds.',
  },
  {
    key: 'limits.max_timeout_ms',
    group: 'execution',
    type: 'integer',
    min: 1000,
    max: MAX_TIMEOUT_MS,
    defaultValue: MAX_TIMEOUT_MS,
    description: 'Maximum allowed execution timeout in milliseconds.',
  },
  {
    key: 'limits.max_output_bytes',
    group: 'execution',
    type: 'integer',
    min: 4096,
    max: DEFAULT_MAX_OUTPUT_BYTES,
    defaultValue: DEFAULT_MAX_OUTPUT_BYTES,
    description: 'Maximum stdout/stderr bytes returned per tool call.',
  },
  {
    key: 'limits.per_tool_memory_mib',
    group: 'execution',
    type: 'integer',
    min: 16,
    max: 4096,
    defaultValue: Math.round(DEFAULT_PER_TOOL_MEMORY_BYTES / (1024 * 1024)),
    description: 'Per-WASI-component memory ceiling in MiB.',
  },
  {
    key: 'limits.quickjs_memory_mib',
    group: 'execution',
    type: 'integer',
    min: 8,
    max: 1024,
    defaultValue: Math.round(DEFAULT_QUICKJS_MEMORY_BYTES / (1024 * 1024)),
    description: 'QuickJS-NG heap ceiling in MiB.',
  },
  {
    key: 'limits.tmp_max_mib',
    group: 'execution',
    type: 'integer',
    min: 1,
    max: 2048,
    defaultValue: Math.round(DEFAULT_TMP_MAX_BYTES / (1024 * 1024)),
    description: 'Ephemeral /tmp quota size in MiB.',
  },
  {
    key: 'limits.tmp_max_nodes',
    group: 'execution',
    type: 'integer',
    min: 64,
    max: 65536,
    defaultValue: DEFAULT_TMP_MAX_NODES,
    description: 'Ephemeral /tmp maximum file/directory inode count.',
  },

  // 2. Network
  {
    key: 'network.mode',
    group: 'network',
    type: 'enum',
    enumValues: ['allow', 'ask', 'bypass', 'deny'],
    defaultValue: 'allow',
    description: 'Default outbound Network Policy Mode.',
  },
  {
    key: 'network.allow_domains',
    group: 'network',
    type: 'string[]',
    defaultValue: [],
    description: 'Outbound domain allowlist (used in ask mode or overrides).',
  },
  {
    key: 'network.deny_domains',
    group: 'network',
    type: 'string[]',
    defaultValue: [],
    description: 'Explicitly blocked outbound domains.',
  },
  {
    key: 'network.allow_cidrs',
    group: 'network',
    type: 'string[]',
    defaultValue: [],
    description: 'Explicitly allowed IP CIDR ranges.',
  },
  {
    key: 'network.deny_cidrs',
    group: 'network',
    type: 'string[]',
    defaultValue: [],
    description: 'Explicitly blocked IP CIDR ranges.',
  },
  {
    key: 'network.proxy_url',
    group: 'network',
    type: 'string',
    defaultValue: '',
    description: 'Optional HTTP/HTTPS outbound proxy URL.',
  },

  // 3. OS Sandbox
  {
    key: 'os.enabled',
    group: 'os',
    type: 'boolean',
    defaultValue: true,
    description: 'Enable lazy OS Sandbox fallback.',
  },
  {
    key: 'os.backend',
    group: 'os',
    type: 'enum',
    enumValues: ['auto', 'native', 'wasm-os'],
    defaultValue: 'auto',
    description: 'Preferred OS Sandbox backend selection.',
  },
  {
    key: 'os.distro',
    group: 'os',
    type: 'enum',
    enumValues: ['debian', 'alpine', 'busybox'],
    defaultValue: '',
    description: 'Optional Wasm-Linux distribution image override.',
  },
  {
    key: 'os.network',
    group: 'os',
    type: 'boolean',
    defaultValue: true,
    description: 'Allow OS Sandbox guest networking when session Network Policy permits it.',
  },
  {
    key: 'os.persist',
    group: 'os',
    type: 'boolean',
    defaultValue: false,
    description: 'Persist OS Sandbox rootfs state across restarts.',
  },
  {
    key: 'os.memory_mib',
    group: 'os',
    type: 'integer',
    min: 64,
    max: 16384,
    defaultValue: 512,
    description: 'Optional OS Sandbox guest memory size in MiB.',
  },

  // 4. Security & Trust
  {
    key: 'security.allow_workspace_secrets',
    group: 'security',
    type: 'boolean',
    defaultValue: false,
    description: 'Allow reading workspace .env / *.pem / *.key secret files (default false).',
  },
  {
    key: 'security.deny_subpaths',
    group: 'security',
    type: 'string[]',
    defaultValue: [],
    description: 'Additional workspace-relative subpaths always denied inside the sandbox.',
  },
  {
    key: 'security.hard_deny_paths',
    group: 'security',
    type: 'string[]',
    defaultValue: [],
    description: 'Additional host paths permanently hard-denied from mounting.',
  },
  {
    key: 'trusted_projects',
    group: 'security',
    type: 'string[]',
    defaultValue: [],
    description:
      'Absolute workspace directories trusted to load privileged .agents/nanoneko.toml settings.',
  },

  // 5. UI / Locale
  {
    key: 'ui.locale',
    group: 'ui',
    type: 'enum',
    enumValues: ['auto', 'en-US', 'zh-CN'],
    defaultValue: 'auto',
    description: 'Sandbox Console UI language preference.',
  },
];

const SPEC_BY_KEY = new Map<string, ConfigKeySpec>(CONFIG_KEY_SPECS.map((s) => [s.key, s]));

export interface ConfigServiceOptions {
  readonly configPath?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly homeDir?: string;
}

export interface ConfigEntryView {
  readonly key: string;
  readonly group: ConfigGroup;
  readonly type: ConfigValueType;
  readonly value: unknown;
  readonly isOverridden: boolean;
  readonly defaultValue: unknown;
  readonly enumValues?: readonly string[];
  readonly min?: number;
  readonly max?: number;
  readonly description: string;
}

export interface ConfigSnapshotView {
  readonly configPath: string;
  readonly configExists: boolean;
  readonly entries: readonly ConfigEntryView[];
  readonly values: Readonly<Record<string, unknown>>;
  readonly effective: NanonekoConfig;
}

function getSpecOrThrow(key: string): ConfigKeySpec {
  const spec = SPEC_BY_KEY.get(key);
  if (!spec) {
    throw new Error(
      `Unknown config key '${key}'. Run \`nanoneko-ctl config list\` to view supported keys.`,
    );
  }
  return spec;
}

function parseCoercedValue(spec: ConfigKeySpec, raw: unknown): unknown {
  if (spec.type === 'boolean') {
    if (typeof raw === 'boolean') return raw;
    if (typeof raw === 'string') {
      const lower = raw.trim().toLowerCase();
      if (lower === 'true' || lower === '1' || lower === 'yes' || lower === 'on') return true;
      if (lower === 'false' || lower === '0' || lower === 'no' || lower === 'off') return false;
    }
    throw new Error(`Invalid boolean value for '${spec.key}': expected true or false`);
  }

  if (spec.type === 'integer') {
    const num =
      typeof raw === 'number'
        ? raw
        : typeof raw === 'string' && raw.trim() !== ''
          ? Number(raw.trim())
          : Number.NaN;
    if (!Number.isFinite(num) || !Number.isInteger(num)) {
      throw new Error(`Invalid integer value for '${spec.key}': '${String(raw)}'`);
    }
    if (spec.min !== undefined && num < spec.min) {
      throw new Error(`Value for '${spec.key}' must be >= ${spec.min} (got ${num})`);
    }
    if (spec.max !== undefined && num > spec.max) {
      throw new Error(`Value for '${spec.key}' must be <= ${spec.max} (got ${num})`);
    }
    return num;
  }

  if (spec.type === 'enum') {
    const val = typeof raw === 'string' ? raw.trim() : '';
    if (!val && spec.key === 'os.distro') {
      return undefined;
    }
    if (!spec.enumValues?.includes(val)) {
      throw new Error(
        `Invalid value '${val}' for '${spec.key}' (expected: ${spec.enumValues?.join(' | ')})`,
      );
    }
    return val;
  }

  if (spec.type === 'string') {
    const val = typeof raw === 'string' ? raw.trim() : '';
    if (!val) return undefined;
    if (spec.key === 'network.proxy_url') {
      let parsed: URL;
      try {
        parsed = new URL(val);
      } catch {
        throw new Error(`Invalid URL for '${spec.key}': '${val}'`);
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error(`Invalid protocol for '${spec.key}' (expected http:// or https://)`);
      }
    }
    return val;
  }

  if (spec.type === 'string[]') {
    if (Array.isArray(raw)) {
      return Array.from(
        new Set(
          raw
            .filter((item): item is string => typeof item === 'string')
            .map((item) => item.trim())
            .filter(Boolean),
        ),
      );
    }
    if (typeof raw === 'string') {
      const trimmed = raw.trim();
      if (!trimmed || trimmed === '[]') return [];
      if (trimmed.startsWith('[')) {
        let parsed: unknown;
        try {
          parsed = JSON.parse(trimmed);
        } catch {
          throw new Error(`Invalid JSON array for '${spec.key}': ${trimmed}`);
        }
        if (!Array.isArray(parsed)) {
          throw new Error(`Expected JSON string array for '${spec.key}'`);
        }
        return Array.from(
          new Set(
            parsed
              .filter((item): item is string => typeof item === 'string')
              .map((item) => item.trim())
              .filter(Boolean),
          ),
        );
      }
      return Array.from(
        new Set(
          trimmed
            .split(/[\n,]/)
            .map((s) => s.trim())
            .filter(Boolean),
        ),
      );
    }
    throw new Error(`Expected string array or comma-separated list for '${spec.key}'`);
  }

  return raw;
}

function readStoredValue(doc: GlobalConfigDocument, key: string): unknown {
  switch (key) {
    case 'workspace_sync':
      return doc.workspaceSync;
    case 'ptc.allow_overlay_commit':
      return doc.ptc?.allowOverlayCommit;
    case 'limits.default_timeout_ms':
      return doc.limits?.defaultTimeoutMs;
    case 'limits.max_timeout_ms':
      return doc.limits?.maxTimeoutMs;
    case 'limits.max_output_bytes':
      return doc.limits?.maxOutputBytes;
    case 'limits.per_tool_memory_mib':
      return doc.limits?.perToolMemoryMiB;
    case 'limits.quickjs_memory_mib':
      return doc.limits?.quickJsMemoryMiB;
    case 'limits.tmp_max_mib':
      return doc.limits?.tmpMaxMiB;
    case 'limits.tmp_max_nodes':
      return doc.limits?.tmpMaxNodes;
    case 'network.mode':
      return doc.network?.mode;
    case 'network.allow_domains':
      return doc.network?.allowDomains;
    case 'network.deny_domains':
      return doc.network?.denyDomains;
    case 'network.allow_cidrs':
      return doc.network?.allowCidrs;
    case 'network.deny_cidrs':
      return doc.network?.denyCidrs;
    case 'network.proxy_url':
      return doc.network?.proxyUrl;
    case 'os.enabled':
      return doc.os?.enabled;
    case 'os.backend':
      return doc.os?.backend;
    case 'os.distro':
      return doc.os?.distro;
    case 'os.network':
      return doc.os?.network;
    case 'os.persist':
      return doc.os?.persist;
    case 'os.memory_mib':
      return doc.os?.memoryMiB;
    case 'security.allow_workspace_secrets':
      return doc.security?.allowWorkspaceSecrets;
    case 'security.deny_subpaths':
      return doc.security?.denySubpaths;
    case 'security.hard_deny_paths':
      return doc.security?.hardDenyPaths;
    case 'trusted_projects':
      return doc.trustedProjects.length > 0 ? doc.trustedProjects : undefined;
    case 'ui.locale':
      return doc.ui?.locale;
    default:
      return undefined;
  }
}

function readEffectiveValue(cfg: NanonekoConfig, key: string): unknown {
  switch (key) {
    case 'workspace_sync':
      return cfg.workspaceSync;
    case 'ptc.allow_overlay_commit':
      return cfg.ptc.allowOverlayCommit;
    case 'limits.default_timeout_ms':
      return cfg.limits.defaultTimeoutMs;
    case 'limits.max_timeout_ms':
      return cfg.limits.maxTimeoutMs;
    case 'limits.max_output_bytes':
      return cfg.limits.maxOutputBytes;
    case 'limits.per_tool_memory_mib':
      return Math.round(cfg.limits.perToolMemoryBytes / (1024 * 1024));
    case 'limits.quickjs_memory_mib':
      return Math.round(cfg.limits.quickJsMemoryBytes / (1024 * 1024));
    case 'limits.tmp_max_mib':
      return Math.round(cfg.limits.tmpMaxBytes / (1024 * 1024));
    case 'limits.tmp_max_nodes':
      return cfg.limits.tmpMaxNodes;
    case 'network.mode':
      return cfg.network.mode;
    case 'network.allow_domains':
      return [...cfg.network.allowDomains];
    case 'network.deny_domains':
      return [...cfg.network.denyDomains];
    case 'network.allow_cidrs':
      return [...cfg.network.allowCidrs];
    case 'network.deny_cidrs':
      return [...cfg.network.denyCidrs];
    case 'network.proxy_url':
      return cfg.network.proxyUrl ?? '';
    case 'os.enabled':
      return cfg.os.enabled;
    case 'os.backend':
      return cfg.os.backend;
    case 'os.distro':
      return cfg.os.distro ?? '';
    case 'os.network':
      return cfg.os.network ?? true;
    case 'os.persist':
      return cfg.os.persist ?? false;
    case 'os.memory_mib':
      return cfg.os.memoryMiB ?? 512;
    case 'security.allow_workspace_secrets':
      return cfg.allowWorkspaceSecrets;
    case 'security.deny_subpaths':
      return [...cfg.extraDenySubpaths];
    case 'security.hard_deny_paths':
      return [...cfg.extraHardDenyHostPaths];
    case 'trusted_projects':
      return [...cfg.trustedProjects];
    case 'ui.locale':
      return cfg.ui.locale;
    default:
      return undefined;
  }
}

function assignStoredValue(doc: GlobalConfigDocument, key: string, value: unknown): void {
  switch (key) {
    case 'workspace_sync':
      doc.workspaceSync = value as WorkspaceSyncMode | undefined;
      return;
    case 'ptc.allow_overlay_commit':
      if (value === undefined) {
        doc.ptc = undefined;
      } else {
        doc.ptc = { ...doc.ptc, allowOverlayCommit: value as boolean };
      }
      return;
    case 'limits.default_timeout_ms':
      doc.limits = { ...doc.limits, defaultTimeoutMs: value as number | undefined };
      return;
    case 'limits.max_timeout_ms':
      doc.limits = { ...doc.limits, maxTimeoutMs: value as number | undefined };
      return;
    case 'limits.max_output_bytes':
      doc.limits = { ...doc.limits, maxOutputBytes: value as number | undefined };
      return;
    case 'limits.per_tool_memory_mib':
      doc.limits = { ...doc.limits, perToolMemoryMiB: value as number | undefined };
      return;
    case 'limits.quickjs_memory_mib':
      doc.limits = { ...doc.limits, quickJsMemoryMiB: value as number | undefined };
      return;
    case 'limits.tmp_max_mib':
      doc.limits = { ...doc.limits, tmpMaxMiB: value as number | undefined };
      return;
    case 'limits.tmp_max_nodes':
      doc.limits = { ...doc.limits, tmpMaxNodes: value as number | undefined };
      return;
    case 'network.mode':
      doc.network = { ...doc.network, mode: value as NetworkPolicyMode | undefined };
      return;
    case 'network.allow_domains':
      doc.network = {
        ...doc.network,
        allowDomains: value && (value as string[]).length > 0 ? (value as string[]) : undefined,
      };
      return;
    case 'network.deny_domains':
      doc.network = {
        ...doc.network,
        denyDomains: value && (value as string[]).length > 0 ? (value as string[]) : undefined,
      };
      return;
    case 'network.allow_cidrs':
      doc.network = {
        ...doc.network,
        allowCidrs: value && (value as string[]).length > 0 ? (value as string[]) : undefined,
      };
      return;
    case 'network.deny_cidrs':
      doc.network = {
        ...doc.network,
        denyCidrs: value && (value as string[]).length > 0 ? (value as string[]) : undefined,
      };
      return;
    case 'network.proxy_url':
      doc.network = { ...doc.network, proxyUrl: value as string | undefined };
      return;
    case 'os.enabled':
      doc.os = { ...doc.os, enabled: value as boolean | undefined };
      return;
    case 'os.backend':
      doc.os = { ...doc.os, backend: value as OsSandboxBackend | undefined };
      return;
    case 'os.distro':
      doc.os = { ...doc.os, distro: value as OsDistroChoice | undefined };
      return;
    case 'os.network':
      doc.os = { ...doc.os, network: value as boolean | undefined };
      return;
    case 'os.persist':
      doc.os = { ...doc.os, persist: value as boolean | undefined };
      return;
    case 'os.memory_mib':
      doc.os = { ...doc.os, memoryMiB: value as number | undefined };
      return;
    case 'security.allow_workspace_secrets':
      doc.security = {
        ...doc.security,
        allowWorkspaceSecrets: value as boolean | undefined,
      };
      return;
    case 'security.deny_subpaths':
      doc.security = {
        ...doc.security,
        denySubpaths: value && (value as string[]).length > 0 ? (value as string[]) : undefined,
      };
      return;
    case 'security.hard_deny_paths':
      doc.security = {
        ...doc.security,
        hardDenyPaths: value && (value as string[]).length > 0 ? (value as string[]) : undefined,
      };
      return;
    case 'trusted_projects':
      doc.trustedProjects = (value as string[] | undefined) ?? [];
      return;
    case 'ui.locale':
      if (value === undefined) {
        doc.ui = undefined;
      } else {
        doc.ui = { locale: value as UiLocaleChoice };
      }
      return;
  }
}

export function listGlobalConfig(opts: ConfigServiceOptions = {}): ConfigSnapshotView {
  const { configPath, exists, document } = readGlobalConfigDocument(opts);
  const effective = loadNanonekoConfig({
    configPath,
    env: opts.env,
    homeDir: opts.homeDir,
  });

  const values: Record<string, unknown> = {};
  const entries: ConfigEntryView[] = CONFIG_KEY_SPECS.map((spec) => {
    const stored = readStoredValue(document, spec.key);
    const val = readEffectiveValue(effective, spec.key);
    values[spec.key] = val;
    return {
      key: spec.key,
      group: spec.group,
      type: spec.type,
      value: val,
      isOverridden: stored !== undefined,
      defaultValue: spec.defaultValue,
      ...(spec.enumValues ? { enumValues: spec.enumValues } : {}),
      ...(spec.min !== undefined ? { min: spec.min } : {}),
      ...(spec.max !== undefined ? { max: spec.max } : {}),
      description: spec.description,
    };
  });

  return {
    configPath,
    configExists: exists,
    entries,
    values,
    effective,
  };
}

export function getGlobalConfigEntry(
  key: string,
  opts: ConfigServiceOptions = {},
): ConfigEntryView & { readonly configPath: string } {
  getSpecOrThrow(key);
  const snap = listGlobalConfig(opts);
  const found = snap.entries.find((e) => e.key === key)!;
  return { ...found, configPath: snap.configPath };
}

export function setGlobalConfigValue(
  key: string,
  rawValue: unknown,
  opts: ConfigServiceOptions = {},
): ConfigSnapshotView {
  const spec = getSpecOrThrow(key);
  const parsed = parseCoercedValue(spec, rawValue);
  updateGlobalConfigDocument((doc) => {
    assignStoredValue(doc, key, parsed);
  }, opts);
  return listGlobalConfig(opts);
}

export function patchGlobalConfigValues(
  patch: Readonly<Record<string, unknown>>,
  opts: ConfigServiceOptions = {},
): ConfigSnapshotView {
  const entries: Array<[string, unknown]> = [];
  for (const [key, rawValue] of Object.entries(patch)) {
    const spec = getSpecOrThrow(key);
    const parsed = rawValue === null ? undefined : parseCoercedValue(spec, rawValue);
    entries.push([key, parsed]);
  }
  updateGlobalConfigDocument((doc) => {
    for (const [key, val] of entries) {
      assignStoredValue(doc, key, val);
    }
  }, opts);
  return listGlobalConfig(opts);
}

export function unsetGlobalConfigValue(
  key: string,
  opts: ConfigServiceOptions = {},
): ConfigSnapshotView {
  getSpecOrThrow(key);
  updateGlobalConfigDocument((doc) => {
    assignStoredValue(doc, key, undefined);
  }, opts);
  return listGlobalConfig(opts);
}

export function resetGlobalConfig(
  opts: ConfigServiceOptions & { readonly includeExtensionsAndMcp?: boolean } = {},
): ConfigSnapshotView {
  updateGlobalConfigDocument((doc) => {
    doc.workspaceSync = undefined;
    doc.ptc = undefined;
    doc.ui = undefined;
    doc.os = undefined;
    doc.network = undefined;
    doc.limits = undefined;
    doc.security = undefined;
    doc.trustedProjects = [];
    if (opts.includeExtensionsAndMcp) {
      doc.mounts = [];
      doc.skills = [];
      doc.toolboxes = {};
      doc.mcpServers = {};
    }
  }, opts);
  return listGlobalConfig(opts);
}
