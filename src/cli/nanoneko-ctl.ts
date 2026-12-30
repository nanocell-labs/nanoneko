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
  isMainModule,
} from '../config/defaults.js';
import { loadNanonekoConfig } from '../config/loader.js';
import { HandoffLedger } from '../federation/handoff-ledger.js';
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
    'nanoneko-ctl — Nanoneko Antigravity plugin, Sandbox Monitor & MCP Handoff CLI',
    '',
    'Usage:',
    '  nanoneko-ctl status [--watch [ms]] [--json] [--session <id>]',
    '  nanoneko-ctl statusline install [--position below|above|inline] [--script <path>]',
    '  nanoneko-ctl statusline uninstall',
    '  nanoneko-ctl statusline status [--json]',
    '  nanoneko-ctl mcp status [--json]',
    '  nanoneko-ctl mcp adopt <server-name> [--workspace <path>] [--disable-agy]',
    '  nanoneko-ctl mcp release <server-name> [--workspace <path>]',
    '  nanoneko-ctl mcp restore',
    '  nanoneko-ctl install [--plugin-dir <path>] [--statusline | --no-statusline]',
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

function firstPositionalArg(
  args: readonly string[],
  valueFlags: ReadonlySet<string>,
): string | undefined {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (valueFlags.has(arg)) {
      i++;
      continue;
    }
    if (!arg.startsWith('-')) {
      return arg;
    }
  }
  return undefined;
}

export interface RunNanonekoCtlOptions {
  readonly ledger?: HandoffLedger;
  readonly runAgy?: (args: string[]) => { status: number; stdout: string; stderr: string };
  readonly env?: NodeJS.ProcessEnv;
  readonly homeDir?: string;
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
  const ledger =
    opts.ledger ??
    new HandoffLedger({
      ledgerPath: getHandoffLedgerPath(env, homeDir),
      globalAgyMcpConfigPath: getGlobalAgyMcpConfigPath(env, homeDir),
    });
  const runAgy = opts.runAgy ?? runAgyCommand;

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

    if (cmd === 'mcp') {
      const sub = argv[1];
      const rest = argv.slice(2);
      const asJson = rest.includes('--json');

      if (sub === 'status' || sub === 'list') {
        const entries = ledger.listEntries();
        const cfg = loadNanonekoConfig();
        const payload = {
          ledgerPath: ledger.ledgerPath,
          adoptedEntries: entries,
          configuredServers: Object.keys(cfg.mcpServers),
        };
        if (asJson) {
          return { exitCode: 0, stdout: `${JSON.stringify(payload, null, 2)}\n`, stderr: '' };
        }
        const lines = [
          `Handoff Ledger: ${ledger.ledgerPath}`,
          `Adopted MCP servers (${entries.length}):`,
          ...(entries.length === 0
            ? ['  (none)']
            : entries.map(
                (e) =>
                  `  - ${e.serverName} [${e.scope}] disabledInAgy=${e.disabledInAgy} (${e.sourceConfigPath})`,
              )),
          `Explicit config.toml MCP servers (${payload.configuredServers.length}): ${
            payload.configuredServers.join(', ') || '(none)'
          }`,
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
              'Usage: nanoneko-ctl mcp adopt <server-name> [--workspace <path>] [--disable-agy]\n',
          };
        }
        const workspaceDir = parseFlagValue(rest, '--workspace');
        const disableInAgy = rest.includes('--disable-agy');
        const res = ledger.adopt({
          serverName,
          workspaceDir,
          disableInAgy,
        });
        const msg =
          `Adopted '${res.entry.serverName}' from ${res.entry.sourceConfigPath}` +
          (res.entry.disabledInAgy ? ' (disabled direct Antigravity copy)' : '') +
          `.\nRecorded in Handoff Ledger: ${ledger.ledgerPath}\n`;
        return { exitCode: 0, stdout: msg, stderr: '' };
      }

