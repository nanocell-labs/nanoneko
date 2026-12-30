import { spawn } from 'node:child_process';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { loadToolboxManifest, type ToolPackManifest } from '@nanocell/core';
import { getToolboxesDir, writeJsonAtomic } from '../config/defaults.js';
import type { ToolboxConfigEntry } from '../config/schema.js';
import { readGlobalConfigDocument, updateGlobalConfigDocument } from '../config/writer.js';

const WASM_MAGIC = Buffer.from([0x00, 0x61, 0x73, 0x6d]);

/** Mirror `@nanocell/core` protected core commands so validation fails before committing upgrades. */
const PROTECTED_CORE_COMMANDS = new Set([
  'sh',
  'bash',
  'brush',
  'env',
  'which',
  'xargs',
  'rm',
  'mv',
  'cp',
  'chmod',
  'cat',
  'ls',
  'pwd',
]);

export interface OfficialToolPackCatalogEntry {
  readonly id: string;
  readonly packageName: string;
  readonly title: string;
  readonly titleZh: string;
  readonly description: string;
  readonly descriptionZh: string;
  readonly presets: readonly string[];
  readonly defaultPreset?: string;
  readonly official: true;
}

export const OFFICIAL_TOOLPACK_CATALOG: readonly OfficialToolPackCatalogEntry[] = [
  {
    id: 'office',
    packageName: '@nanocell/toolbox-office',
    title: 'Office, PDF, Diagram & Image Suite',
    titleZh: '办公文档、PDF、图表与图像处理套件',
    description:
      '10 pure-Rust WASI components for Excel/Word/PowerPoint/PDF editing, email/calendar parsing, SVG charts, PDF/SVG rasterization, Mermaid/Graphviz diagrams, image processing, and QR/barcode scanning.',
    descriptionZh:
      '10 个纯 Rust WASI 组件，覆盖 Excel/Word/PPT/PDF 处理、邮件与日历解析、SVG 图表、PDF/SVG 转图与 Mermaid/Graphviz 架构图渲染、图像编辑与二维码/条码识别。',
    presets: ['docs', 'data', 'comms', 'media', 'all'],
    official: true,
  },
  {
    id: 'typst',
    packageName: '@nanocell/toolbox-typst',
    title: 'Typst Typesetting Engine',
    titleZh: 'Typst 专业排版引擎',
    description:
      'Pure-Rust Typst 0.15 typesetting compiler for generating publication-grade PDF and SVG documents with bundled fonts and custom VFS font paths.',
    descriptionZh:
      '纯 Rust Typst 0.15 排版编译器，内置字体并支持自定义 VFS 字体路径，可将 .typ 源码编译为出版级 PDF 与 SVG 文档。',
    presets: ['all'],
    official: true,
  },
];

export interface ToolboxPackageRunner {
  installPackage(
    toolboxesDir: string,
    packageSpec: string,
  ): Promise<{ readonly ok: boolean; readonly stderr?: string }>;
  uninstallPackage(
    toolboxesDir: string,
    packageName: string,
  ): Promise<{ readonly ok: boolean; readonly stderr?: string }>;
  fetchLatestVersion(packageName: string): Promise<string | null>;
}

export interface ToolboxServiceOptions {
  readonly configPath?: string;
  readonly toolboxesDir?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly homeDir?: string;
  readonly runner?: ToolboxPackageRunner;
}

export interface ToolPackComponentSummary {
  readonly id: string;
  readonly commands: readonly string[];
  readonly aliases: readonly string[];
  readonly witNamespaces: readonly string[];
  readonly networkCapability: boolean;
  readonly sha256: string;
}

export interface ValidatedToolPackInfo {
  readonly manifest: ToolPackManifest;
  readonly components: readonly ToolPackComponentSummary[];
  readonly commands: readonly string[];
  readonly witNamespaces: readonly string[];
}

export interface InstalledToolPackView {
  readonly id: string;
  readonly enabled: boolean;
  readonly source: string;
  readonly sourceKind: 'npm' | 'local';
  readonly official: boolean;
  readonly preset?: string;
  readonly commandsFilter?: readonly string[];
  readonly include?: readonly string[];
  readonly exclude?: readonly string[];
  readonly healthy: boolean;
  readonly error?: string;
  readonly version?: string;
  readonly title?: string;
  readonly titleZh?: string;
  readonly description?: string;
  readonly descriptionZh?: string;
  readonly availablePresets: readonly string[];
  readonly components: readonly ToolPackComponentSummary[];
  readonly allCommands: readonly string[];
  readonly witNamespaces: readonly string[];
}

