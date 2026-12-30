#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import {
  detectOsCapabilities,
  getToolboxMetadata,
  isWasmOsCompiled,
  resolveOsSandboxBackend,
} from '@nanocell/core';
import {
  getGlobalAgyCliSettingsPath,
  getGlobalAgyMcpConfigPath,
  getHandoffLedgerPath,
  getNanonekoConfigPath,
  getPluginDataDir,
  getSessionsDir,
  getStatusLineChainLedgerPath,
  getTelemetryInstancesDir,
  getToolboxesDir,
  isMainModule,
} from '../config/defaults.js';
import { loadNanonekoConfig } from '../config/loader.js';
import { HandoffLedger, discoverAdoptableMcpServers } from '../federation/handoff-ledger.js';
import {
  getGlobalConfigEntry,
  listGlobalConfig,
  resetGlobalConfig,
  setGlobalConfigValue,
  unsetGlobalConfigValue,
} from '../management/config-service.js';
import {
  addMcpServer,
  adoptMcpServer,
  getMcpManagementSnapshot,
  releaseMcpServer,
  removeMcpServer,
  restoreAllMcpServers,
  setMcpServerEnabled,
  testMcpServerConnectivity,
} from '../management/mcp-service.js';
import {
  OFFICIAL_TOOLPACK_CATALOG,
  checkToolboxUpdates,
  configureToolbox,
  installToolbox,
  listToolboxes,
  setToolboxEnabled,
  uninstallToolbox,
  updateToolboxes,
  type ToolboxPackageRunner,
} from '../management/toolbox-service.js';
import { readAggregatedTelemetry } from '../telemetry/reader.js';
import { findRuntimeNodeModules, stageRuntimeDependencies } from './stage-runtime-deps.js';
import { formatTerminalStatusReport, runWatchStatusLoop } from './status-cmd.js';
import {
  installStatusLineChain,
  readStatusLineChainLedger,
  uninstallStatusLineChain,
  type StatusLinePosition,
} from './statusline-chain.js';

export interface CliResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

/**
 * Format the `OS Sandbox (auto)` summary line for `nanoneko-ctl doctor`,
 * reporting the resolved backend or the reason when falling back to Core Sandbox.
 */
export function formatAutoOsSandboxStatus(
  resolvedBackend: string | null,
  wasmOsCompiled: boolean,
): string {
  if (resolvedBackend) return resolvedBackend;
  if (!wasmOsCompiled) {
    return 'Core Sandbox only (native driver unavailable; @nanocell/native built without wasm-os)';
  }
  return 'Core Sandbox only';
}

function printHelp(): string {
  return [
    'nanoneko-ctl — Nanoneko Antigravity plugin, Sandbox Console, ToolPack & MCP CLI',
    '',
    'Usage:',
    '  nanoneko-ctl status [--watch [ms]] [--json] [--session <id>]',
    '  nanoneko-ctl statusline install [--position below|above|inline] [--script <path>]',
    '  nanoneko-ctl statusline uninstall',
    '  nanoneko-ctl statusline status [--json]',
    '  nanoneko-ctl config list [--json]',
    '  nanoneko-ctl config get <key> [--json]',
    '  nanoneko-ctl config set <key> <value> [--json]',
    '  nanoneko-ctl config unset <key> [--json]',
    '  nanoneko-ctl config reset [--all] [--json]',
    '  nanoneko-ctl config path',
    '  nanoneko-ctl toolbox list [--available] [--json]',
    '  nanoneko-ctl toolbox install <id|pkg|path> [--id <id>] [--preset <name>] [--commands <c1,c2>] [--include <i1,i2>] [--exclude <e1,e2>] [--disabled] [--json]',
    '  nanoneko-ctl toolbox update [<id>|--all] [--check] [--json]',
    '  nanoneko-ctl toolbox uninstall <id> [--json]',
    '  nanoneko-ctl toolbox enable <id> [--json]',
    '  nanoneko-ctl toolbox disable <id> [--json]',
    '  nanoneko-ctl toolbox config <id> [--preset <name|none>] [--commands <c1,c2|none>] [--include <i1,i2|none>] [--exclude <e1,e2|none>] [--json]',
    '  nanoneko-ctl mcp status [--workspace <path>] [--json]',
    '  nanoneko-ctl mcp discover [--workspace <path>] [--json]',
    '  nanoneko-ctl mcp adopt <server-name> [--workspace <path>] [--disable-agy] [--json]',
    '  nanoneko-ctl mcp release <server-name> [--workspace <path>] [--json]',
    '  nanoneko-ctl mcp restore [--json]',
    '  nanoneko-ctl mcp add <name> (--command <cmd> [--arg <v>]... [--env K=V]... [--cwd <dir>] | --url <url> [--header K=V]...) [--description <text>] [--enable-tool <t>]... [--disable-tool <t>]... [--timeout <sec>] [--disabled] [--json]',
    '  nanoneko-ctl mcp remove <name> [--json]',
    '  nanoneko-ctl mcp enable <name> [--json]',
    '  nanoneko-ctl mcp disable <name> [--json]',
    '  nanoneko-ctl mcp test <name> [--workspace <path>] [--timeout <ms>] [--json]',
    '  nanoneko-ctl install [--plugin-dir <path>] [--statusline|--no-statusline] [--toolboxes <office,typst|all>|--no-toolboxes]',
    '  nanoneko-ctl uninstall [--keep-handoff] [--keep-statusline]',
    '  nanoneko-ctl doctor [--json]',
    '  nanoneko-ctl help',
  ].join('\n');
}

function resolveDefaultStatusLineScriptPath(
  env = process.env,
  homeDir = os.homedir(),
): string | undefined {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const geminiBase = env.ANTIGRAVITY_GEMINI_DIR?.trim()
    ? path.resolve(env.ANTIGRAVITY_GEMINI_DIR.trim())
    : path.join(homeDir, '.gemini');
  const candidates = [
    path.join(geminiBase, 'config', 'plugins', 'nanoneko', 'scripts', 'statusline.mjs'),
    path.resolve(here, 'statusline.mjs'),
    path.resolve(here, '..', 'plugin', 'scripts', 'statusline.mjs'),
    path.resolve(here, '..', '..', 'dist', 'plugin', 'scripts', 'statusline.mjs'),
    path.resolve(here, 'statusline-entry.js'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

function parseStatusLinePosition(raw: string | undefined): StatusLinePosition | undefined {
  if (!raw) return 'below';
  if (raw === 'below' || raw === 'above' || raw === 'inline') return raw;
  return undefined;
}

function resolveDefaultPluginDir(): string | undefined {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, '..', 'plugin'),
    path.resolve(here, '..', '..', 'dist', 'plugin'),
    path.resolve(here, '..'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'plugin.json'))) {
      return dir;
    }
  }
  return undefined;
}

function runAgyCommand(args: string[]): { status: number; stdout: string; stderr: string } {
  const res = spawnSync('agy', args, {
    encoding: 'utf8',
    shell: false,
  });
  return {
    status: res.status ?? 1,
    stdout: res.stdout ?? '',
    stderr: res.stderr ?? (res.error ? res.error.message : ''),
  };
}

