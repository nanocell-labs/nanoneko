import { spawn } from 'node:child_process';
import {
  getSessionsDir,
  getStatusLineChainLedgerPath,
  getTelemetryInstancesDir,
  isMainModule,
} from '../config/defaults.js';
import { readAggregatedTelemetry } from '../telemetry/reader.js';
import { readStatusLineChainLedger, type StatusLinePosition } from './statusline-chain.js';
import { renderCliStatusLine, type CliStatusLineStdin } from './statusline-renderer.js';

const STDIN_READ_TIMEOUT_MS = 200;
const WRAPPED_CMD_TIMEOUT_MS = 1800;
const CHAIN_DEPTH_ENV = 'NANONEKO_STATUSLINE_CHAIN_DEPTH';

function readRawStdin(timeoutMs = STDIN_READ_TIMEOUT_MS): Promise<string> {
  if (process.stdin.isTTY) {
    return Promise.resolve('');
  }
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        process.stdin.pause();
      } catch {
        // ignore
      }
      resolve(Buffer.concat(chunks).toString('utf8'));
    };
    const timer = setTimeout(finish, timeoutMs);
    timer.unref?.();
    process.stdin.on('data', (chunk) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8'));
    });
    process.stdin.on('end', finish);
    process.stdin.on('error', finish);
    process.stdin.resume();
  });
}

function runWrappedStatusLineCommand(
  command: string,
  rawStdin: string,
  timeoutMs = WRAPPED_CMD_TIMEOUT_MS,
): Promise<string> {
  const depth = Number.parseInt(process.env[CHAIN_DEPTH_ENV] ?? '0', 10) || 0;
  if (depth >= 2) {
    return Promise.resolve('');
  }

  return new Promise((resolve) => {
    const isWin = process.platform === 'win32';
    const shellBin = isWin ? process.env.ComSpec || 'cmd.exe' : '/bin/sh';
    const shellArgs = isWin ? ['/d', '/s', '/c', command] : ['-c', command];
    let settled = false;
    const chunks: Buffer[] = [];

    const finish = (out: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(out.replace(/\r?\n$/, ''));
    };

    let child;
    try {
      child = spawn(shellBin, shellArgs, {
        stdio: ['pipe', 'pipe', 'ignore'],
        windowsHide: true,
        env: {
          ...process.env,
          [CHAIN_DEPTH_ENV]: String(depth + 1),
        },
      });
    } catch {
      finish('');
      return;
    }

    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // ignore
      }
      finish(Buffer.concat(chunks).toString('utf8'));
    }, timeoutMs);
    timer.unref?.();

    child.stdout?.on('data', (chunk) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8'));
    });
    child.on('error', () => finish(''));
    child.on('close', () => finish(Buffer.concat(chunks).toString('utf8')));

    try {
      if (rawStdin) {
        child.stdin?.write(rawStdin);
      }
      child.stdin?.end();
    } catch {
      // ignore EPIPE on early exit
    }
  });
}

export function combineChainedOutput(
  wrappedOutput: string,
  nekoLine: string,
  position: StatusLinePosition,
): string {
  const cleanWrapped = wrappedOutput.replace(/\r?\n$/, '');
  const cleanNeko = nekoLine.replace(/\r?\n$/, '');
  if (!cleanNeko) return cleanWrapped;
  if (!cleanWrapped) return cleanNeko;
  if (position === 'above') return `${cleanNeko}\n${cleanWrapped}`;
  if (position === 'inline') return `${cleanWrapped}  ${cleanNeko}`;
  return `${cleanWrapped}\n${cleanNeko}`;
}

export interface RunStatusLineMainOptions {
  readonly rawStdin?: string;
  readonly instancesDir?: string;
  readonly sessionsDir?: string;
  readonly ledgerPath?: string;
  readonly color?: boolean;
  readonly nowMs?: number;
}

/**
 * Zero-external entrypoint invoked by Antigravity CLI's `statusLine.command`.
 * Never throws or exits non-zero so CLI's 30-failure circuit breaker never triggers.
 */
export async function runStatusLineMain(opts: RunStatusLineMainOptions = {}): Promise<string> {
  const rawStdin = opts.rawStdin !== undefined ? opts.rawStdin : await readRawStdin();
  let stdinJson: CliStatusLineStdin | null = null;
  if (rawStdin.trim()) {
    try {
      const parsed = JSON.parse(rawStdin) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        stdinJson = parsed as CliStatusLineStdin;
      }
    } catch {
      stdinJson = null;
    }
  }

  const ledger = readStatusLineChainLedger(opts.ledgerPath ?? getStatusLineChainLedgerPath());
  const wrappedPromise = ledger?.wrappedCommand
    ? runWrappedStatusLineCommand(ledger.wrappedCommand, rawStdin)
    : Promise.resolve('');

  const aggregated = readAggregatedTelemetry({
    instancesDir: opts.instancesDir ?? getTelemetryInstancesDir(),
    pruneStale: true,
    nowMs: opts.nowMs,
  });

  const nekoLine = renderCliStatusLine(stdinJson, aggregated, {
    color: opts.color ?? process.env.NO_COLOR === undefined,
    nowMs: opts.nowMs,
    sessionsDir: opts.sessionsDir ?? getSessionsDir(),
  });

  const wrappedOut = await wrappedPromise;
  return combineChainedOutput(wrappedOut, nekoLine, ledger?.position ?? 'below');
}

const isDirectEntry = isMainModule(import.meta.url) || import.meta.url.endsWith('#autorun');

if (isDirectEntry) {
  runStatusLineMain()
    .then((output) => {
      if (output) {
        process.stdout.write(`${output}\n`);
      }
      process.exitCode = 0;
    })
    .catch(() => {
      // Fail-silent: never trip Antigravity CLI's consecutive-failure circuit breaker.
      process.exitCode = 0;
    });
}