export interface ToolboxListResult {
  readonly configPath: string;
  readonly toolboxesDir: string;
  readonly installed: readonly InstalledToolPackView[];
  readonly availableCatalog: ReadonlyArray<
    OfficialToolPackCatalogEntry & { readonly installed: boolean; readonly enabled: boolean }
  >;
}

export interface ToolboxUpdateCheckEntry {
  readonly id: string;
  readonly source: string;
  readonly sourceKind: 'npm' | 'local';
  readonly currentVersion: string | null;
  readonly latestVersion: string | null;
  readonly updateAvailable: boolean;
  readonly error?: string;
}

export interface ToolboxUpdateOutcome {
  readonly id: string;
  readonly source: string;
  readonly sourceKind: 'npm' | 'local';
  readonly status: 'updated' | 'up-to-date' | 'reloaded' | 'rolled-back' | 'error';
  readonly previousVersion?: string | null;
  readonly currentVersion?: string | null;
  readonly warnings: readonly string[];
  readonly error?: string;
}

/**
 * Derive the short WIT PTC namespace exposed by `nanocell-core` from a WIT interface string.
 * Example: `"nanocell:office/excel@0.1.0"` -> `"excel"`, `"nanocell:office/diagram@0.1.0"` -> `"diagram"`.
 */
export function deriveShortWitNamespace(raw: string): string {
  const trimmed = raw.trim();
  const withoutVersion = trimmed.includes('@')
    ? trimmed.slice(0, trimmed.lastIndexOf('@'))
    : trimmed;
  const slashIdx = withoutVersion.lastIndexOf('/');
  if (slashIdx >= 0 && slashIdx + 1 < withoutVersion.length) {
    return withoutVersion.slice(slashIdx + 1);
  }
  const colonIdx = withoutVersion.lastIndexOf(':');
  if (colonIdx >= 0 && colonIdx + 1 < withoutVersion.length) {
    return withoutVersion.slice(colonIdx + 1);
  }
  return withoutVersion;
}

export function isLocalToolboxSource(specifier: string): boolean {
  const s = specifier.trim();
  if (!s) return false;
  if (
    s.startsWith('./') ||
    s.startsWith('../') ||
    s.startsWith('.\\') ||
    s.startsWith('..\\') ||
    s.startsWith('/') ||
    s.startsWith('~') ||
    /^[A-Za-z]:[\\/]/.test(s) ||
    s.endsWith('.toml') ||
    s.endsWith('.json')
  ) {
    return true;
  }
  return fs.existsSync(path.resolve(s));
}

/**
 * Parse an npm package specifier (e.g. `@nanocell/toolbox-office@0.3.14` or `acme-pack@1.2.0`)
 * into `{ packageName, installSpec }`.
 */
export function parseNpmPackageSpec(rawSpec: string): {
  readonly packageName: string;
  readonly installSpec: string;
} {
  const spec = rawSpec.trim();
  if (!spec || /\s/.test(spec)) {
    throw new Error(`Invalid npm package specifier '${rawSpec}'`);
  }
  if (spec.startsWith('@')) {
    const slash = spec.indexOf('/');
    if (slash < 0) throw new Error(`Invalid scoped package name '${rawSpec}'`);
    const atVer = spec.indexOf('@', slash + 1);
    const packageName = atVer > 0 ? spec.slice(0, atVer) : spec;
    return { packageName, installSpec: spec };
  }
  const atVer = spec.indexOf('@');
  const packageName = atVer > 0 ? spec.slice(0, atVer) : spec;
  return { packageName, installSpec: spec };
}

function ensureToolboxesStorePackageJson(toolboxesDir: string): string {
  fs.mkdirSync(toolboxesDir, { recursive: true });
  const pkgPath = path.join(toolboxesDir, 'package.json');
  if (!fs.existsSync(pkgPath)) {
    writeJsonAtomic(pkgPath, {
      name: 'nanoneko-toolboxes',
      private: true,
      description: 'Persistent user-installed WASI 0.3 ToolPacks for nanoneko',
      dependencies: {},
    });
  }
  return pkgPath;
}

function resolveWindowsNpmCliJs(): string | undefined {
  const candidate = path.join(
    path.dirname(process.execPath),
    'node_modules',
    'npm',
    'bin',
    'npm-cli.js',
  );
  return fs.existsSync(candidate) ? candidate : undefined;
}