function parseFlagValue(args: readonly string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx < 0 || idx + 1 >= args.length) return undefined;
  return args[idx + 1];
}

function parseRepeatedFlagValues(args: readonly string[], flag: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === flag && i + 1 < args.length) {
      out.push(args[++i]!);
    }
  }
  return out;
}

function parseKeyValueFlags(args: readonly string[], flag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of parseRepeatedFlagValues(args, flag)) {
    const eq = raw.indexOf('=');
    if (eq <= 0) {
      throw new Error(`Invalid ${flag} value '${raw}' (expected KEY=VALUE).`);
    }
    out[raw.slice(0, eq).trim()] = raw.slice(eq + 1);
  }
  return out;
}

function parseCsvListFlag(raw: string | undefined): string[] | null | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.toLowerCase() === 'none' || trimmed === '-') {
    return null;
  }
  return trimmed
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function positionalArgs(args: readonly string[], valueFlags: ReadonlySet<string>): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (valueFlags.has(arg)) {
      i++;
      continue;
    }
    if (!arg.startsWith('-')) {
      out.push(arg);
    }
  }
  return out;
}

function firstPositionalArg(
  args: readonly string[],
  valueFlags: ReadonlySet<string>,
): string | undefined {
  return positionalArgs(args, valueFlags)[0];
}

function formatConfigValue(val: unknown): string {
  if (Array.isArray(val)) return val.length === 0 ? '[]' : JSON.stringify(val);
  if (val === '' || val === undefined || val === null) return '(unset)';
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
    return String(val);
  }
  return JSON.stringify(val);
}

function formatToolboxListText(
  result: ReturnType<typeof listToolboxes>,
  includeAvailable: boolean,
): string {
  const lines: string[] = [
    `ToolPacks store: ${result.toolboxesDir}`,
    `Configured ToolPacks (${result.installed.length}):`,
  ];
  if (result.installed.length === 0) {
    lines.push('  (none)');
  } else {
    for (const tb of result.installed) {
      const state = tb.enabled ? 'enabled' : 'disabled';
      const health = tb.healthy ? `v${tb.version ?? '?'}` : `ERROR: ${tb.error ?? 'invalid'}`;
      const filters: string[] = [];
      if (tb.preset) filters.push(`preset=${tb.preset}`);
      if (tb.commandsFilter && tb.commandsFilter.length > 0) {
        filters.push(`commands=${tb.commandsFilter.join(',')}`);
      }
      if (tb.include && tb.include.length > 0) filters.push(`include=${tb.include.join(',')}`);
      if (tb.exclude && tb.exclude.length > 0) filters.push(`exclude=${tb.exclude.join(',')}`);
      lines.push(
        `  - ${tb.id} [${state}, ${tb.sourceKind}, ${health}] (${tb.source})${
          filters.length > 0 ? ` {${filters.join('; ')}}` : ''
        }`,
      );
      if (tb.healthy) {
        lines.push(
          `      CLI: ${tb.allCommands.join(', ') || '(none)'} | WIT PTC: ${
            tb.witNamespaces.join(', ') || '(none)'
          }`,
        );
      }
    }
  }

  if (includeAvailable || result.installed.length === 0) {
    lines.push('', 'Official ToolPack Catalog:');
    for (const item of result.availableCatalog) {
      const status = item.installed
        ? item.enabled
          ? 'installed, enabled'
          : 'installed, disabled'
        : 'available';
      lines.push(
        `  - ${item.id} (${item.packageName}) [${status}] — ${item.title} (presets: ${item.presets.join(', ')})`,
      );
    }
  }
  return `${lines.join('\n')}\n`;
}

export interface RunNanonekoCtlOptions {
  readonly ledger?: HandoffLedger;
  readonly runAgy?: (args: string[]) => { status: number; stdout: string; stderr: string };
  readonly env?: NodeJS.ProcessEnv;
  readonly homeDir?: string;
  readonly configPath?: string;
  readonly toolboxesDir?: string;
  readonly globalAgyMcpConfigPath?: string;
  readonly toolboxRunner?: ToolboxPackageRunner;
  readonly telemetryInstancesDir?: string;
  readonly sessionsDir?: string;
  readonly agyCliSettingsPath?: string;
  readonly statusLineLedgerPath?: string;
  readonly statusLineScriptPath?: string;
  readonly confirmStatusLine?: () => boolean;
}

