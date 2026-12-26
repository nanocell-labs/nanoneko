import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  getGlobalAgyCliSettingsPath,
  getStatusLineChainLedgerPath,
  writeJsonAtomic,
} from '../config/defaults.js';

export type StatusLinePosition = 'below' | 'above' | 'inline';

export interface StatusLineChainLedger {
  readonly version: 1;
  readonly installedAt: string;
  readonly settingsPath: string;
  readonly scriptPath: string;
  readonly position: StatusLinePosition;
  readonly managedCommand: string;
  readonly hadPreviousStatusLine: boolean;
  readonly previousStatusLine?: unknown;
  readonly wrappedCommand?: string;
}

export interface InstallStatusLineOptions {
  readonly scriptPath: string;
  readonly position?: StatusLinePosition;
  readonly settingsPath?: string;
  readonly ledgerPath?: string;
  readonly platform?: NodeJS.Platform;
  readonly env?: NodeJS.ProcessEnv;
  readonly homeDir?: string;
}

export interface InstallStatusLineResult {
  readonly status: 'installed' | 'updated';
  readonly settingsPath: string;
  readonly ledgerPath: string;
  readonly managedCommand: string;
  readonly position: StatusLinePosition;
  readonly wrappedCommand?: string;
}

export interface UninstallStatusLineOptions {
  readonly settingsPath?: string;
  readonly ledgerPath?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly homeDir?: string;
}

export interface UninstallStatusLineResult {
  readonly status: 'restored' | 'removed' | 'not_installed' | 'skipped_modified';
  readonly settingsPath: string;
  readonly ledgerPath: string;
  readonly message: string;
}

const WINDOWS_CMD_UNSAFE_RE = /[\s&|<>^()%!;"'`]/;

/**
 * Build a cross-platform `statusLine.command` string that executes a Node ESM script safely.
 * On Windows, `agy` invokes `statusLine.command` through `cmd /c`, where Go's `syscall.EscapeArg`
 * escapes double quotes as `\"` (which `cmd.exe` passes literally to `node.exe`). Avoid all double
 * quotes on Windows by using forward-slash bare paths when clean or a percent-encoded `file://`
 * dynamic import with zero spaces or double quotes otherwise.
 */
function toWindowsFileUrl(absWinPath: string): string {
  const forward = absWinPath.replace(/\\/g, '/');
  const encoded = forward
    .split('/')
    .map((seg, idx) => (idx === 0 && /^[a-zA-Z]:$/.test(seg) ? seg : encodeURIComponent(seg)))
    .join('/');
  return encoded.startsWith('/') ? `file://${encoded}` : `file:///${encoded}`;
}

export function buildCrossPlatformNodeCommand(
  scriptPath: string,
  platform: NodeJS.Platform = process.platform,
): string {
  if (platform === 'win32') {
    const absPath = path.win32.resolve(scriptPath);
    const forward = absPath.replace(/\\/g, '/');
    if (!WINDOWS_CMD_UNSAFE_RE.test(forward)) {
      return `node ${forward}`;
    }
    const url = toWindowsFileUrl(absPath);
    return `node --input-type=module -e import('${url}#autorun')`;
  }
  const absPath = path.posix.resolve(scriptPath);
  const escaped = absPath.replace(/'/g, `'\\''`);
  return `node '${escaped}'`;
}

export function isNanonekoManagedCommand(command: string | undefined): boolean {
  if (!command) return false;
  const norm = command.replace(/\\/g, '/').toLowerCase();
  return (
    norm.includes('nanoneko') &&
    (norm.includes('statusline.mjs') || norm.includes('statusline-entry.js'))
  );
}

export function readStatusLineChainLedger(
  ledgerPath = getStatusLineChainLedgerPath(),
): StatusLineChainLedger | null {
  try {
    if (!fs.existsSync(ledgerPath)) return null;
    const parsed = JSON.parse(
      fs.readFileSync(ledgerPath, 'utf8'),
    ) as Partial<StatusLineChainLedger>;
    if (
      parsed.version !== 1 ||
      typeof parsed.settingsPath !== 'string' ||
      typeof parsed.managedCommand !== 'string'
    ) {
      return null;
    }
    const pos: StatusLinePosition =
      parsed.position === 'above' || parsed.position === 'inline' ? parsed.position : 'below';
    return {
      version: 1,
      installedAt: typeof parsed.installedAt === 'string' ? parsed.installedAt : '',
      settingsPath: parsed.settingsPath,
      scriptPath: typeof parsed.scriptPath === 'string' ? parsed.scriptPath : '',
      position: pos,
      managedCommand: parsed.managedCommand,
      hadPreviousStatusLine: Boolean(parsed.hadPreviousStatusLine),
      ...(parsed.hadPreviousStatusLine ? { previousStatusLine: parsed.previousStatusLine } : {}),
      ...(typeof parsed.wrappedCommand === 'string' && parsed.wrappedCommand.trim()
        ? { wrappedCommand: parsed.wrappedCommand.trim() }
        : {}),
    };
  } catch {
    return null;
  }
}

function readSettingsObject(settingsPath: string): Record<string, unknown> {
  if (!fs.existsSync(settingsPath)) return {};
  const raw = fs.readFileSync(settingsPath, 'utf8').trim();
  if (!raw) return {};
  const parsed = JSON.parse(raw) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Expected JSON object in Antigravity CLI settings file: ${settingsPath}`);
  }
  return parsed as Record<string, unknown>;
}

function extractCommandFromStatusLine(raw: unknown): string | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const cmd = (raw as { command?: unknown }).command;
  return typeof cmd === 'string' && cmd.trim().length > 0 ? cmd.trim() : undefined;
}