function runNpmCommand(
  cwd: string,
  args: readonly string[],
): Promise<{ readonly ok: boolean; readonly stderr?: string }> {
  return new Promise((resolve) => {
    // On Windows, invoke `npm-cli.js` directly via `process.execPath` with `shell: false`
    // (falling back to `cmd.exe /d /c npm.cmd` only when `npm-cli.js` is absent) to avoid
    // shell quoting risks and Node.js 24+ DEP0190 deprecation warnings.
    let command = 'npm';
    let spawnArgs: string[] = [...args];
    if (process.platform === 'win32') {
      const npmCliJs = resolveWindowsNpmCliJs();
      if (npmCliJs) {
        command = process.execPath;
        spawnArgs = [npmCliJs, ...args];
      } else {
        command = process.env.ComSpec || 'cmd.exe';
        spawnArgs = ['/d', '/c', 'npm.cmd', ...args];
      }
    }
    const child = spawn(command, spawnArgs, {
      cwd,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer | string) => {
      stderr += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    });
    child.on('error', (err) => {
      resolve({ ok: false, stderr: err.message });
    });
    child.on('close', (code) => {
      resolve({ ok: code === 0, ...(stderr.trim() ? { stderr: stderr.trim() } : {}) });
    });
  });
}

export const defaultToolboxPackageRunner: ToolboxPackageRunner = {
  async installPackage(toolboxesDir, packageSpec) {
    ensureToolboxesStorePackageJson(toolboxesDir);
    // Always pass `--ignore-scripts` so installing a third-party WASI ToolPack can never
    // execute arbitrary host JavaScript lifecycle scripts.
    return runNpmCommand(toolboxesDir, [
      'install',
      '--no-audit',
      '--no-fund',
      '--ignore-scripts',
      '--save-exact',
      packageSpec,
    ]);
  },

  async uninstallPackage(toolboxesDir, packageName) {
    if (!fs.existsSync(path.join(toolboxesDir, 'package.json'))) {
      return { ok: true };
    }
    return runNpmCommand(toolboxesDir, [
      'uninstall',
      '--no-audit',
      '--no-fund',
      '--ignore-scripts',
      packageName,
    ]);
  },

  async fetchLatestVersion(packageName) {
    const encoded = encodeURIComponent(packageName).replace(/^%40/, '@');
    const url = `https://registry.npmjs.org/${encoded}/latest`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const res = await fetch(url, {
        headers: { accept: 'application/json' },
        signal: controller.signal,
      });
      if (!res.ok) return null;
      const body = (await res.json()) as { version?: unknown };
      return typeof body.version === 'string' && body.version.trim() ? body.version.trim() : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  },
};

/**
 * Validate a ToolPack manifest, ABI (`wasip3`), WASI Component binary headers (layer 1),
 * SHA-256 digests, and protected core command guards without executing any host JS or WASM.
 */
export function validateToolPackIntegrity(
  source: string,
  resolveFromDir: string,
): ValidatedToolPackInfo {
  const manifest = loadToolboxManifest(source, resolveFromDir);
  if (manifest.abi !== 'wasip3') {
    throw new Error(`Unsupported ToolPack ABI '${String(manifest.abi)}' (expected 'wasip3')`);
  }

  const allCommands = new Set<string>();
  const allWitNamespaces = new Set<string>();
  const components: ToolPackComponentSummary[] = [];

  for (const comp of manifest.components) {
    const wasmPath = path.resolve(manifest.baseDir, comp.wasm);
    if (!fs.existsSync(wasmPath)) {
      throw new Error(`ToolPack component '${comp.id}' binary missing at '${wasmPath}'`);
    }
    const bytes = fs.readFileSync(wasmPath);
    if (bytes.byteLength < 8 || !bytes.subarray(0, 4).equals(WASM_MAGIC)) {
      throw new Error(`ToolPack component '${comp.id}' has invalid WebAssembly header`);
    }
    const layer = bytes.readUInt16LE(6);
    if (layer !== 1) {
      throw new Error(
        `ToolPack component '${comp.id}' must be a WASI 0.3 Component (layer 1), got layer ${layer}`,
      );
    }
    const actualSha = crypto.createHash('sha256').update(bytes).digest('hex');
    if (comp.sha256 && actualSha.toLowerCase() !== comp.sha256.toLowerCase()) {
      throw new Error(
        `SHA-256 mismatch for component '${comp.id}': expected ${comp.sha256}, got ${actualSha}`,
      );
    }

    for (const cmd of [...comp.commands, ...comp.aliases]) {
      if (PROTECTED_CORE_COMMANDS.has(cmd)) {
        throw new Error(
          `ToolPack component '${comp.id}' attempts to override protected core command '${cmd}'`,
        );
      }
      allCommands.add(cmd);
    }

    const compWit = new Set<string>();
    if (comp.ptc?.enabled) {
      if (comp.ptc.namespace) {
        const short = deriveShortWitNamespace(comp.ptc.namespace);
        compWit.add(short);
        allWitNamespaces.add(short);
      }
      for (const extra of comp.ptc.extraNamespaces ?? []) {
        const short = deriveShortWitNamespace(extra);
        compWit.add(short);
        allWitNamespaces.add(short);
      }
    }

    components.push({
      id: comp.id,
      commands: [...comp.commands],
      aliases: [...comp.aliases],
      witNamespaces: Array.from(compWit).sort(),
      networkCapability: comp.capabilities?.network === true,
      sha256: actualSha,
    });
  }

  return {
    manifest,
    components,
    commands: Array.from(allCommands).sort(),
    witNamespaces: Array.from(allWitNamespaces).sort(),
  };
}