export function runNanonekoCtl(
  argv: readonly string[],
  opts: RunNanonekoCtlOptions = {},
): CliResult {
  const env = opts.env ?? process.env;
  const homeDir = opts.homeDir ?? os.homedir();
  const configPath = opts.configPath ?? getNanonekoConfigPath(env, homeDir);
  const toolboxesDir = opts.toolboxesDir ?? getToolboxesDir(env, homeDir);
  const globalAgyMcpConfigPath =
    opts.globalAgyMcpConfigPath ?? getGlobalAgyMcpConfigPath(env, homeDir);
  const ledger =
    opts.ledger ??
    new HandoffLedger({
      ledgerPath: getHandoffLedgerPath(env, homeDir),
      globalAgyMcpConfigPath,
    });
  const runAgy = opts.runAgy ?? runAgyCommand;
  const cfgOpts = { configPath, env, homeDir };
  const tbOpts = { configPath, toolboxesDir, env, homeDir, runner: opts.toolboxRunner };
  const mcpOpts = { configPath, ledger, globalAgyMcpConfigPath, env, homeDir };

  const cmd = argv[0];
  if (!cmd || cmd === 'help' || cmd === '-h' || cmd === '--help') {
    return { exitCode: 0, stdout: `${printHelp()}\n`, stderr: '' };
  }

  try {
    if (cmd === 'status') {
      const rest = argv.slice(1);
      const asJson = rest.includes('--json');
      const sessionId = parseFlagValue(rest, '--session');
      const aggregated = readAggregatedTelemetry({
        instancesDir: opts.telemetryInstancesDir ?? getTelemetryInstancesDir(env, homeDir),
        pruneStale: true,
      });
      if (asJson) {
        return {
          exitCode: 0,
          stdout: `${JSON.stringify(aggregated, null, 2)}\n`,
          stderr: '',
        };
      }
      const report = formatTerminalStatusReport(aggregated, {
        sessionId,
        color: Boolean(process.stdout.isTTY) && env.NO_COLOR === undefined,
        sessionsDir: opts.sessionsDir ?? getSessionsDir(env, homeDir),
      });
      return { exitCode: 0, stdout: report, stderr: '' };
    }

    if (cmd === 'statusline') {
      const sub = argv[1];
      const rest = argv.slice(2);
      const settingsPath = opts.agyCliSettingsPath ?? getGlobalAgyCliSettingsPath(env, homeDir);
      const statusLineLedgerPath =
        opts.statusLineLedgerPath ?? getStatusLineChainLedgerPath(env, homeDir);

      if (sub === 'install') {
        const pos = parseStatusLinePosition(parseFlagValue(rest, '--position'));
        if (!pos) {
          return {
            exitCode: 1,
            stdout: '',
            stderr: 'Invalid --position value (expected "below", "above", or "inline").\n',
          };
        }
        const scriptPath =
          parseFlagValue(rest, '--script') ??
          opts.statusLineScriptPath ??
          resolveDefaultStatusLineScriptPath(env, homeDir);
        if (!scriptPath) {
          return {
            exitCode: 1,
            stdout: '',
            stderr:
              'Could not locate Nanoneko statusline script. Run `nanoneko-ctl install` or `pnpm build` first, or pass `--script <path>`.\n',
          };
        }
        const res = installStatusLineChain({
          scriptPath,
          position: pos,
          settingsPath,
          ledgerPath: statusLineLedgerPath,
          env,
          homeDir,
        });
        const lines = [
          `Status Line Chain ${res.status} (${res.position}) in ${res.settingsPath}`,
          `  Command: ${res.managedCommand}`,
          ...(res.wrappedCommand ? [`  Chained existing command: ${res.wrappedCommand}`] : []),
          `  Ledger:  ${res.ledgerPath}`,
        ];
        return { exitCode: 0, stdout: `${lines.join('\n')}\n`, stderr: '' };
      }

      if (sub === 'uninstall') {
        const res = uninstallStatusLineChain({
          settingsPath,
          ledgerPath: statusLineLedgerPath,
          env,
          homeDir,
        });
        return { exitCode: 0, stdout: `${res.message}\n`, stderr: '' };
      }

      if (sub === 'status') {
        const asJson = rest.includes('--json');
        const chainLedger = readStatusLineChainLedger(statusLineLedgerPath);
        const payload = {
          installed: chainLedger !== null,
          settingsPath,
          ledgerPath: statusLineLedgerPath,
          ledger: chainLedger,
        };
        if (asJson) {
          return { exitCode: 0, stdout: `${JSON.stringify(payload, null, 2)}\n`, stderr: '' };
        }
        if (!chainLedger) {
          return {
            exitCode: 0,
            stdout: `Status Line Chain: not configured (settings: ${settingsPath})\n`,
            stderr: '',
          };
        }
        const lines = [
          `Status Line Chain: installed (${chainLedger.position})`,
          `  Settings: ${chainLedger.settingsPath}`,
          `  Command:  ${chainLedger.managedCommand}`,
          `  Wrapped:  ${chainLedger.wrappedCommand ?? '(none)'}`,
          `  Ledger:   ${statusLineLedgerPath}`,
        ];
        return { exitCode: 0, stdout: `${lines.join('\n')}\n`, stderr: '' };
      }

      return {
        exitCode: 1,
        stdout: '',
        stderr: `Unknown statusline subcommand '${String(sub)}'.\n${printHelp()}\n`,
      };
    }

    if (cmd === 'config') {
      const sub = argv[1];
      const rest = argv.slice(2);
      const asJson = rest.includes('--json');

      if (sub === 'path') {
        return { exitCode: 0, stdout: `${path.resolve(configPath)}\n`, stderr: '' };
      }

      if (sub === 'list' || !sub) {
        const snap = listGlobalConfig(cfgOpts);
        if (asJson) {
          return { exitCode: 0, stdout: `${JSON.stringify(snap, null, 2)}\n`, stderr: '' };
        }
        const lines: string[] = [
          `Config file: ${snap.configPath} (${snap.configExists ? 'present' : 'default'})`,
        ];
        const groups = ['execution', 'network', 'os', 'security', 'ui'] as const;
        for (const group of groups) {
          lines.push('', `[${group}]`);
          for (const entry of snap.entries.filter((e) => e.group === group)) {
            const tag = entry.isOverridden ? ' (custom)' : '';
            lines.push(`  ${entry.key} = ${formatConfigValue(entry.value)}${tag}`);
          }
        }
        return { exitCode: 0, stdout: `${lines.join('\n')}\n`, stderr: '' };
      }

      if (sub === 'get') {
        const key = firstPositionalArg(rest, new Set());
        if (!key) {
          return {
            exitCode: 1,
            stdout: '',
            stderr: 'Usage: nanoneko-ctl config get <key> [--json]\n',
          };
        }
        const entry = getGlobalConfigEntry(key, cfgOpts);
        if (asJson) {
          return { exitCode: 0, stdout: `${JSON.stringify(entry, null, 2)}\n`, stderr: '' };
        }
        return { exitCode: 0, stdout: `${formatConfigValue(entry.value)}\n`, stderr: '' };
      }

      if (sub === 'set') {
        const pos = positionalArgs(rest, new Set());
        const key = pos[0];
        const rawVal = pos[1];
        if (!key || rawVal === undefined) {
          return {
            exitCode: 1,
            stdout: '',
            stderr: 'Usage: nanoneko-ctl config set <key> <value> [--json]\n',
          };
        }
        const snap = setGlobalConfigValue(key, rawVal, cfgOpts);
        if (asJson) {
          return { exitCode: 0, stdout: `${JSON.stringify(snap, null, 2)}\n`, stderr: '' };
        }
        const updated = snap.entries.find((e) => e.key === key)!;
        return {
          exitCode: 0,
          stdout: `Updated ${key} = ${formatConfigValue(updated.value)} in ${snap.configPath}\n`,
          stderr: '',
        };
      }

      if (sub === 'unset') {
        const key = firstPositionalArg(rest, new Set());
        if (!key) {
          return {
            exitCode: 1,
            stdout: '',
            stderr: 'Usage: nanoneko-ctl config unset <key> [--json]\n',
          };
        }
        const snap = unsetGlobalConfigValue(key, cfgOpts);
        if (asJson) {
          return { exitCode: 0, stdout: `${JSON.stringify(snap, null, 2)}\n`, stderr: '' };
        }
        const updated = snap.entries.find((e) => e.key === key)!;
        return {
          exitCode: 0,
          stdout: `Unset ${key} (effective default: ${formatConfigValue(updated.value)}) in ${snap.configPath}\n`,
          stderr: '',
        };
      }

      if (sub === 'reset') {
        const includeAll = rest.includes('--all');
        const snap = resetGlobalConfig({ ...cfgOpts, includeExtensionsAndMcp: includeAll });
        if (asJson) {
          return { exitCode: 0, stdout: `${JSON.stringify(snap, null, 2)}\n`, stderr: '' };
        }
        return {
          exitCode: 0,
          stdout: `Reset ${includeAll ? 'all configuration' : 'global settings (preserving ToolPacks and MCP servers)'} in ${snap.configPath}\n`,
          stderr: '',
        };
      }

      return {
        exitCode: 1,
        stdout: '',
        stderr: `Unknown config subcommand '${String(sub)}'.\n${printHelp()}\n`,
      };
    }

    if (cmd === 'toolbox') {
      const sub = argv[1];
      const rest = argv.slice(2);
      const asJson = rest.includes('--json');

      if (sub === 'list' || !sub) {
        const includeAvailable = rest.includes('--available');
        const result = listToolboxes(tbOpts);
        if (asJson) {
          return { exitCode: 0, stdout: `${JSON.stringify(result, null, 2)}\n`, stderr: '' };
        }
        return { exitCode: 0, stdout: formatToolboxListText(result, includeAvailable), stderr: '' };
      }

      if (sub === 'enable' || sub === 'disable') {
        const id = firstPositionalArg(rest, new Set());
        if (!id) {
          return {
            exitCode: 1,
            stdout: '',
            stderr: `Usage: nanoneko-ctl toolbox ${sub} <id> [--json]\n`,
          };
        }
        const enabled = sub === 'enable';
        const result = setToolboxEnabled(id, enabled, tbOpts);
        if (asJson) {
          return { exitCode: 0, stdout: `${JSON.stringify(result, null, 2)}\n`, stderr: '' };
        }
        return {
          exitCode: 0,
          stdout: `${enabled ? 'Enabled' : 'Disabled'} ToolPack '${id}' in ${result.configPath}\n`,
          stderr: '',
        };
      }

      if (sub === 'config') {
        const valueFlags = new Set(['--preset', '--commands', '--include', '--exclude']);
        const id = firstPositionalArg(rest, valueFlags);
        if (!id) {
          return {
            exitCode: 1,
            stdout: '',
            stderr:
              'Usage: nanoneko-ctl toolbox config <id> [--preset <name|none>] [--commands <c1,c2|none>] [--include <i1,i2|none>] [--exclude <e1,e2|none>] [--json]\n',
          };
        }
        const rawPreset = parseFlagValue(rest, '--preset');
        const preset =
          rawPreset === undefined
            ? undefined
            : !rawPreset.trim() ||
                rawPreset.trim().toLowerCase() === 'none' ||
                rawPreset.trim() === '-'
              ? null
              : rawPreset.trim();
        const commands = parseCsvListFlag(parseFlagValue(rest, '--commands'));
        const include = parseCsvListFlag(parseFlagValue(rest, '--include'));
        const exclude = parseCsvListFlag(parseFlagValue(rest, '--exclude'));
        const result = configureToolbox(id, { preset, commands, include, exclude }, tbOpts);
        if (asJson) {
          return { exitCode: 0, stdout: `${JSON.stringify(result, null, 2)}\n`, stderr: '' };
        }
        return {
          exitCode: 0,
          stdout: `Updated filters for ToolPack '${id}' in ${result.configPath}\n`,
          stderr: '',
        };
      }

      if (sub === 'install' || sub === 'update' || sub === 'uninstall') {
        return {
          exitCode: 1,
          stdout: '',
          stderr: `'nanoneko-ctl toolbox ${sub}' is async; invoke via runNanonekoCtlAsync() or the CLI binary.\n`,
        };
      }

      return {
        exitCode: 1,
        stdout: '',
        stderr: `Unknown toolbox subcommand '${String(sub)}'.\n${printHelp()}\n`,
      };
    }

    if (cmd === 'mcp') {
      const sub = argv[1];
      const rest = argv.slice(2);
      const asJson = rest.includes('--json');

      if (sub === 'status' || sub === 'list' || !sub) {
        const workspaceDir = parseFlagValue(rest, '--workspace');
        const snap = getMcpManagementSnapshot({ ...mcpOpts, workspaceDir });
        const entries = ledger.listEntries();
        const payload = {
          ledgerPath: snap.ledgerPath,
          configPath: snap.configPath,
          adoptedEntries: entries,
          configuredServers: snap.configuredServers.map((s) => s.name),
          configuredDetails: snap.configuredServers,
          adoptedDetails: snap.adoptedServers,
          adoptableCandidates: snap.adoptableCandidates,
        };
        if (asJson) {
          return { exitCode: 0, stdout: `${JSON.stringify(payload, null, 2)}\n`, stderr: '' };
        }
        const lines = [
          `Handoff Ledger: ${snap.ledgerPath}`,
          `Adopted MCP servers (${entries.length}):`,
          ...(entries.length === 0
            ? ['  (none)']
            : entries.map(
                (e) =>
                  `  - ${e.serverName} [${e.scope}] disabledInAgy=${e.disabledInAgy} (${e.sourceConfigPath})`,
              )),
          `Explicit config.toml MCP servers (${snap.configuredServers.length}):`,
          ...(snap.configuredServers.length === 0
            ? ['  (none)']
            : snap.configuredServers.map(
                (s) =>
                  `  - ${s.name} [${s.transport}, ${s.enabled ? 'enabled' : 'disabled'}] ${s.target}`,
              )),
          `Adoptable Antigravity MCP candidates (${snap.adoptableCandidates.length}): ${
            snap.adoptableCandidates.map((c) => c.serverName).join(', ') || '(none)'
          }`,
        ];
        return { exitCode: 0, stdout: `${lines.join('\n')}\n`, stderr: '' };
      }

      if (sub === 'discover') {
        const workspaceDir = parseFlagValue(rest, '--workspace');
        const snap = getMcpManagementSnapshot({ ...mcpOpts, workspaceDir });
        if (asJson) {
          return {
            exitCode: 0,
            stdout: `${JSON.stringify({ candidates: snap.adoptableCandidates }, null, 2)}\n`,
            stderr: '',
          };
        }
        if (snap.adoptableCandidates.length === 0) {
          return {
            exitCode: 0,
            stdout: 'No unadopted non-OAuth Antigravity MCP servers found.\n',
            stderr: '',
          };
        }
        const lines = [
          `Adoptable Antigravity MCP servers (${snap.adoptableCandidates.length}):`,
          ...snap.adoptableCandidates.map(
            (c) =>
              `  - ${c.serverName} [${c.scope}, ${c.transport}] ${c.target} (${c.sourceConfigPath})`,
          ),
          'Run `nanoneko-ctl mcp adopt <name> --disable-agy` to federate into ptc.*.',
        ];
        return { exitCode: 0, stdout: `${lines.join('\n')}\n`, stderr: '' };
      }

      if (sub === 'adopt') {
        const serverName = firstPositionalArg(rest, new Set(['--workspace']));
        if (!serverName) {
          return {
            exitCode: 1,
            stdout: '',
            stderr:
              'Usage: nanoneko-ctl mcp adopt <server-name> [--workspace <path>] [--disable-agy] [--json]\n',
          };
        }
        const workspaceDir = parseFlagValue(rest, '--workspace');
        const disableInAgy = rest.includes('--disable-agy');
        const { result, snapshot } = adoptMcpServer(
          { serverName, workspaceDir, disableInAgy },
          mcpOpts,
        );
        if (asJson) {
          return {
            exitCode: 0,
            stdout: `${JSON.stringify({ ...result, snapshot }, null, 2)}\n`,
            stderr: '',
          };
        }
        const msg =
          `Adopted '${result.entry.serverName}' from ${result.entry.sourceConfigPath}` +
          (result.entry.disabledInAgy ? ' (disabled direct Antigravity copy)' : '') +
          `.\nRecorded in Handoff Ledger: ${ledger.ledgerPath}\n`;
        return { exitCode: 0, stdout: msg, stderr: '' };
      }

      if (sub === 'release') {
        const serverName = firstPositionalArg(rest, new Set(['--workspace']));
        if (!serverName) {
          return {
            exitCode: 1,
            stdout: '',
            stderr: 'Usage: nanoneko-ctl mcp release <server-name> [--workspace <path>] [--json]\n',
          };
        }
        const workspaceDir = parseFlagValue(rest, '--workspace');
        const { outcome, snapshot } = releaseMcpServer(serverName, { workspaceDir }, mcpOpts);
        if (outcome.status === 'error') {
          return { exitCode: 1, stdout: '', stderr: `${outcome.message ?? 'Release failed'}\n` };
        }
        if (asJson) {
          return {
            exitCode: 0,
            stdout: `${JSON.stringify({ outcome, snapshot }, null, 2)}\n`,
            stderr: '',
          };
        }
        return {
          exitCode: 0,
          stdout: `Released '${outcome.serverName}' (${outcome.status}).\n`,
          stderr: '',
        };
      }

      if (sub === 'restore') {
        const { outcomes, snapshot } = restoreAllMcpServers(mcpOpts);
        const hasError = outcomes.some((o) => o.status === 'error');
        if (asJson) {
          return {
            exitCode: hasError ? 1 : 0,
            stdout: `${JSON.stringify({ outcomes, snapshot }, null, 2)}\n`,
            stderr: '',
          };
        }
        if (outcomes.length === 0) {
          return { exitCode: 0, stdout: 'No handed-off MCP servers to restore.\n', stderr: '' };
        }
        const lines = outcomes.map(
          (o) => `- ${o.serverName}: ${o.status}${o.message ? ` (${o.message})` : ''}`,
        );
        return {
          exitCode: hasError ? 1 : 0,
          stdout: `Restore complete:\n${lines.join('\n')}\n`,
          stderr: '',
        };
      }

      if (sub === 'add') {
        const valueFlags = new Set([
          '--command',
          '--arg',
          '--env',
          '--cwd',
          '--url',
          '--header',
          '--description',
          '--enable-tool',
          '--disable-tool',
          '--timeout',
        ]);
        const name = firstPositionalArg(rest, valueFlags);
        const command = parseFlagValue(rest, '--command');
        const url = parseFlagValue(rest, '--url');
        if (!name || (!command && !url) || (command && url)) {
          return {
            exitCode: 1,
            stdout: '',
            stderr:
              'Usage: nanoneko-ctl mcp add <name> (--command <cmd> [--arg <v>]... [--env K=V]... [--cwd <dir>] | --url <url> [--header K=V]...) [--description <text>] [--timeout <sec>] [--disabled] [--json]\n',
          };
        }
        const rawTimeout = parseFlagValue(rest, '--timeout');
        const timeoutSeconds = rawTimeout ? Number(rawTimeout) : undefined;
        if (rawTimeout && (!Number.isFinite(timeoutSeconds) || (timeoutSeconds ?? 0) <= 0)) {
          return { exitCode: 1, stdout: '', stderr: `Invalid --timeout value '${rawTimeout}'.\n` };
        }
        const snap = addMcpServer(
          {
            name,
            type: url ? 'http' : 'stdio',
            command,
            args: parseRepeatedFlagValues(rest, '--arg'),
            env: parseKeyValueFlags(rest, '--env'),
            cwd: parseFlagValue(rest, '--cwd'),
            url,
            headers: parseKeyValueFlags(rest, '--header'),
            description: parseFlagValue(rest, '--description'),
            enabledTools: parseRepeatedFlagValues(rest, '--enable-tool'),
            disabledTools: parseRepeatedFlagValues(rest, '--disable-tool'),
            timeoutSeconds,
            disabled: rest.includes('--disabled'),
          },
          mcpOpts,
        );
        if (asJson) {
          return { exitCode: 0, stdout: `${JSON.stringify(snap, null, 2)}\n`, stderr: '' };
        }
        return {
          exitCode: 0,
          stdout: `Saved MCP server '${name}' (${url ? 'http' : 'stdio'}) in ${snap.configPath}\n`,
          stderr: '',
        };
      }

      if (sub === 'remove') {
        const name = firstPositionalArg(rest, new Set());
        if (!name) {
          return {
            exitCode: 1,
            stdout: '',
            stderr: 'Usage: nanoneko-ctl mcp remove <name> [--json]\n',
          };
        }
        const snap = removeMcpServer(name, mcpOpts);
        if (asJson) {
          return { exitCode: 0, stdout: `${JSON.stringify(snap, null, 2)}\n`, stderr: '' };
        }
        return {
          exitCode: 0,
          stdout: `Removed MCP server '${name}' from ${snap.configPath}\n`,
          stderr: '',
        };
      }

      if (sub === 'enable' || sub === 'disable') {
        const name = firstPositionalArg(rest, new Set());
        if (!name) {
          return {
            exitCode: 1,
            stdout: '',
            stderr: `Usage: nanoneko-ctl mcp ${sub} <name> [--json]\n`,
          };
        }
        const enabled = sub === 'enable';
        const snap = setMcpServerEnabled(name, enabled, mcpOpts);
        if (asJson) {
          return { exitCode: 0, stdout: `${JSON.stringify(snap, null, 2)}\n`, stderr: '' };
        }
        return {
          exitCode: 0,
          stdout: `${enabled ? 'Enabled' : 'Disabled'} MCP server '${name}' in ${snap.configPath}\n`,
          stderr: '',
        };
      }

      if (sub === 'test') {
        return {
          exitCode: 1,
          stdout: '',
          stderr:
            "'nanoneko-ctl mcp test' is async; invoke via runNanonekoCtlAsync() or the CLI binary.\n",
        };
      }

      return {
        exitCode: 1,
        stdout: '',
        stderr: `Unknown mcp subcommand '${String(sub)}'.\n${printHelp()}\n`,
      };
    }

    if (cmd === 'install') {
      const rest = argv.slice(1);
      const pluginDir = parseFlagValue(rest, '--plugin-dir') ?? resolveDefaultPluginDir();
      if (!pluginDir) {
        return {
          exitCode: 1,
          stdout: '',
          stderr:
            'Could not locate built plugin directory (plugin.json). Run `pnpm build` first or pass `--plugin-dir <path>`.\n',
        };
      }

      const installPlugin = (): { status: number; stdout: string; stderr: string } => {
        const hasBundledDeps = fs.existsSync(
          path.join(pluginDir, 'node_modules', '@nanocell', 'core', 'package.json'),
        );
        if (hasBundledDeps) {
          return runAgy(['plugin', 'install', pluginDir]);
        }

        const here = path.dirname(fileURLToPath(import.meta.url));
        const runtimeNm = findRuntimeNodeModules(here) ?? findRuntimeNodeModules(pluginDir);
        if (!runtimeNm) {
          return {
            status: 1,
            stdout: '',
            stderr:
              'Could not locate @nanocell/core runtime dependencies to stage into the plugin bundle.\n',
          };
        }

        const stagingRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nanoneko-install-'));
        const stagedPluginDir = path.join(stagingRoot, 'nanoneko');
        try {
          fs.cpSync(pluginDir, stagedPluginDir, { recursive: true, dereference: true });
          stageRuntimeDependencies(runtimeNm, stagedPluginDir);
          return runAgy(['plugin', 'install', stagedPluginDir]);
        } finally {
          fs.rmSync(stagingRoot, { recursive: true, force: true });
        }
      };

      const res = installPlugin();
      if (res.status !== 0) {
        return { exitCode: res.status, stdout: res.stdout, stderr: res.stderr };
      }

      const wantStatusLineFlag = rest.includes('--statusline');
      const skipStatusLineFlag = rest.includes('--no-statusline');
      const shouldConfigureStatusLine =
        wantStatusLineFlag || (!skipStatusLineFlag && Boolean(opts.confirmStatusLine?.()));

      const lines: string[] = [];
      if (res.stdout.trim()) lines.push(res.stdout.trim());

      if (shouldConfigureStatusLine) {
        const scriptPath =
          opts.statusLineScriptPath ??
          resolveDefaultStatusLineScriptPath(env, homeDir) ??
          path.join(pluginDir, 'scripts', 'statusline.mjs');
        if (fs.existsSync(scriptPath)) {
          const slRes = installStatusLineChain({
            scriptPath,
            position: 'below',
            settingsPath: opts.agyCliSettingsPath ?? getGlobalAgyCliSettingsPath(env, homeDir),
            ledgerPath: opts.statusLineLedgerPath ?? getStatusLineChainLedgerPath(env, homeDir),
            env,
            homeDir,
          });
          lines.push(
            `Configured Antigravity CLI Status Line Chain (${slRes.position})${
              slRes.wrappedCommand ? ` chaining existing statusLine` : ''
            }.`,
          );
        }
      }

      // Surface adoptable non-OAuth Antigravity MCP servers as a helpful post-install tip.
      const candidates = discoverAdoptableMcpServers({
        globalAgyMcpConfigPath,
        ledger,
        env,
        homeDir,
      });
      if (candidates.length > 0) {
        lines.push(
          `Detected ${candidates.length} adoptable MCP server(s) (${candidates.map((c) => c.serverName).join(', ')}). Run \`nanoneko-ctl mcp adopt <name> --disable-agy\` to federate into ptc.*.`,
        );
      }

      return {
        exitCode: 0,
        stdout: lines.length > 0 ? `${lines.join('\n')}\n` : '',
        stderr: res.stderr,
      };
    }

    if (cmd === 'uninstall') {
      const rest = argv.slice(1);
      const keepHandoff = rest.includes('--keep-handoff');
      const keepStatusLine = rest.includes('--keep-statusline');
      const lines: string[] = [];

      if (!keepHandoff) {
        const outcomes = ledger.restoreAll();
        if (outcomes.length > 0) {
          lines.push('Restored handed-off Antigravity MCP servers:');
          for (const o of outcomes) {
            lines.push(`  - ${o.serverName}: ${o.status}${o.message ? ` (${o.message})` : ''}`);
          }
        }
      }

      if (!keepStatusLine) {
        const slOutcome = uninstallStatusLineChain({
          settingsPath: opts.agyCliSettingsPath ?? getGlobalAgyCliSettingsPath(env, homeDir),
          ledgerPath: opts.statusLineLedgerPath ?? getStatusLineChainLedgerPath(env, homeDir),
          env,
          homeDir,
        });
        if (slOutcome.status !== 'not_installed') {
          lines.push(slOutcome.message);
        }
      }

      const res = runAgy(['plugin', 'uninstall', 'nanoneko']);
      if (res.stdout.trim()) lines.push(res.stdout.trim());
      return {
        exitCode: res.status,
        stdout: lines.length > 0 ? `${lines.join('\n')}\n` : '',
        stderr: res.stderr,
      };
    }

    if (cmd === 'doctor') {
      const asJson = argv.includes('--json');
      const cfg = loadNanonekoConfig({ configPath, env, homeDir });
      const agyCheck = runAgy(['--version']);
      const wasmOsCompiled = isWasmOsCompiled();
      const osCapabilities = detectOsCapabilities();
      const resolvedAutoOsBackend = resolveOsSandboxBackend('auto');
      let toolboxMetadata: {
        readonly wasmFileCount: number;
        readonly wasmCommandCount: number;
        readonly totalCommandCount: number;
      } | null = null;
      try {
        const meta = getToolboxMetadata();
        toolboxMetadata = {
          wasmFileCount: meta.wasmFiles.length,
          wasmCommandCount: meta.wasmToolboxCommands.length,
          totalCommandCount: meta.defaultCommands.length,
        };
      } catch {
        toolboxMetadata = null;
      }
      const tbList = listToolboxes(tbOpts);
      const adoptableMcp = discoverAdoptableMcpServers({
        globalAgyMcpConfigPath,
        ledger,
        alreadyConfiguredNames: new Set(Object.keys(cfg.mcpServers)),
        env,
        homeDir,
      });

      const report = {
        nodeVersion: process.versions.node,
        platform: `${process.platform}-${process.arch}`,
        wasmOsCompiled,
        osCapabilities,
        resolvedAutoOsBackend,
        toolboxMetadata,
        agyCliAvailable: agyCheck.status === 0,
        agyCliVersion: agyCheck.status === 0 ? agyCheck.stdout.trim() : null,
        configPath: path.resolve(configPath),
        configExists: fs.existsSync(configPath),
        toolboxesDir: tbList.toolboxesDir,
        toolboxes: tbList.installed.map((tb) => ({
          id: tb.id,
          source: tb.source,
          enabled: tb.enabled,
          healthy: tb.healthy,
          version: tb.version ?? null,
          ...(tb.error ? { error: tb.error } : {}),
        })),
        handoffLedgerPath: ledger.ledgerPath,
        handedOffServerCount: ledger.listEntries().length,
        adoptableMcpServers: adoptableMcp.map((c) => ({
          serverName: c.serverName,
          scope: c.scope,
          transport: c.transport,
        })),
        globalAgyMcpConfigPath,
        pluginDataDir: getPluginDataDir(env, homeDir),
        defaultSyncMode: cfg.workspaceSync,
        defaultNetworkMode: cfg.network.mode,
        allowOverlayCommit: cfg.ptc.allowOverlayCommit,
        uiLocale: cfg.ui.locale,
      };
      if (asJson) {
        return { exitCode: 0, stdout: `${JSON.stringify(report, null, 2)}\n`, stderr: '' };
      }
      const tbSummary =
        report.toolboxes.length === 0
          ? 'none installed (run `nanoneko-ctl toolbox list --available`)'
          : report.toolboxes
              .map(
                (t) =>
                  `${t.id}@${t.version ?? '?'}[${t.enabled ? 'on' : 'off'},${t.healthy ? 'ok' : 'err'}]`,
              )
              .join(', ');
      const adoptSummary =
        report.adoptableMcpServers.length === 0
          ? 'none'
          : `${report.adoptableMcpServers.length} (${report.adoptableMcpServers.map((c) => c.serverName).join(', ')})`;
      const lines = [
        `Node.js:          v${report.nodeVersion} (${report.platform})`,
        `OS Sandbox (auto): ${formatAutoOsSandboxStatus(
          report.resolvedAutoOsBackend,
          report.wasmOsCompiled,
        )}`,
        `Wasm-Linux (Rust): compiled=${report.wasmOsCompiled}, jit=${report.osCapabilities.jit}, nativeDriver=${report.osCapabilities.nativeDriver ?? 'none'}`,
        ...(report.toolboxMetadata
          ? [
              `WASI Toolbox:     ${report.toolboxMetadata.wasmFileCount} components, ${report.toolboxMetadata.wasmCommandCount} WASI commands (${report.toolboxMetadata.totalCommandCount} total Core commands)`,
            ]
          : []),
        `ToolPacks:        ${tbSummary}`,
        `Antigravity CLI:  ${report.agyCliAvailable ? report.agyCliVersion : 'not found on PATH'}`,
        `Config file:      ${report.configPath} (${report.configExists ? 'present' : 'default'})`,
        `Handoff Ledger:   ${report.handoffLedgerPath} (${report.handedOffServerCount} adopted)`,
        `Adoptable MCP:    ${adoptSummary}`,
        `Defaults:         sync=${report.defaultSyncMode}, network=${report.defaultNetworkMode}, ptc.allow_overlay_commit=${report.allowOverlayCommit}, ui.locale=${report.uiLocale}`,
      ];
      return { exitCode: 0, stdout: `${lines.join('\n')}\n`, stderr: '' };
    }

    return {
      exitCode: 1,
      stdout: '',
      stderr: `Unknown command '${cmd}'.\n${printHelp()}\n`,
    };
  } catch (err) {
    return {
      exitCode: 1,
      stdout: '',
      stderr: `${err instanceof Error ? err.message : String(err)}\n`,
    };
  }
}