      if (sub === 'release') {
        const serverName = firstPositionalArg(rest, new Set(['--workspace']));
        if (!serverName) {
          return {
            exitCode: 1,
            stdout: '',
            stderr: 'Usage: nanoneko-ctl mcp release <server-name> [--workspace <path>]\n',
          };
        }
        const workspaceDir = parseFlagValue(rest, '--workspace');
        const outcome = ledger.release(serverName, { workspaceDir });
        if (outcome.status === 'error') {
          return { exitCode: 1, stdout: '', stderr: `${outcome.message ?? 'Release failed'}\n` };
        }
        return {
          exitCode: 0,
          stdout: `Released '${outcome.serverName}' (${outcome.status}).\n`,
          stderr: '',
        };
      }

      if (sub === 'restore') {
        const outcomes = ledger.restoreAll();
        if (outcomes.length === 0) {
          return { exitCode: 0, stdout: 'No handed-off MCP servers to restore.\n', stderr: '' };
        }
        const hasError = outcomes.some((o) => o.status === 'error');
        const lines = outcomes.map(
          (o) => `- ${o.serverName}: ${o.status}${o.message ? ` (${o.message})` : ''}`,
        );
        return {
          exitCode: hasError ? 1 : 0,
          stdout: `Restore complete:\n${lines.join('\n')}\n`,
          stderr: '',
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
        // If `node_modules/@nanocell/core` is absent (e.g. when run via `npx @nanocell/agy-nanoneko install`),
        // stage a self-contained temporary copy with current-platform `@nanocell/*` deps before installing.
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
      const cfg = loadNanonekoConfig();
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
      const report = {
        nodeVersion: process.versions.node,
        platform: `${process.platform}-${process.arch}`,
        wasmOsCompiled,
        osCapabilities,
        resolvedAutoOsBackend,
        toolboxMetadata,
        agyCliAvailable: agyCheck.status === 0,
        agyCliVersion: agyCheck.status === 0 ? agyCheck.stdout.trim() : null,
        configPath: getNanonekoConfigPath(),
        configExists: fs.existsSync(getNanonekoConfigPath()),
        handoffLedgerPath: getHandoffLedgerPath(),
        handedOffServerCount: ledger.listEntries().length,
        globalAgyMcpConfigPath: getGlobalAgyMcpConfigPath(),
        pluginDataDir: getPluginDataDir(),
        defaultSyncMode: cfg.workspaceSync,
        defaultNetworkMode: cfg.network.mode,
      };
      if (asJson) {
        return { exitCode: 0, stdout: `${JSON.stringify(report, null, 2)}\n`, stderr: '' };
      }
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
        `Antigravity CLI:  ${report.agyCliAvailable ? report.agyCliVersion : 'not found on PATH'}`,
        `Config file:      ${report.configPath} (${report.configExists ? 'present' : 'default'})`,
        `Handoff Ledger:   ${report.handoffLedgerPath} (${report.handedOffServerCount} adopted)`,
        `Defaults:         sync=${report.defaultSyncMode}, network=${report.defaultNetworkMode}`,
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

export async function runNanonekoCtlAsync(
  argv: readonly string[],
  opts: RunNanonekoCtlOptions & {
    readonly promptConfirmStatusLine?: () => Promise<boolean>;
  } = {},
): Promise<CliResult> {
  const cmd = argv[0];
  const rest = argv.slice(1);
  const env = opts.env ?? process.env;
  const homeDir = opts.homeDir ?? os.homedir();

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

  if (
    cmd === 'install' &&
    !rest.includes('--statusline') &&
    !rest.includes('--no-statusline') &&
    !opts.confirmStatusLine
  ) {
    const baseRes = runNanonekoCtl([...argv, '--no-statusline'], opts);
    if (baseRes.exitCode !== 0) return baseRes;

    const settingsPath = opts.agyCliSettingsPath ?? getGlobalAgyCliSettingsPath(env, homeDir);
    const cliDirExists = fs.existsSync(path.dirname(settingsPath));
    const promptFn = opts.promptConfirmStatusLine ?? promptConfigureStatusLineInteractive;
    const confirmed = cliDirExists ? await promptFn() : false;
    if (!confirmed) return baseRes;

    const slRes = runNanonekoCtl(['statusline', 'install'], opts);
    return {
      exitCode: slRes.exitCode,
      stdout: `${baseRes.stdout}${slRes.stdout}`,
      stderr: `${baseRes.stderr}${slRes.stderr}`,
    };
  }

  return runNanonekoCtl(argv, opts);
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