function resolveToolboxesDir(opts: ToolboxServiceOptions): string {
  if (opts.toolboxesDir) return path.resolve(opts.toolboxesDir);
  return getToolboxesDir(opts.env, opts.homeDir);
}

function packageNodeModulesDir(toolboxesDir: string, packageName: string): string {
  return path.join(toolboxesDir, 'node_modules', ...packageName.split('/'));
}

function backupDirIfExists(srcDir: string, backupDir: string): boolean {
  if (!fs.existsSync(srcDir)) return false;
  fs.rmSync(backupDir, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(backupDir), { recursive: true });
  fs.cpSync(srcDir, backupDir, { recursive: true });
  return true;
}

function restoreDirFromBackup(backupDir: string, destDir: string): void {
  fs.rmSync(destDir, { recursive: true, force: true });
  if (fs.existsSync(backupDir)) {
    fs.mkdirSync(path.dirname(destDir), { recursive: true });
    fs.cpSync(backupDir, destDir, { recursive: true });
  }
}

function computeFilterDriftWarnings(
  entry: ToolboxConfigEntry,
  validated: ValidatedToolPackInfo,
): string[] {
  const warnings: string[] = [];
  const componentIds = new Set(validated.manifest.components.map((c) => c.id));
  const commandNames = new Set(validated.commands);

  if (entry.preset && !(entry.preset in validated.manifest.presets)) {
    warnings.push(
      `Configured preset '${entry.preset}' is no longer declared by '${validated.manifest.name}' v${validated.manifest.version}.`,
    );
  }
  for (const inc of entry.include ?? []) {
    if (!componentIds.has(inc)) {
      warnings.push(
        `Configured include component '${inc}' was removed in '${validated.manifest.name}' v${validated.manifest.version}.`,
      );
    }
  }
  for (const cmd of entry.commands ?? []) {
    if (!commandNames.has(cmd) && !componentIds.has(cmd)) {
      warnings.push(
        `Configured command filter '${cmd}' is not provided by '${validated.manifest.name}' v${validated.manifest.version}.`,
      );
    }
  }
  return warnings;
}

function sanitizeToolboxId(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/^@[^/]+\//, '')
    .replace(/^toolbox-/, '')
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'toolbox';
}

