import * as os from 'node:os';
import * as path from 'node:path';

export const DEFAULT_AGENT_HOME = '/home/agent';
export const DEFAULT_WORKSPACE_MOUNT = '/home/agent/workspace';
export const DEFAULT_HOST_MOUNT_PREFIX = '/host';
export const DEFAULT_TMP_MOUNT = '/tmp';

export const DEFAULT_MEMORY_POOL_BYTES = 512 * 1024 * 1024;
export const DEFAULT_PER_TOOL_MEMORY_BYTES = 256 * 1024 * 1024;
export const DEFAULT_QUICKJS_MEMORY_BYTES = 64 * 1024 * 1024;
export const DEFAULT_MAX_OUTPUT_BYTES = 1024 * 1024; // Aligns with Antigravity 1 MiB tool result cap
export const DEFAULT_TIMEOUT_MS = 60_000;
export const MAX_TIMEOUT_MS = 600_000; // Aligns with mcp_config.json timeoutSeconds: 600
export const DEFAULT_TMP_MAX_BYTES = 64 * 1024 * 1024;
export const DEFAULT_TMP_MAX_NODES = 4096;

/** Allowed template dotenv filenames that remain readable inside mounted workspaces. */
export const ALLOWED_DOTENV_TEMPLATES = new Set([
  '.env.example',
  '.env.sample',
  '.env.template',
]);

/** Common dotenv filenames always denied at workspace roots even before file creation. */
export const STATIC_WORKSPACE_SECRET_FILES: readonly string[] = [
  '.env',
  '.env.local',
  '.env.development',
  '.env.development.local',
  '.env.production',
  '.env.production.local',
  '.env.test',
  '.env.test.local',
  '.env.staging',
];

export function expandHome(inputPath: string, homeDir = os.homedir()): string {
  if (inputPath === '~') return homeDir;
  if (inputPath.startsWith('~/') || inputPath.startsWith('~\\')) {
    return path.join(homeDir, inputPath.slice(2));
  }
  return inputPath;
}

export function getNanonekoConfigDir(env = process.env, homeDir = os.homedir()): string {
  const override = env.NANONEKO_CONFIG_DIR?.trim();
  if (override) return path.resolve(expandHome(override, homeDir));
  const xdg = env.XDG_CONFIG_HOME?.trim();
  if (xdg) return path.join(path.resolve(expandHome(xdg, homeDir)), 'nanoneko');
  return path.join(homeDir, '.config', 'nanoneko');
}

export function getNanonekoConfigPath(env = process.env, homeDir = os.homedir()): string {
  const override = env.NANONEKO_CONFIG?.trim();
  if (override) return path.resolve(expandHome(override, homeDir));
  return path.join(getNanonekoConfigDir(env, homeDir), 'config.toml');
}

export function getHandoffLedgerPath(env = process.env, homeDir = os.homedir()): string {
  const override = env.NANONEKO_HANDOFF_LEDGER?.trim();
  if (override) return path.resolve(expandHome(override, homeDir));
  return path.join(getNanonekoConfigDir(env, homeDir), 'handoff.json');
}

export function getPluginDataDir(env = process.env, homeDir = os.homedir()): string {
  const pluginData = env.PLUGIN_DATA?.trim();
  if (pluginData) return path.resolve(expandHome(pluginData, homeDir));
  return path.join(getNanonekoConfigDir(env, homeDir), 'data');
}

export function getSessionsDir(env = process.env, homeDir = os.homedir()): string {
  return path.join(getPluginDataDir(env, homeDir), 'sessions');
}

export function getGlobalAgyMcpConfigPath(env = process.env, homeDir = os.homedir()): string {
  const override = env.AGY_MCP_CONFIG?.trim();
  if (override) return path.resolve(expandHome(override, homeDir));
  return path.join(homeDir, '.gemini', 'config', 'mcp_config.json');
}

export function getWorkspaceAgyMcpConfigPath(workspaceDir: string): string {
  return path.join(path.resolve(workspaceDir), '.agents', 'mcp_config.json');
}

/**
 * Sensitive host paths that are permanently hard-denied and can never be approved
 * via Mount Grants or MCP Elicitation.
 */
export function getDefaultHardDenyHostPaths(
  env = process.env,
  homeDir = os.homedir()
): string[] {
  return [
    path.join(homeDir, '.ssh'),
    path.join(homeDir, '.gnupg'),
    path.join(homeDir, '.aws'),
    path.join(homeDir, '.kube'),
    path.join(homeDir, '.git-credentials'),
    path.join(homeDir, '.gemini', 'antigravity'),
    path.join(homeDir, '.gemini', 'antigravity-cli'),
    getHandoffLedgerPath(env, homeDir),
  ];
}

export function isWorkspaceSecretFilename(basename: string): boolean {
  const lower = basename.toLowerCase();
  if (lower === '.env') return true;
  if (lower.startsWith('.env.') && !ALLOWED_DOTENV_TEMPLATES.has(lower)) {
    return true;
  }
  if (lower.endsWith('.pem') || lower.endsWith('.key')) {
    return true;
  }
  return false;
}

/**
 * Check whether the current Node.js runtime has WebAssembly JSPI enabled
 * (`WebAssembly.Suspending` and `WebAssembly.promising`), required by `unkernel`.
 */
export function isWasmOsJspiSupported(nodeVersion = process.versions.node): boolean {
  const major = Number.parseInt(nodeVersion.split('.')[0] ?? '0', 10);
  const wasm = (globalThis as { WebAssembly?: Record<string, unknown> }).WebAssembly;
  return (
    Number.isFinite(major) &&
    major >= 24 &&
    typeof wasm?.Suspending === 'function' &&
    typeof wasm?.promising === 'function'
  );
}
