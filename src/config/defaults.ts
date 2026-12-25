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
 * Atomically persist JSON to disk using a unique sibling temporary file,
 * cleaning up the temporary file if rename fails.
 */
export function writeJsonAtomic(filePath: string, payload: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const suffix = `${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}`;
  const tmpPath = `${filePath}.${suffix}.tmp`;
  try {
    fs.writeFileSync(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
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

/**
 * Determine whether Wasmtime's on-disk `.cwasm` AOT cache should be enabled.
 *
 * Wasmtime 51.0.1 `Component::deserialize_file` triggers `SIGSEGV` on Linux arm64
 * hosts (e.g. Neoverse-N2 / Linux 7.x), whereas in-memory compilation (`aotCache: false`)
 * retains compiled components for the engine lifetime without mapping `.cwasm` files.
 * Set `NANONEKO_WASM_AOT_CACHE=1|0` to override explicitly.
 */
export function shouldUseWasmAotCache(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch
): boolean {
  const override = env.NANONEKO_WASM_AOT_CACHE?.trim().toLowerCase();
  if (override === '1' || override === 'true') return true;
  if (override === '0' || override === 'false') return false;
  return !(platform === 'linux' && arch === 'arm64');
}

/**
 * Determine whether Wasmtime's `PoolingAllocationConfig` should be enabled.
 *
 * Pre-reserving pooling slots triggers `SIGSEGV` and worker hangs on Linux arm64
 * under multi-component pipelines and forked Node.js workers; the on-demand
 * allocator (`poolingAllocator: false`) matches `nanocell-engine`'s Rust default
 * and runs reliably on Linux arm64.
 * Set `NANONEKO_WASM_POOLING=1|0` to override explicitly.
 */
export function shouldUseWasmPoolingAllocator(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch
): boolean {
  const override = env.NANONEKO_WASM_POOLING?.trim().toLowerCase();
  if (override === '1' || override === 'true') return true;
  if (override === '0' || override === 'false') return false;
  return !(platform === 'linux' && arch === 'arm64');
}