export function listToolboxes(opts: ToolboxServiceOptions = {}): ToolboxListResult {
  const toolboxesDir = resolveToolboxesDir(opts);
  const { configPath, document } = readGlobalConfigDocument(opts);

  const installed: InstalledToolPackView[] = [];
  for (const id of Object.keys(document.toolboxes).sort()) {
    const entry = document.toolboxes[id]!;
    const sourceKind: 'npm' | 'local' = isLocalToolboxSource(entry.source) ? 'local' : 'npm';
    const catalogMatch = OFFICIAL_TOOLPACK_CATALOG.find(
      (c) => c.id === id || c.packageName === entry.source,
    );

    try {
      const info = validateToolPackIntegrity(entry.source, toolboxesDir);
      installed.push({
        id,
        enabled: entry.enabled,
        source: entry.source,
        sourceKind,
        official: catalogMatch !== undefined,
        ...(entry.preset ? { preset: entry.preset } : {}),
        ...(entry.commands ? { commandsFilter: [...entry.commands] } : {}),
        ...(entry.include ? { include: [...entry.include] } : {}),
        ...(entry.exclude ? { exclude: [...entry.exclude] } : {}),
        healthy: true,
        version: info.manifest.version,
        title: info.manifest.title ?? catalogMatch?.title,
        titleZh: info.manifest.titleZh ?? catalogMatch?.titleZh,
        description: info.manifest.description ?? catalogMatch?.description,
        descriptionZh: info.manifest.descriptionZh ?? catalogMatch?.descriptionZh,
        availablePresets: Object.keys(info.manifest.presets).sort(),
        components: info.components,
        allCommands: info.commands,
        witNamespaces: info.witNamespaces,
      });
    } catch (err) {
      installed.push({
        id,
        enabled: entry.enabled,
        source: entry.source,
        sourceKind,
        official: catalogMatch !== undefined,
        ...(entry.preset ? { preset: entry.preset } : {}),
        ...(entry.commands ? { commandsFilter: [...entry.commands] } : {}),
        ...(entry.include ? { include: [...entry.include] } : {}),
        ...(entry.exclude ? { exclude: [...entry.exclude] } : {}),
        healthy: false,
        error: err instanceof Error ? err.message : String(err),
        title: catalogMatch?.title,
        titleZh: catalogMatch?.titleZh,
        description: catalogMatch?.description,
        descriptionZh: catalogMatch?.descriptionZh,
        availablePresets: catalogMatch ? [...catalogMatch.presets] : [],
        components: [],
        allCommands: [],
        witNamespaces: [],
      });
    }
  }

  const availableCatalog = OFFICIAL_TOOLPACK_CATALOG.map((item) => {
    const match = installed.find((i) => i.id === item.id || i.source === item.packageName);
    return {
      ...item,
      installed: match !== undefined,
      enabled: match?.enabled === true,
    };
  });

  return {
    configPath,
    toolboxesDir,
    installed,
    availableCatalog,
  };
}

export interface InstallToolboxInput {
  readonly specifier: string;
  readonly id?: string;
  readonly preset?: string;
  readonly commands?: readonly string[];
  readonly include?: readonly string[];
  readonly exclude?: readonly string[];
  readonly enabled?: boolean;
}

export async function installToolbox(
  input: InstallToolboxInput,
  opts: ToolboxServiceOptions = {},
): Promise<{
  readonly id: string;
  readonly source: string;
  readonly sourceKind: 'npm' | 'local';
  readonly version: string;
  readonly commands: readonly string[];
  readonly witNamespaces: readonly string[];
  readonly warnings: readonly string[];
  readonly list: ToolboxListResult;
}> {
  const raw = input.specifier.trim();
  if (!raw) {
    throw new Error('ToolPack specifier is required (official id, npm package, or local path).');
  }

  const toolboxesDir = resolveToolboxesDir(opts);
  const runner = opts.runner ?? defaultToolboxPackageRunner;
  const officialShortcut = OFFICIAL_TOOLPACK_CATALOG.find(
    (c) => c.id === raw.toLowerCase() || c.packageName === raw,
  );

  let sourceKind: 'npm' | 'local';
  let sourceToStore: string;
  let validated: ValidatedToolPackInfo;

  if (!officialShortcut && isLocalToolboxSource(raw)) {
    sourceKind = 'local';
    const expanded =
      raw.startsWith('~/') || raw.startsWith('~\\')
        ? path.join(opts.homeDir ?? os.homedir(), raw.slice(2))
        : raw;
    const resolvedLocal = path.resolve(expanded);
    validated = validateToolPackIntegrity(resolvedLocal, toolboxesDir);
    sourceToStore = resolvedLocal;
  } else {
    sourceKind = 'npm';
    const specInput = officialShortcut ? officialShortcut.packageName : raw;
    const { packageName, installSpec } = parseNpmPackageSpec(specInput);

    const pkgJsonPath = ensureToolboxesStorePackageJson(toolboxesDir);
    const lockPath = path.join(toolboxesDir, 'package-lock.json');
    const prevPkgJson = fs.readFileSync(pkgJsonPath, 'utf8');
    const prevLock = fs.existsSync(lockPath) ? fs.readFileSync(lockPath, 'utf8') : null;
    const pkgDir = packageNodeModulesDir(toolboxesDir, packageName);
    const backupDir = path.join(
      toolboxesDir,
      `.backup-install-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    );
    const hadPrevDir = backupDirIfExists(pkgDir, backupDir);

    const rollbackInstall = () => {
      fs.writeFileSync(pkgJsonPath, prevPkgJson, 'utf8');
      if (prevLock !== null) {
        fs.writeFileSync(lockPath, prevLock, 'utf8');
      } else {
        fs.rmSync(lockPath, { force: true });
      }
      if (hadPrevDir) {
        restoreDirFromBackup(backupDir, pkgDir);
      } else {
        fs.rmSync(pkgDir, { recursive: true, force: true });
      }
      fs.rmSync(backupDir, { recursive: true, force: true });
    };

    const installRes = await runner.installPackage(toolboxesDir, installSpec);
    if (!installRes.ok) {
      rollbackInstall();
      throw new Error(
        `Failed to install ToolPack '${installSpec}': ${installRes.stderr ?? 'npm install failed'}`,
      );
    }

    try {
      validated = validateToolPackIntegrity(packageName, toolboxesDir);
    } catch (err) {
      rollbackInstall();
      throw new Error(
        `Installed package '${installSpec}' failed ToolPack validation and was rolled back: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }

    fs.rmSync(backupDir, { recursive: true, force: true });
    sourceToStore = packageName;
  }

  const resolvedId = input.id?.trim()
    ? sanitizeToolboxId(input.id)
    : (officialShortcut?.id ?? sanitizeToolboxId(validated.manifest.id || validated.manifest.name));

  if (input.preset && !(input.preset in validated.manifest.presets)) {
    const avail = Object.keys(validated.manifest.presets).join(', ') || '(none)';
    throw new Error(
      `Preset '${input.preset}' does not exist in ToolPack '${resolvedId}' (available: ${avail}).`,
    );
  }

  const entry: ToolboxConfigEntry = {
    enabled: input.enabled !== false,
    source: sourceToStore,
    ...(input.preset ? { preset: input.preset } : {}),
    ...(input.commands && input.commands.length > 0 ? { commands: [...input.commands] } : {}),
    ...(input.include && input.include.length > 0 ? { include: [...input.include] } : {}),
    ...(input.exclude && input.exclude.length > 0 ? { exclude: [...input.exclude] } : {}),
  };

  const warnings = computeFilterDriftWarnings(entry, validated);

  updateGlobalConfigDocument((doc) => {
    doc.toolboxes[resolvedId] = entry;
  }, opts);

  return {
    id: resolvedId,
    source: sourceToStore,
    sourceKind,
    version: validated.manifest.version,
    commands: validated.commands,
    witNamespaces: validated.witNamespaces,
    warnings,
    list: listToolboxes(opts),
  };
}

