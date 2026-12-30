import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_AGENT_HOME = '/home/agent';
export const DEFAULT_WORKSPACE_MOUNT = '/home/agent/workspace';
export const DEFAULT_HOST_MOUNT_PREFIX = '/host';
export const DEFAULT_TMP_MOUNT = '/tmp';

export const DEFAULT_PER_TOOL_MEMORY_BYTES = 256 * 1024 * 1024;
export const DEFAULT_QUICKJS_MEMORY_BYTES = 64 * 1024 * 1024;
export const DEFAULT_MAX_OUTPUT_BYTES = 1024 * 1024; // Aligns with Antigravity 1 MiB tool result cap
export const DEFAULT_TIMEOUT_MS = 60_000;
export const MAX_TIMEOUT_MS = 600_000; // Aligns with mcp_config.json timeoutSeconds: 600
export const DEFAULT_TMP_MAX_BYTES = 64 * 1024 * 1024;
export const DEFAULT_TMP_MAX_NODES = 4096;

/** Allowed template dotenv filenames that remain readable inside mounted workspaces. */
export const ALLOWED_DOTENV_TEMPLATES = new Set(['.env.example', '.env.sample', '.env.template']);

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

export function getToolboxesDir(env = process.env, homeDir = os.homedir()): string {
  const override = env.NANONEKO_TOOLBOXES_DIR?.trim();
  if (override) return path.resolve(expandHome(override, homeDir));
  return path.join(getNanonekoConfigDir(env, homeDir), 'toolboxes');
}

export function getHandoffLedgerPath(env = process.env, homeDir = os.homedir()): string {
  const override = env.NANONEKO_HANDOFF_LEDGER?.trim();
  if (override) return path.resolve(expandHome(override, homeDir));
  return path.join(getNanonekoConfigDir(env, homeDir), 'handoff.json');
}

export function getStatusLineChainLedgerPath(env = process.env, homeDir = os.homedir()): string {
  const override = env.NANONEKO_STATUSLINE_LEDGER?.trim();
  if (override) return path.resolve(expandHome(override, homeDir));
  return path.join(getNanonekoConfigDir(env, homeDir), 'statusline-chain.json');
}

export function getPluginDataDir(env = process.env, homeDir = os.homedir()): string {
  const pluginData = env.PLUGIN_DATA?.trim();
  if (pluginData) return path.resolve(expandHome(pluginData, homeDir));
  return path.join(getNanonekoConfigDir(env, homeDir), 'data');
}

export function getSessionsDir(env = process.env, homeDir = os.homedir()): string {
  return path.join(getPluginDataDir(env, homeDir), 'sessions');
}

export function getTelemetryDir(env = process.env, homeDir = os.homedir()): string {
  const override = env.NANONEKO_TELEMETRY_DIR?.trim();
  if (override) return path.resolve(expandHome(override, homeDir));
  // Keep Telemetry Snapshots in the shared user config directory (outside per-client PLUGIN_DATA)
  // so Antigravity App, Antigravity CLI, statusline.mjs, and nanoneko-ctl always see every live server.
  return path.join(getNanonekoConfigDir(env, homeDir), 'telemetry');
}

export function getTelemetryInstancesDir(env = process.env, homeDir = os.homedir()): string {
  return path.join(getTelemetryDir(env, homeDir), 'instances');
}

export function getGlobalAgyCliSettingsPath(env = process.env, homeDir = os.homedir()): string {
  const override = env.AGY_CLI_SETTINGS?.trim();
  if (override) return path.resolve(expandHome(override, homeDir));
  const geminiBase = env.ANTIGRAVITY_GEMINI_DIR?.trim()
    ? path.resolve(expandHome(env.ANTIGRAVITY_GEMINI_DIR.trim(), homeDir))
    : path.join(homeDir, '.gemini');
  return path.join(geminiBase, 'antigravity-cli', 'settings.json');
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
export function getDefaultHardDenyHostPaths(env = process.env, homeDir = os.homedir()): string[] {
  const defaultHandoffPath = path.join(homeDir, '.config', 'nanoneko', 'handoff.json');
  const activeHandoffPath = getHandoffLedgerPath(env, homeDir);
  return Array.from(
    new Set([
      path.join(homeDir, '.ssh'),
      path.join(homeDir, '.gnupg'),
      path.join(homeDir, '.aws'),
      path.join(homeDir, '.kube'),
      path.join(homeDir, '.git-credentials'),
      path.join(homeDir, '.gemini', 'antigravity'),
      path.join(homeDir, '.gemini', 'antigravity-cli'),
      defaultHandoffPath,
      activeHandoffPath,
    ]),
  );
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
 * Canonicalize a host path via `realpathSync`, falling back to `path.resolve`
 * when the target does not exist yet.
 */
export function canonicalizePath(targetPath: string): string {
  const resolved = path.resolve(targetPath);
  try {
    return fs.realpathSync(resolved);
  } catch {
    return resolved;
  }
}

/**
 * Atomically persist UTF-8 text to disk using a unique sibling temporary file,
 * cleaning up the temporary file if rename fails.
 */
export function writeTextAtomic(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const suffix = `${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}`;
  const tmpPath = `${filePath}.${suffix}.tmp`;
  try {
    fs.writeFileSync(tmpPath, content, 'utf8');
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      fs.rmSync(tmpPath, { force: true });
    } catch {
      // Preserve original write/rename failure.
    }
    throw err;
  }
}

/**
 * Atomically persist JSON to disk using a unique sibling temporary file,
 * cleaning up the temporary file if rename fails.
 */
export function writeJsonAtomic(filePath: string, payload: unknown): void {
  writeTextAtomic(filePath, `${JSON.stringify(payload, null, 2)}\n`);
}

/**
 * Determine whether the current ESM module is the CLI entrypoint, resolving
 * symlinks so `npm` / `npx` `.bin` shims on macOS and Linux match reliably.
 */
export function isMainModule(metaUrl: string, argv1 = process.argv[1]): boolean {
  if (!argv1) return false;
  const selfPath = canonicalizePath(fileURLToPath(metaUrl));
  const entryPath = canonicalizePath(argv1);
  if (process.platform === 'win32') {
    return selfPath.toLowerCase() === entryPath.toLowerCase();
  }
  return selfPath === entryPath;
}
