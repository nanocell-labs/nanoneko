#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isOsSandboxPackageAvailable, resolveOsSandboxBackend } from '@nanocell/core';
import {
  getGlobalAgyMcpConfigPath,
  getHandoffLedgerPath,
  getNanonekoConfigPath,
  getPluginDataDir,
  isMainModule,
  isWasmOsJspiSupported,
} from '../config/defaults.js';
import { loadNanonekoConfig } from '../config/loader.js';
import { HandoffLedger } from '../federation/handoff-ledger.js';
import { findRuntimeNodeModules, stageRuntimeDependencies } from './stage-runtime-deps.js';

export interface CliResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

/**
 * Format the `OS Sandbox (auto)` summary line for `nanoneko-ctl doctor`,
 * reporting the exact missing prerequisite(s) when falling back to Core Sandbox.
 */
export function formatAutoOsSandboxStatus(
  resolvedBackend: string | null,
  jspiSupported: boolean,
  pkgInstalled: boolean,
): string {
  if (resolvedBackend) return resolvedBackend;
  const reasons: string[] = [];
  if (!jspiSupported) reasons.push('JSPI not active on this Node build');
  if (!pkgInstalled) reasons.push('@nanocell/runtime-wasm-os not installed');
  return reasons.length > 0 ? `Core Sandbox only (${reasons.join('; ')})` : 'Core Sandbox only';
}

function printHelp(): string {
  return [
    'nanoneko-ctl — Nanoneko Antigravity plugin & MCP Handoff management CLI',
    '',
    'Usage:',
    '  nanoneko-ctl mcp status [--json]',
    '  nanoneko-ctl mcp adopt <server-name> [--workspace <path>] [--disable-agy]',
    '  nanoneko-ctl mcp release <server-name> [--workspace <path>]',
    '  nanoneko-ctl mcp restore',
    '  nanoneko-ctl install [--plugin-dir <path>]',
    '  nanoneko-ctl uninstall [--keep-handoff]',
    '  nanoneko-ctl doctor [--json]',
    '  nanoneko-ctl help',
  ].join('\n');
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

export function runNanonekoCtl(
  argv: readonly string[],
  opts: {
    ledger?: HandoffLedger;
    runAgy?: (args: string[]) => { status: number; stdout: string; stderr: string };
  } = {},
): CliResult {
  const ledger = opts.ledger ?? new HandoffLedger();
  const runAgy = opts.runAgy ?? runAgyCommand;

  const cmd = argv[0];
  if (!cmd || cmd === 'help' || cmd === '-h' || cmd === '--help') {
    return { exitCode: 0, stdout: `${printHelp()}\n`, stderr: '' };
  }

  try {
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

      // If `node_modules/@nanocell/core` is absent (e.g. when run via `npx @nanocell/agy-nanoneko install`),
      // stage a self-contained temporary copy with current-platform `@nanocell/*` deps before installing.
      const hasBundledDeps = fs.existsSync(
        path.join(pluginDir, 'node_modules', '@nanocell', 'core', 'package.json'),
      );
      if (hasBundledDeps) {
        const res = runAgy(['plugin', 'install', pluginDir]);
        return { exitCode: res.status, stdout: res.stdout, stderr: res.stderr };
      }

      const here = path.dirname(fileURLToPath(import.meta.url));
      const runtimeNm = findRuntimeNodeModules(here) ?? findRuntimeNodeModules(pluginDir);
      if (!runtimeNm) {
        return {
          exitCode: 1,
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
        const res = runAgy(['plugin', 'install', stagedPluginDir]);
        return { exitCode: res.status, stdout: res.stdout, stderr: res.stderr };
      } finally {
        fs.rmSync(stagingRoot, { recursive: true, force: true });
      }
    }

    if (cmd === 'uninstall') {
      const rest = argv.slice(1);
      const keepHandoff = rest.includes('--keep-handoff');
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
      const jspiSupported = isWasmOsJspiSupported();
      const rawAutoBackend = resolveOsSandboxBackend('auto');
      const effectiveAutoBackend =
        rawAutoBackend === 'wasm-os' && !jspiSupported ? null : rawAutoBackend;
      const report = {
        nodeVersion: process.versions.node,
        platform: `${process.platform}-${process.arch}`,
        wasmOsJspiSupported: jspiSupported,
        wasmOsPackageInstalled: isOsSandboxPackageAvailable(),
        resolvedAutoOsBackend: effectiveAutoBackend,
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
          report.wasmOsJspiSupported,
          report.wasmOsPackageInstalled,
        )}`,
        `Wasm-Linux JSPI:  supported=${report.wasmOsJspiSupported}, pkgInstalled=${report.wasmOsPackageInstalled}`,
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

if (isMainModule(import.meta.url)) {
  const result = runNanonekoCtl(process.argv.slice(2));
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  process.exit(result.exitCode);
}