export async function checkToolboxUpdates(
  targetId?: string,
  opts: ToolboxServiceOptions = {},
): Promise<readonly ToolboxUpdateCheckEntry[]> {
  const toolboxesDir = resolveToolboxesDir(opts);
  const runner = opts.runner ?? defaultToolboxPackageRunner;
  const { document } = readGlobalConfigDocument(opts);

  const ids = targetId ? [targetId] : Object.keys(document.toolboxes).sort();
  if (targetId && !document.toolboxes[targetId]) {
    throw new Error(`ToolPack '${targetId}' is not configured in config.toml.`);
  }

  const results: ToolboxUpdateCheckEntry[] = [];
  for (const id of ids) {
    const entry = document.toolboxes[id]!;
    const sourceKind: 'npm' | 'local' = isLocalToolboxSource(entry.source) ? 'local' : 'npm';

    let currentVersion: string | null = null;
    try {
      currentVersion = loadToolboxManifest(entry.source, toolboxesDir).version;
    } catch {
      currentVersion = null;
    }

    if (sourceKind === 'local') {
      results.push({
        id,
        source: entry.source,
        sourceKind,
        currentVersion,
        latestVersion: currentVersion,
        updateAvailable: false,
      });
      continue;
    }

    const { packageName } = parseNpmPackageSpec(entry.source);
    const latestVersion = await runner.fetchLatestVersion(packageName);
    results.push({
      id,
      source: packageName,
      sourceKind,
      currentVersion,
      latestVersion,
      updateAvailable: Boolean(latestVersion && currentVersion !== latestVersion),
      ...(!latestVersion ? { error: `Could not resolve latest version for '${packageName}'` } : {}),
    });
  }
  return results;
}