/**
 * Install or update Nanoneko's reversible Status Line Chain in `~/.gemini/antigravity-cli/settings.json`.
 * Preserves any existing user or third-party `statusLine` entry in the external ledger so both
 * run cleanly together and uninstall restores the exact prior configuration.
 */
export function installStatusLineChain(opts: InstallStatusLineOptions): InstallStatusLineResult {
  const env = opts.env ?? process.env;
  const homeDir = opts.homeDir ?? os.homedir();
  const platform = opts.platform ?? process.platform;
  const position: StatusLinePosition = opts.position ?? 'below';
  const settingsPath = path.resolve(opts.settingsPath ?? getGlobalAgyCliSettingsPath(env, homeDir));
  const ledgerPath = path.resolve(opts.ledgerPath ?? getStatusLineChainLedgerPath(env, homeDir));
  const scriptPath = path.resolve(opts.scriptPath);
  const managedCommand = buildCrossPlatformNodeCommand(scriptPath, platform);

  const existingLedger = readStatusLineChainLedger(ledgerPath);
  const settings = readSettingsObject(settingsPath);
  const currentStatusLine = settings.statusLine;
  const currentCommand = extractCommandFromStatusLine(currentStatusLine);

  const alreadyManaged =
    (existingLedger !== null &&
      existingLedger.settingsPath === settingsPath &&
      currentCommand === existingLedger.managedCommand) ||
    isNanonekoManagedCommand(currentCommand);

  const hadPreviousStatusLine = alreadyManaged
    ? Boolean(existingLedger?.hadPreviousStatusLine)
    : currentStatusLine !== undefined;
  const previousStatusLine = alreadyManaged
    ? existingLedger?.previousStatusLine
    : currentStatusLine;
  const wrappedCommand = alreadyManaged
    ? existingLedger?.wrappedCommand
    : currentCommand && !isNanonekoManagedCommand(currentCommand)
      ? currentCommand
      : undefined;

  const ledger: StatusLineChainLedger = {
    version: 1,
    installedAt: new Date().toISOString(),
    settingsPath,
    scriptPath,
    position,
    managedCommand,
    hadPreviousStatusLine,
    ...(hadPreviousStatusLine ? { previousStatusLine } : {}),
    ...(wrappedCommand ? { wrappedCommand } : {}),
  };

  // Persist the ledger first so rollback metadata exists even if settings write fails partway.
  writeJsonAtomic(ledgerPath, ledger);

  const prevObj =
    previousStatusLine &&
    typeof previousStatusLine === 'object' &&
    !Array.isArray(previousStatusLine)
      ? (previousStatusLine as Record<string, unknown>)
      : undefined;

  const nextStatusLine: Record<string, unknown> = {
    type: 'command',
    command: managedCommand,
    enabled: true,
    stack_with_default:
      typeof prevObj?.stack_with_default === 'boolean' ? prevObj.stack_with_default : true,
    ...(typeof prevObj?.padding === 'number' ? { padding: prevObj.padding } : {}),
  };

  settings.statusLine = nextStatusLine;
  writeJsonAtomic(settingsPath, settings);

  return {
    status: alreadyManaged ? 'updated' : 'installed',
    settingsPath,
    ledgerPath,
    managedCommand,
    position,
    ...(wrappedCommand ? { wrappedCommand } : {}),
  };
}

/**
 * Remove Nanoneko's Status Line Chain and restore the exact pre-install `statusLine`
 * configuration recorded in the external ledger.
 */
export function uninstallStatusLineChain(
  opts: UninstallStatusLineOptions = {},
): UninstallStatusLineResult {
  const env = opts.env ?? process.env;
  const homeDir = opts.homeDir ?? os.homedir();
  const ledgerPath = path.resolve(opts.ledgerPath ?? getStatusLineChainLedgerPath(env, homeDir));
  const ledger = readStatusLineChainLedger(ledgerPath);
  const fallbackSettingsPath = path.resolve(
    opts.settingsPath ?? getGlobalAgyCliSettingsPath(env, homeDir),
  );

  if (!ledger) {
    return {
      status: 'not_installed',
      settingsPath: fallbackSettingsPath,
      ledgerPath,
      message: 'No Nanoneko Status Line Chain ledger found.',
    };
  }

  const settingsPath = opts.settingsPath ? path.resolve(opts.settingsPath) : ledger.settingsPath;
  if (fs.existsSync(settingsPath)) {
    const settings = readSettingsObject(settingsPath);
    const currentCommand = extractCommandFromStatusLine(settings.statusLine);
    const stillManaged =
      currentCommand === ledger.managedCommand || isNanonekoManagedCommand(currentCommand);

    if (!stillManaged) {
      try {
        fs.rmSync(ledgerPath, { force: true });
      } catch {
        // ignore
      }
      return {
        status: 'skipped_modified',
        settingsPath,
        ledgerPath,
        message:
          'Antigravity CLI statusLine was changed outside Nanoneko; kept current settings and cleared ledger.',
      };
    }

    if (ledger.hadPreviousStatusLine) {
      settings.statusLine = ledger.previousStatusLine;
    } else {
      delete settings.statusLine;
    }
    writeJsonAtomic(settingsPath, settings);
  }

  try {
    fs.rmSync(ledgerPath, { force: true });
  } catch {
    // ignore
  }

  return {
    status: ledger.hadPreviousStatusLine ? 'restored' : 'removed',
    settingsPath,
    ledgerPath,
    message: ledger.hadPreviousStatusLine
      ? 'Restored previous Antigravity CLI statusLine configuration.'
      : 'Removed Nanoneko statusLine configuration from Antigravity CLI settings.',
  };
}
