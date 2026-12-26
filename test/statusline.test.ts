import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import { runNanonekoCtl, runNanonekoCtlAsync } from '../src/cli/nanoneko-ctl.js';
import {
  buildCrossPlatformNodeCommand,
  installStatusLineChain,
  readStatusLineChainLedger,
  uninstallStatusLineChain,
} from '../src/cli/statusline-chain.js';
import { combineChainedOutput, runStatusLineMain } from '../src/cli/statusline-entry.js';
import { renderCliStatusLine, stripAnsi } from '../src/cli/statusline-renderer.js';
import {
  TELEMETRY_SCHEMA_VERSION,
  type AggregatedTelemetry,
  type TelemetrySnapshot,
} from '../src/telemetry/types.js';

const tmpDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
  }
});

function sampleSnapshot(overrides?: Partial<TelemetrySnapshot>): TelemetrySnapshot {
  const now = 1_700_000_000_000;
  return {
    schemaVersion: TELEMETRY_SCHEMA_VERSION,
    instanceId: 'nk-100',
    pid: process.pid,
    updatedAt: now,
    serverVersion: '0.1.2',
    process: {
      pid: process.pid,
      startedAt: now - 30_000,
      uptimeMs: 30_000,
      nodeVersion: process.versions.node,
      platform: `${process.platform}-${process.arch}`,
      rssBytes: 92 * 1024 * 1024,
      heapUsedBytes: 28 * 1024 * 1024,
      heapTotalBytes: 40 * 1024 * 1024,
      externalBytes: 1024 * 1024,
      arrayBuffersBytes: 4 * 1024 * 1024,
      cpuPercent: 2.3,
    },
    sessions: [
      {
        sessionId: 'conv-1',
        primaryWorkspaceHostDir: '/repo/demo',
        workspaceGuestPath: '/home/agent/workspace',
        state: 'running',
        createdAt: now - 20_000,
        lastActivityAt: now,
        workspaceSync: 'staged-cow',
        networkMode: 'ask',
        grantedNetworkDomains: ['api.github.com'],
        osSandbox: { enabled: true, backend: 'wasm-os', available: true, booted: true },
        toolboxes: [],
        ptcNamespaces: ['github'],
        mounts: [],
        snapshots: [],
        occupancy: {
          overlayDirty: { added: 2, modified: 1, deleted: 0, total: 3 },
          snapshotCount: 1,
          mountCount: 2,
          shadowAliasCount: 0,
          tmp: {
            usedBytes: 4 * 1024 * 1024,
            maxBytes: 64 * 1024 * 1024,
            usedNodes: 12,
            maxNodes: 4096,
          },
        },
        counters: {
          totalCalls: 14,
          errorCalls: 1,
          ptcSubCalls: 5,
          escalations: 1,
          policyDenials: 0,
          avgDurationMs: 42,
        },
        inFlight: [
          {
            id: 'c-1',
            sessionId: 'conv-1',
            tool: 'ptc',
            runtime: 'ts',
            startedAt: now - 1200,
            summary: 'return 1',
          },
        ],
        warnings: [],
      },
    ],
    federatedServers: [],
    recentCalls: [],
    recentAudit: [],
    ...overrides,
  };
}