async function promptConfigureStatusLineInteractive(): Promise<boolean> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    return false;
  }
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  try {
    const answer = await rl.question(
      'Configure Antigravity CLI statusLine (chains with existing scripts)? [y/N] ',
    );
    return /^y(?:es)?$/i.test(answer.trim());
  } catch {
    return false;
  } finally {
    rl.close();
  }
}

async function promptSelectToolboxesInteractive(): Promise<string[]> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    return [];
  }
  const catalogList = OFFICIAL_TOOLPACK_CATALOG.map((c) => `${c.id} (${c.title})`).join(', ');
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  try {
    const answer = await rl.question(
      `Install optional official WASI ToolPacks [${catalogList}]? Enter comma-separated IDs (e.g. office,typst), 'all', or press Enter to skip: `,
    );
    const trimmed = answer.trim().toLowerCase();
    if (!trimmed || trimmed === 'none' || trimmed === 'n' || trimmed === 'no') {
      return [];
    }
    if (trimmed === 'all') {
      return OFFICIAL_TOOLPACK_CATALOG.map((c) => c.id);
    }
    return trimmed
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  } catch {
    return [];
  } finally {
    rl.close();
  }
}

export async function runNanonekoCtlAsync(
  argv: readonly string[],
  opts: RunNanonekoCtlOptions & {
    readonly promptConfirmStatusLine?: () => Promise<boolean>;
    readonly promptSelectToolboxes?: () => Promise<string[]>;
  } = {},
): Promise<CliResult> {
  const cmd = argv[0];
  const rest = argv.slice(1);
  const env = opts.env ?? process.env;
  const homeDir = opts.homeDir ?? os.homedir();
  const configPath = opts.configPath ?? getNanonekoConfigPath(env, homeDir);
  const toolboxesDir = opts.toolboxesDir ?? getToolboxesDir(env, homeDir);
  const globalAgyMcpConfigPath =
    opts.globalAgyMcpConfigPath ?? getGlobalAgyMcpConfigPath(env, homeDir);
  const ledger =
    opts.ledger ??
    new HandoffLedger({
      ledgerPath: getHandoffLedgerPath(env, homeDir),
      globalAgyMcpConfigPath,
    });
  const tbOpts = { configPath, toolboxesDir, env, homeDir, runner: opts.toolboxRunner };
  const mcpOpts = { configPath, ledger, globalAgyMcpConfigPath, env, homeDir };

  try {
    if (cmd === 'status' && rest.includes('--watch')) {
      const watchIdx = rest.indexOf('--watch');
      const maybeInterval = rest[watchIdx + 1];
      const intervalMs =
        maybeInterval && /^\d+$/.test(maybeInterval) ? Number.parseInt(maybeInterval, 10) : 1000;
      const exitCode = await runWatchStatusLoop({
        intervalMs,
        sessionId: parseFlagValue(rest, '--session'),
        instancesDir: opts.telemetryInstancesDir ?? getTelemetryInstancesDir(env, homeDir),
        sessionsDir: opts.sessionsDir ?? getSessionsDir(env, homeDir),
      });
      return { exitCode, stdout: '', stderr: '' };
    }

    if (cmd === 'toolbox') {
      const sub = argv[1];
      const subRest = argv.slice(2);
      const asJson = subRest.includes('--json');

      if (sub === 'install') {
        const valueFlags = new Set(['--id', '--preset', '--commands', '--include', '--exclude']);
        const specifier = firstPositionalArg(subRest, valueFlags);
        if (!specifier) {
          return {
            exitCode: 1,
            stdout: '',
            stderr:
              'Usage: nanoneko-ctl toolbox install <id|pkg|path> [--id <id>] [--preset <name>] [--commands <c1,c2>] [--include <i1,i2>] [--exclude <e1,e2>] [--disabled] [--json]\n',
          };
        }
        const commands = parseCsvListFlag(parseFlagValue(subRest, '--commands')) ?? undefined;
        const include = parseCsvListFlag(parseFlagValue(subRest, '--include')) ?? undefined;
        const exclude = parseCsvListFlag(parseFlagValue(subRest, '--exclude')) ?? undefined;
        const res = await installToolbox(
          {
            specifier,
            id: parseFlagValue(subRest, '--id'),
            preset: parseFlagValue(subRest, '--preset'),
            commands,
            include,
            exclude,
            enabled: !subRest.includes('--disabled'),
          },
          tbOpts,
        );
        if (asJson) {
          return { exitCode: 0, stdout: `${JSON.stringify(res, null, 2)}\n`, stderr: '' };
        }
        const lines = [
          `Installed ToolPack '${res.id}' v${res.version} (${res.sourceKind}: ${res.source})`,
          `  CLI commands: ${res.commands.join(', ') || '(none)'}`,
          `  WIT PTC:      ${res.witNamespaces.join(', ') || '(none)'}`,
          ...res.warnings.map((w) => `  Warning: ${w}`),
        ];
        return { exitCode: 0, stdout: `${lines.join('\n')}\n`, stderr: '' };
      }

      if (sub === 'update') {
        const checkOnly = subRest.includes('--check');
        const all = subRest.includes('--all');
        const id = firstPositionalArg(subRest, new Set());
        if (!checkOnly && !all && !id) {
          return {
            exitCode: 1,
            stdout: '',
            stderr: 'Usage: nanoneko-ctl toolbox update [<id>|--all] [--check] [--json]\n',
          };
        }
        if (checkOnly) {
          const checks = await checkToolboxUpdates(id, tbOpts);
          if (asJson) {
            return {
              exitCode: 0,
              stdout: `${JSON.stringify({ checks }, null, 2)}\n`,
              stderr: '',
            };
          }
          if (checks.length === 0) {
            return { exitCode: 0, stdout: 'No configured ToolPacks to check.\n', stderr: '' };
          }
          const lines = checks.map(
            (c) =>
              `- ${c.id} [${c.sourceKind}]: current=${c.currentVersion ?? '?'}, latest=${c.latestVersion ?? '?'}${
                c.updateAvailable
                  ? ' (UPDATE AVAILABLE)'
                  : c.error
                    ? ` (${c.error})`
                    : ' (up-to-date)'
              }`,
          );
          return { exitCode: 0, stdout: `${lines.join('\n')}\n`, stderr: '' };
        }

        const res = await updateToolboxes({ id, all }, tbOpts);
        const hasErr = res.outcomes.some((o) => o.status === 'rolled-back' || o.status === 'error');
        if (asJson) {
          return {
            exitCode: hasErr ? 1 : 0,
            stdout: `${JSON.stringify(res, null, 2)}\n`,
            stderr: '',
          };
        }
        const lines = res.outcomes.flatMap((o) => [
          `- ${o.id}: ${o.status} (${o.previousVersion ?? '?'} -> ${o.currentVersion ?? '?'})${
            o.error ? ` — ${o.error}` : ''
          }`,
          ...o.warnings.map((w) => `    Warning: ${w}`),
        ]);
        return { exitCode: hasErr ? 1 : 0, stdout: `${lines.join('\n')}\n`, stderr: '' };
      }

      if (sub === 'uninstall') {
        const id = firstPositionalArg(subRest, new Set());
        if (!id) {
          return {
            exitCode: 1,
            stdout: '',
            stderr: 'Usage: nanoneko-ctl toolbox uninstall <id> [--json]\n',
          };
        }
        const res = await uninstallToolbox(id, tbOpts);
        if (asJson) {
          return { exitCode: 0, stdout: `${JSON.stringify(res, null, 2)}\n`, stderr: '' };
        }
        return {
          exitCode: 0,
          stdout: `Uninstalled ToolPack '${res.id}' (${res.removedSource}).\n`,
          stderr: '',
        };
      }
    }

    if (cmd === 'mcp' && argv[1] === 'test') {
      const subRest = argv.slice(2);
      const asJson = subRest.includes('--json');
      const valueFlags = new Set(['--workspace', '--timeout']);
      const name = firstPositionalArg(subRest, valueFlags);
      if (!name) {
        return {
          exitCode: 1,
          stdout: '',
          stderr:
            'Usage: nanoneko-ctl mcp test <name> [--workspace <path>] [--timeout <ms>] [--json]\n',
        };
      }
      const workspaceDir = parseFlagValue(subRest, '--workspace');
      const rawTimeout = parseFlagValue(subRest, '--timeout');
      const timeoutMs = rawTimeout ? Number(rawTimeout) : undefined;
      const res = await testMcpServerConnectivity(
        { serverName: name, timeoutMs },
        { ...mcpOpts, workspaceDir },
      );
      if (asJson) {
        return {
          exitCode: res.ok ? 0 : 1,
          stdout: `${JSON.stringify(res, null, 2)}\n`,
          stderr: '',
        };
      }
      if (!res.ok) {
        return {
          exitCode: 1,
          stdout: '',
          stderr: `MCP server '${res.serverName}' test failed (${res.latencyMs}ms): ${res.error ?? 'error'}\n`,
        };
      }
      return {
        exitCode: 0,
        stdout: `MCP server '${res.serverName}' connected (${res.latencyMs}ms): ${res.toolCount} tool(s) (${res.tools.map((t) => t.name).join(', ') || 'none'}).\n`,
        stderr: '',
      };
    }

    if (cmd === 'install') {
      const hasStatusLineFlag =
        rest.includes('--statusline') ||
        rest.includes('--no-statusline') ||
        Boolean(opts.confirmStatusLine);
      const baseArgv = hasStatusLineFlag ? argv : [...argv, '--no-statusline'];
      const baseRes = runNanonekoCtl(baseArgv, opts);
      if (baseRes.exitCode !== 0) return baseRes;

      let outText = baseRes.stdout;
      let errText = baseRes.stderr;
      let exitCode = 0;

      if (!hasStatusLineFlag) {
        const settingsPath = opts.agyCliSettingsPath ?? getGlobalAgyCliSettingsPath(env, homeDir);
        const cliDirExists = fs.existsSync(path.dirname(settingsPath));
        const promptFn = opts.promptConfirmStatusLine ?? promptConfigureStatusLineInteractive;
        const confirmed = cliDirExists ? await promptFn() : false;
        if (confirmed) {
          const slRes = runNanonekoCtl(['statusline', 'install'], opts);
          outText += slRes.stdout;
          errText += slRes.stderr;
          if (slRes.exitCode !== 0) exitCode = slRes.exitCode;
        }
      }

      // Optional ToolPack installation (`--toolboxes office,typst` / `--no-toolboxes` / interactive TTY prompt)
      const skipToolboxes = rest.includes('--no-toolboxes');
      const rawToolboxesFlag = parseFlagValue(rest, '--toolboxes');
      let selectedToolboxes: string[] = [];
      if (!skipToolboxes) {
        if (rawToolboxesFlag !== undefined) {
          const norm = rawToolboxesFlag.trim().toLowerCase();
          selectedToolboxes =
            norm === 'all'
              ? OFFICIAL_TOOLPACK_CATALOG.map((c) => c.id)
              : norm
                  .split(',')
                  .map((s) => s.trim())
                  .filter(Boolean);
        } else if (opts.promptSelectToolboxes) {
          selectedToolboxes = await opts.promptSelectToolboxes();
        } else if (process.stdin.isTTY && process.stdout.isTTY) {
          selectedToolboxes = await promptSelectToolboxesInteractive();
        }
      }

      for (const spec of selectedToolboxes) {
        try {
          const installed = await installToolbox({ specifier: spec }, tbOpts);
          outText += `Installed ToolPack '${installed.id}' v${installed.version} (${installed.commands.length} CLI cmd(s), ${installed.witNamespaces.length} WIT namespace(s)).\n`;
        } catch (err) {
          errText += `Failed to install ToolPack '${spec}': ${err instanceof Error ? err.message : String(err)}\n`;
          exitCode = 1;
        }
      }

      return { exitCode, stdout: outText, stderr: errText };
    }

    return runNanonekoCtl(argv, opts);
  } catch (err) {
    return {
      exitCode: 1,
      stdout: '',
      stderr: `${err instanceof Error ? err.message : String(err)}\n`,
    };
  }
}

if (isMainModule(import.meta.url)) {
  runNanonekoCtlAsync(process.argv.slice(2))
    .then((result) => {
      if (result.stdout) process.stdout.write(result.stdout);
      if (result.stderr) process.stderr.write(result.stderr);
      process.exit(result.exitCode);
    })
    .catch((err) => {
      process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
      process.exit(1);
    });
}