export async function updateToolboxes(
  target: { readonly id?: string; readonly all?: boolean },
  opts: ToolboxServiceOptions = {},
): Promise<{
  readonly outcomes: readonly ToolboxUpdateOutcome[];
  readonly list: ToolboxListResult;
}> {
  const toolboxesDir = resolveToolboxesDir(opts);
  const runner = opts.runner ?? defaultToolboxPackageRunner;
  const { document } = readGlobalConfigDocument(opts);

  const ids = target.id ? [target.id] : target.all ? Object.keys(document.toolboxes).sort() : [];
  if (ids.length === 0) {
    throw new Error('Specify a ToolPack <id> or pass --all.');
  }
  for (const id of ids) {
    if (!document.toolboxes[id]) {
      throw new Error(`ToolPack '${id}' is not configured in config.toml.`);
    }
  }

  const outcomes: ToolboxUpdateOutcome[] = [];

  for (const id of ids) {
    const entry = document.toolboxes[id]!;
    const sourceKind: 'npm' | 'local' = isLocalToolboxSource(entry.source) ? 'local' : 'npm';

    let prevVersion: string | null = null;
    try {
      prevVersion = loadToolboxManifest(entry.source, toolboxesDir).version;
    } catch {
      prevVersion = null;
    }

    if (sourceKind === 'local') {
      try {
        const validated = validateToolPackIntegrity(entry.source, toolboxesDir);
        const warnings = computeFilterDriftWarnings(entry, validated);
        outcomes.push({
          id,
          source: entry.source,
          sourceKind,
          status: 'reloaded',
          previousVersion: prevVersion,
          currentVersion: validated.manifest.version,
          warnings,
        });
      } catch (err) {
        outcomes.push({
          id,
          source: entry.source,
          sourceKind,
          status: 'error',
          previousVersion: prevVersion,
          currentVersion: prevVersion,
          warnings: [],
          error: err instanceof Error ? err.message : String(err),
        });
      }
      continue;
    }

    const { packageName } = parseNpmPackageSpec(entry.source);
    const latestVersion = await runner.fetchLatestVersion(packageName);
    if (latestVersion && prevVersion && latestVersion === prevVersion) {
      // Still verify local integrity so corrupt caches are caught cleanly.
      try {
        const validated = validateToolPackIntegrity(packageName, toolboxesDir);
        outcomes.push({
          id,
          source: packageName,
          sourceKind,
          status: 'up-to-date',
          previousVersion: prevVersion,
          currentVersion: validated.manifest.version,
          warnings: computeFilterDriftWarnings(entry, validated),
        });
        continue;
      } catch {
        // Fall through to reinstall/repair if local cache was damaged.
      }
    }

    const pkgJsonPath = ensureToolboxesStorePackageJson(toolboxesDir);
    const lockPath = path.join(toolboxesDir, 'package-lock.json');
    const prevPkgJson = fs.readFileSync(pkgJsonPath, 'utf8');
    const prevLock = fs.existsSync(lockPath) ? fs.readFileSync(lockPath, 'utf8') : null;
    const pkgDir = packageNodeModulesDir(toolboxesDir, packageName);
    const backupDir = path.join(
      toolboxesDir,
      `.backup-update-${sanitizeToolboxId(id)}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    );
    const hadPrevDir = backupDirIfExists(pkgDir, backupDir);

    const rollbackUpdate = () => {
      fs.writeFileSync(pkgJsonPath, prevPkgJson, 'utf8');
      if (prevLock !== null) {
        fs.writeFileSync(lockPath, prevLock, 'utf8');
      } else {
        fs.rmSync(lockPath, { force: true });
      }
      if (hadPrevDir) {
        restoreDirFromBackup(backupDir, pkgDir);
      } else {
        fs.rmSync(pkgDir, { recursive: true, force: true });
      }
      fs.rmSync(backupDir, { recursive: true, force: true });
    };

    const targetSpec = latestVersion ? `${packageName}@${latestVersion}` : `${packageName}@latest`;
    const installRes = await runner.installPackage(toolboxesDir, targetSpec);
    if (!installRes.ok) {
      rollbackUpdate();
      outcomes.push({
        id,
        source: packageName,
        sourceKind,
        status: 'rolled-back',
        previousVersion: prevVersion,
        currentVersion: prevVersion,
        warnings: [],
        error: `Install failed and was rolled back: ${installRes.stderr ?? 'npm install failed'}`,
      });
      continue;
    }

    try {
      const validated = validateToolPackIntegrity(packageName, toolboxesDir);
      fs.rmSync(backupDir, { recursive: true, force: true });
      const warnings = computeFilterDriftWarnings(entry, validated);
      outcomes.push({
        id,
        source: packageName,
        sourceKind,
        status: prevVersion === validated.manifest.version ? 'up-to-date' : 'updated',
        previousVersion: prevVersion,
        currentVersion: validated.manifest.version,
        warnings,
      });
    } catch (err) {
      rollbackUpdate();
      outcomes.push({
        id,
        source: packageName,
        sourceKind,
        status: 'rolled-back',
        previousVersion: prevVersion,
        currentVersion: prevVersion,
        warnings: [],
        error: `Validation failed after upgrade and was rolled back to ${prevVersion ?? 'previous state'}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      });
    }
  }

  return { outcomes, list: listToolboxes(opts) };
}