describe('CLI statusLine renderer (`neko`)', () => {
  it('returns empty string when no live server exists, standby line when unbound, and 3-tier adaptive layout when active', () => {
    const emptyAgg: AggregatedTelemetry = {
      generatedAt: 1_700_000_000_000,
      instances: [],
      totalSessions: 0,
      activeCallsCount: 0,
      totalRssBytes: 0,
      staleFilesPruned: 0,
    };
    expect(renderCliStatusLine({ conversation_id: 'conv-1' }, emptyAgg, { color: false })).toBe('');

    const standbySnap = sampleSnapshot({ sessions: [] });
    const standbyAgg: AggregatedTelemetry = {
      generatedAt: 1_700_000_000_000,
      instances: [standbySnap],
      totalSessions: 0,
      activeCallsCount: 0,
      totalRssBytes: standbySnap.process.rssBytes,
      staleFilesPruned: 0,
    };
    expect(
      renderCliStatusLine({ conversation_id: 'conv-1', terminal_width: 100 }, standbyAgg, {
        color: false,
      }),
    ).toBe('○ neko standby · 92M');

    const activeSnap = sampleSnapshot();
    const activeAgg: AggregatedTelemetry = {
      generatedAt: 1_700_000_000_000,
      instances: [activeSnap],
      totalSessions: 2,
      activeCallsCount: 1,
      totalRssBytes: activeSnap.process.rssBytes,
      staleFilesPruned: 0,
    };

    const wide = stripAnsi(
      renderCliStatusLine({ conversation_id: 'conv-1', terminal_width: 120 }, activeAgg, {
        color: true,
        nowMs: 1_700_000_000_000,
      }),
    );
    expect(wide).toBe(
      '● neko(2) · ptc:ts 1.2s · cow(+2 ~1) · ask(1) · 92M (/tmp 4M) · 14 calls (1 err)',
    );

    const medium = renderCliStatusLine(
      { conversation_id: 'conv-1', terminal_width: 85 },
      activeAgg,
      {
        color: false,
        nowMs: 1_700_000_000_000,
      },
    );
    expect(medium).toBe('● neko(2) · ptc:ts 1.2s · cow(+2 ~1) · ask(1) · 92M');

    const narrow = renderCliStatusLine(
      { conversation_id: 'conv-1', terminal_width: 60 },
      activeAgg,
      {
        color: false,
        nowMs: 1_700_000_000_000,
      },
    );
    expect(narrow).toBe('● neko(2) ptc:ts 1.2s | cow(+3) | 92M');
  });

  it('builds quote-free Windows commands and properly quoted POSIX commands', () => {
    const winSimple = buildCrossPlatformNodeCommand('C:\\Users\\dev\\statusline.mjs', 'win32');
    expect(winSimple).not.toContain('"');
    expect(winSimple).toMatch(/^node /);

    const winSpace = buildCrossPlatformNodeCommand(
      'C:\\Users\\My User\\plugin\\statusline.mjs',
      'win32',
    );
    expect(winSpace).not.toContain('"');
    expect(winSpace).toContain("import('file:///");
    expect(winSpace).toContain('#autorun');

    const posix = buildCrossPlatformNodeCommand('/home/user/my plugin/statusline.mjs', 'linux');
    expect(posix).toBe("node '/home/user/my plugin/statusline.mjs'");
  });
});