export async function uninstallToolbox(
  id: string,
  opts: ToolboxServiceOptions = {},
): Promise<{
  readonly id: string;
  readonly removedSource: string;
  readonly list: ToolboxListResult;
}> {
  const toolboxesDir = resolveToolboxesDir(opts);
  const runner = opts.runner ?? defaultToolboxPackageRunner;
  const { document } = readGlobalConfigDocument(opts);
  const existing = document.toolboxes[id];
  if (!existing) {
    throw new Error(`ToolPack '${id}' is not configured.`);
  }

  const stillReferencedElsewhere = Object.entries(document.toolboxes).some(
    ([otherId, other]) => otherId !== id && other.source === existing.source,
  );

  updateGlobalConfigDocument((doc) => {
    delete doc.toolboxes[id];
  }, opts);

  if (!isLocalToolboxSource(existing.source) && !stillReferencedElsewhere) {
    const { packageName } = parseNpmPackageSpec(existing.source);
    await runner.uninstallPackage(toolboxesDir, packageName);
  }

  return {
    id,
    removedSource: existing.source,
    list: listToolboxes(opts),
  };
}

export function setToolboxEnabled(
  id: string,
  enabled: boolean,
  opts: ToolboxServiceOptions = {},
): ToolboxListResult {
  updateGlobalConfigDocument((doc) => {
    const existing = doc.toolboxes[id];
    if (!existing) {
      throw new Error(`ToolPack '${id}' is not configured.`);
    }
    doc.toolboxes[id] = {
      ...existing,
      enabled,
    };
  }, opts);
  return listToolboxes(opts);
}

export interface ConfigureToolboxPatch {
  readonly preset?: string | null;
  readonly commands?: readonly string[] | null;
  readonly include?: readonly string[] | null;
  readonly exclude?: readonly string[] | null;
}

export function configureToolbox(
  id: string,
  patch: ConfigureToolboxPatch,
  opts: ToolboxServiceOptions = {},
): ToolboxListResult {
  const toolboxesDir = resolveToolboxesDir(opts);
  const { document } = readGlobalConfigDocument(opts);
  const existing = document.toolboxes[id];
  if (!existing) {
    throw new Error(`ToolPack '${id}' is not configured.`);
  }

  if (patch.preset && typeof patch.preset === 'string') {
    try {
      const manifest = loadToolboxManifest(existing.source, toolboxesDir);
      if (!(patch.preset in manifest.presets)) {
        const avail = Object.keys(manifest.presets).join(', ') || '(none)';
        throw new Error(
          `Preset '${patch.preset}' is not declared by ToolPack '${id}' (available: ${avail}).`,
        );
      }
    } catch (err) {
      if (err instanceof Error && err.message.includes('not declared by ToolPack')) {
        throw err;
      }
      // Allow saving filter even if manifest is temporarily missing on disk.
    }
  }

  updateGlobalConfigDocument((doc) => {
    const cur = doc.toolboxes[id];
    if (!cur) throw new Error(`ToolPack '${id}' is not configured.`);
    const nextPreset = patch.preset === undefined ? cur.preset : patch.preset || undefined;
    const nextCommands =
      patch.commands === undefined
        ? cur.commands
        : patch.commands && patch.commands.length > 0
          ? [...patch.commands]
          : undefined;
    const nextInclude =
      patch.include === undefined
        ? cur.include
        : patch.include && patch.include.length > 0
          ? [...patch.include]
          : undefined;
    const nextExclude =
      patch.exclude === undefined
        ? cur.exclude
        : patch.exclude && patch.exclude.length > 0
          ? [...patch.exclude]
          : undefined;

    doc.toolboxes[id] = {
      enabled: cur.enabled,
      source: cur.source,
      ...(nextPreset ? { preset: nextPreset } : {}),
      ...(nextCommands ? { commands: nextCommands } : {}),
      ...(nextInclude ? { include: nextInclude } : {}),
      ...(nextExclude ? { exclude: nextExclude } : {}),
    };
  }, opts);

  return listToolboxes(opts);
}