describe('Status Line Chain install, chaining, atomic restore, and nanoneko-ctl integration', () => {
  it('wraps an existing third-party statusLine command, combines output, stays idempotent, and restores cleanly', async () => {
    const tmp = makeTempDir('nanoneko-sl-chain-');
    const settingsPath = path.join(tmp, 'antigravity-cli', 'settings.json');
    const ledgerPath = path.join(tmp, 'config', 'statusline-chain.json');
    const instancesDir = path.join(tmp, 'telemetry', 'instances');
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
    fs.mkdirSync(instancesDir, { recursive: true });

    // Create a mock existing statusLine script (simulating usage-monitor)
    const mockUpstreamScript = path.join(tmp, 'mock-usage-monitor.mjs');
    fs.writeFileSync(
      mockUpstreamScript,
      [
        'let buf = "";',
        'process.stdin.on("data", (c) => { buf += c; });',
        'process.stdin.on("end", () => {',
        '  const parsed = buf.trim() ? JSON.parse(buf) : {};',
        '  process.stdout.write("USAGE:" + (parsed.conversation_id || "none") + "\\n");',
        '});',
      ].join('\n'),
      'utf8',
    );
    const upstreamCmd = buildCrossPlatformNodeCommand(mockUpstreamScript);
    const originalStatusLine = {
      type: 'command',
      command: upstreamCmd,
      stack_with_default: true,
    };
    fs.writeFileSync(
      settingsPath,
      JSON.stringify({ model: 'Gemini Neon', statusLine: originalStatusLine }, null, 2),
      'utf8',
    );

    const bundledStatusLine = path.resolve('dist/plugin/scripts/statusline.mjs');
    expect(fs.existsSync(bundledStatusLine)).toBe(true);

    // 1. Install chain (wrapping existing command)
    const firstInstall = installStatusLineChain({
      scriptPath: bundledStatusLine,
      position: 'below',
      settingsPath,
      ledgerPath,
    });
    expect(firstInstall.status).toBe('installed');
    expect(firstInstall.wrappedCommand).toBe(upstreamCmd);

    // 2. Re-installing updates position without self-wrapping
    const secondInstall = installStatusLineChain({
      scriptPath: bundledStatusLine,
      position: 'above',
      settingsPath,
      ledgerPath,
    });
    expect(secondInstall.status).toBe('updated');
    expect(secondInstall.wrappedCommand).toBe(upstreamCmd);
    expect(readStatusLineChainLedger(ledgerPath)?.position).toBe('above');

    // 3. Execute chained statusLine against live telemetry snapshot
    const liveSnap = sampleSnapshot({ updatedAt: Date.now() });
    fs.writeFileSync(
      path.join(instancesDir, `${process.pid}.json`),
      JSON.stringify(liveSnap),
      'utf8',
    );

    const chainedOut = await runStatusLineMain({
      rawStdin: JSON.stringify({ conversation_id: 'conv-1', terminal_width: 85 }),
      instancesDir,
      ledgerPath,
      color: false,
      nowMs: liveSnap.updatedAt,
    });
    const lines = chainedOut.split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('neko');
    expect(lines[1]).toBe('USAGE:conv-1');

    // Also test inline combination helper
    expect(combineChainedOutput('UP', 'NEKO', 'inline')).toBe('UP  NEKO');
    expect(combineChainedOutput('UP', '', 'below')).toBe('UP');

    // 4. Uninstall restores exact prior settings.json and removes ledger
    const uninst = uninstallStatusLineChain({ settingsPath, ledgerPath });
    expect(uninst.status).toBe('restored');
    const restoredSettings = JSON.parse(fs.readFileSync(settingsPath, 'utf8')) as Record<
      string,
      unknown
    >;
    expect(restoredSettings.model).toBe('Gemini Neon');
    expect(restoredSettings.statusLine).toEqual(originalStatusLine);
    expect(fs.existsSync(ledgerPath)).toBe(false);
  });

  it('executes bundled statusline.mjs cleanly as a cold standalone process and supports nanoneko-ctl install/uninstall/status', async () => {
    const tmp = makeTempDir('nanoneko-ctl-sl-');
    const settingsPath = path.join(tmp, 'antigravity-cli', 'settings.json');
    const ledgerPath = path.join(tmp, 'config', 'statusline-chain.json');
    const instancesDir = path.join(tmp, 'telemetry', 'instances');
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
    fs.mkdirSync(instancesDir, { recursive: true });

    const bundledStatusLine = path.resolve('dist/plugin/scripts/statusline.mjs');

    // Cold spawn with empty telemetry dir -> silent exit 0
    const coldEmpty = spawnSync(process.execPath, [bundledStatusLine], {
      input: JSON.stringify({ conversation_id: 'conv-empty', terminal_width: 100 }),
      encoding: 'utf8',
      env: {
        ...process.env,
        NANONEKO_TELEMETRY_DIR: path.join(tmp, 'telemetry'),
        NANONEKO_STATUSLINE_LEDGER: ledgerPath,
      },
    });
    expect(coldEmpty.status).toBe(0);
    expect(coldEmpty.stdout).toBe('');

    // Interactive install prompt hook (accepted) -> configures statusLine
    const builtPlugin = path.resolve('dist/plugin');
    const installRes = await runNanonekoCtlAsync(['install', '--plugin-dir', builtPlugin], {
      runAgy: () => ({ status: 0, stdout: 'Installed ok\n', stderr: '' }),
      agyCliSettingsPath: settingsPath,
      statusLineLedgerPath: ledgerPath,
      statusLineScriptPath: bundledStatusLine,
      promptConfirmStatusLine: async () => true,
    });
    expect(installRes.exitCode, installRes.stderr).toBe(0);
    expect(installRes.stdout).toContain('Status Line Chain installed');
    expect(fs.existsSync(ledgerPath)).toBe(true);

    // Status command returns structured JSON
    const liveSnap = sampleSnapshot({ updatedAt: Date.now() });
    fs.writeFileSync(
      path.join(instancesDir, `${process.pid}.json`),
      JSON.stringify(liveSnap),
      'utf8',
    );
    const statusJsonRes = runNanonekoCtl(['status', '--json'], {
      telemetryInstancesDir: instancesDir,
    });
    expect(statusJsonRes.exitCode).toBe(0);
    const parsed = JSON.parse(statusJsonRes.stdout) as AggregatedTelemetry;
    expect(parsed.totalSessions).toBe(1);

    // Uninstall automatically restores/removes Status Line Chain
    const uninstallRes = runNanonekoCtl(['uninstall'], {
      runAgy: () => ({ status: 0, stdout: 'Uninstalled ok\n', stderr: '' }),
      agyCliSettingsPath: settingsPath,
      statusLineLedgerPath: ledgerPath,
    });
    expect(uninstallRes.exitCode).toBe(0);
    expect(uninstallRes.stdout).toContain('Removed Nanoneko statusLine');
    expect(fs.existsSync(ledgerPath)).toBe(false);
  });
});
