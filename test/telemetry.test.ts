import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import { HandoffLedger } from '../src/federation/handoff-ledger.js';
import { McpFederationHub } from '../src/federation/ptc-hub.js';
import { SessionManager } from '../src/session/session-manager.js';
import { SessionBindingRegistry } from '../src/session/session-registry.js';
import { SandboxTelemetryCollector } from '../src/telemetry/collector.js';
import { readAggregatedTelemetry, resolveFocusedSession } from '../src/telemetry/reader.js';
import { redactSensitiveText, summarizeInvocationText } from '../src/telemetry/redactor.js';
import { TELEMETRY_SCHEMA_VERSION, type TelemetrySnapshot } from '../src/telemetry/types.js';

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

describe('telemetry redaction', () => {
  it('redacts bearer tokens, URL credentials, JWTs, API keys, and inline secret assignments', () => {
    const raw = [
      'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3OCJ9.signature1234567890',
      'https://alice:topsecret@example.com/api',
      'GH=ghp_1234567890abcdef1234567890abcdef',
      'OPENAI_API_KEY="sk-proj-abcdef1234567890abcdef"',
      'password=my_secret_value',
    ].join(' ');

    const redacted = redactSensitiveText(raw);
    expect(redacted).not.toContain('topsecret');
    expect(redacted).not.toContain('ghp_1234567890');
    expect(redacted).not.toContain('sk-proj-abcdef');
    expect(redacted).not.toContain('my_secret_value');
    expect(redacted).not.toContain('signature1234567890');
    expect(redacted).toContain('[REDACTED]');
  });

  it('picks the first non-comment line, redacts secrets, and bounds length to maxLen', () => {
    const script = [
      '// setup script',
      '# another comment',
      `const token = "sk-live-secret1234567890abcdef"; console.log("${'x'.repeat(200)}");`,
    ].join('\n');

    const summary = summarizeInvocationText(script, 80);
    expect(summary.length).toBeLessThanOrEqual(80);
    expect(summary.endsWith('…')).toBe(true);
    expect(summary).not.toContain('sk-live-secret');
    expect(summary).toContain('[REDACTED]');
  });
});

describe('SandboxTelemetryCollector and cross-process reader', () => {
  it('captures live calls, audit events, overlay dirty counts, /tmp usage, and cleans up snapshot on dispose', async () => {
    const tmp = makeTempDir('nanoneko-telemetry-');
    const ws = path.join(tmp, 'ws');
    const instancesDir = path.join(tmp, 'instances');
    const sessionsDir = path.join(tmp, 'sessions');
    fs.mkdirSync(ws, { recursive: true });
    fs.writeFileSync(path.join(ws, 'hello.txt'), 'world', 'utf8');

    const registry = new SessionBindingRegistry(sessionsDir);
    const ledger = new HandoffLedger({
      ledgerPath: path.join(tmp, 'handoff.json'),
      globalAgyMcpConfigPath: path.join(tmp, 'mcp_config.json'),
    });
    const hub = new McpFederationHub({ ledger });

    let collector!: SandboxTelemetryCollector;
    const sessions = new SessionManager({
      registry,
      onSessionAudit: (sid, ev) => collector.recordAudit(sid, ev),
      onSessionStateChange: (sid) => collector.notifySessionStateChanged(sid),
      onSessionCreated: async (s) => {
        await hub.bindSession(s);
      },
    });

    collector = new SandboxTelemetryCollector({
      sessions,
      hub,
      serverVersion: '0.1.2',
      instancesDir,
      heartbeatMs: 60_000,
    });

    try {
      const session = await sessions.getOrCreate({ sessionId: 'conv-alpha', workspace: ws });
      session.setWorkspaceSyncMode('staged-cow');

      const callId = collector.beginCall({
        sessionId: session.sessionId,
        tool: 'ptc',
        runtime: 'ts',
        rawPreview: 'API_KEY=my-secret-value-9999\nfs.writeFile("staged.txt", "abc")',
        atomic: true,
      });

      // Verify in-flight state + awaiting approval tracking
      collector.setAwaitingApproval(session.sessionId, {
        kind: 'network',
        target: 'api.example.com',
      });
      const duringSnap = collector.getLiveSnapshot();
      const duringSess = duringSnap.sessions[0]!;
      expect(duringSess.state).toBe('awaiting-approval');
      expect(duringSess.inFlight).toHaveLength(1);
      expect(duringSess.inFlight[0]!.summary).not.toContain('my-secret-value-9999');

      collector.clearAwaitingApproval(session.sessionId);
      collector.markCallEscalated(callId, 'os', 'bash');

      const res = await session.execPtc({
        code: 'fs.writeFile("staged.txt", "staged content"); fs.writeFile("/tmp/scratch.bin", "1234567890"); return 42;',
        language: 'ts',
      });
      expect(res.exitCode).toBe(0);

      collector.endCall({
        callId,
        runtime: 'ts',
        exitCode: 0,
        ok: true,
        durationMs: res.durationMs,
        escalatedFrom: 'bash',
      });

      collector.recordAudit(session.sessionId, {
        ts: Date.now(),
        kind: 'fs.denied',
        path: '/home/agent/workspace/.env',
        op: 'read',
        reason: 'workspace secret denied',
      });

      collector.flushNow();
      expect(fs.existsSync(collector.snapshotFilePath)).toBe(true);

      const diskRaw = fs.readFileSync(collector.snapshotFilePath, 'utf8');
      expect(diskRaw).not.toContain('my-secret-value-9999');

      const snap = collector.getLiveSnapshot();
      expect(snap.sessions).toHaveLength(1);
      const sess = snap.sessions[0]!;
      expect(sess.state).toBe('idle');
      expect(sess.occupancy.overlayDirty.added).toBe(1);
      expect(sess.occupancy.overlayDirty.total).toBe(1);
      expect(sess.occupancy.tmp.usedBytes).toBeGreaterThanOrEqual(10);
      expect(sess.occupancy.tmp.usedNodes).toBeGreaterThanOrEqual(1);
      expect(sess.counters.totalCalls).toBe(1);
      expect(sess.counters.escalations).toBe(1);
      expect(sess.counters.policyDenials).toBe(1);
      expect(snap.recentCalls[0]!.ok).toBe(true);
      expect(snap.recentAudit.some((e) => e.kind === 'fs.denied')).toBe(true);
    } finally {
      collector.dispose();
      await sessions.disposeAll();
      await hub.close();
    }

    expect(fs.existsSync(collector.snapshotFilePath)).toBe(false);
  });

  it('merges cross-process snapshots, prunes stale/dead PID files, and resolves subagent bindings', () => {
    const tmp = makeTempDir('nanoneko-reader-');
    const instancesDir = path.join(tmp, 'instances');
    const sessionsDir = path.join(tmp, 'sessions');
    fs.mkdirSync(instancesDir, { recursive: true });
    fs.mkdirSync(sessionsDir, { recursive: true });

    const now = Date.now();
    const makeFakeSnap = (
      pid: number,
      sessionId: string,
      updatedAt: number,
    ): TelemetrySnapshot => ({
      schemaVersion: TELEMETRY_SCHEMA_VERSION,
      instanceId: `nk-${pid}`,
      pid,
      updatedAt,
      serverVersion: '0.1.2',
      process: {
        pid,
        startedAt: now - 10_000,
        uptimeMs: 10_000,
        nodeVersion: process.versions.node,
        platform: `${process.platform}-${process.arch}`,
        rssBytes: 64 * 1024 * 1024,
        heapUsedBytes: 24 * 1024 * 1024,
        heapTotalBytes: 32 * 1024 * 1024,
        externalBytes: 1024 * 1024,
        arrayBuffersBytes: 2 * 1024 * 1024,
        cpuPercent: 1.5,
      },
      sessions: [
        {
          sessionId,
          primaryWorkspaceHostDir: path.join(tmp, `ws-${sessionId}`),
          workspaceGuestPath: '/home/agent/workspace',
          state: 'idle',
          createdAt: now - 5_000,
          lastActivityAt: now - 1_000,
          workspaceSync: 'auto-commit',
          networkMode: 'allow',
          grantedNetworkDomains: [],
          osSandbox: { enabled: true, backend: 'auto', available: true, booted: false },
          toolboxes: [],
          ptcNamespaces: [],
          mounts: [],
          snapshots: [],
          occupancy: {
            overlayDirty: { added: 0, modified: 0, deleted: 0, total: 0 },
            snapshotCount: 0,
            mountCount: 2,
            shadowAliasCount: 0,
            tmp: { usedBytes: 0, maxBytes: 64 * 1024 * 1024, usedNodes: 0, maxNodes: 4096 },
          },
          counters: {
            totalCalls: 3,
            errorCalls: 0,
            ptcSubCalls: 1,
            escalations: 0,
            policyDenials: 0,
            avgDurationMs: 12.5,
          },
          inFlight: [],
          warnings: [],
        },
      ],
      federatedServers: [],
      recentCalls: [],
      recentAudit: [],
    });

    const remoteLive = makeFakeSnap(44444, 'root-conv-1', now - 1_000);
    const deadProc = makeFakeSnap(999999, 'dead-conv', now - 1_000);
    const localLive = makeFakeSnap(process.pid, 'local-conv', now);

    fs.writeFileSync(path.join(instancesDir, '44444.json'), JSON.stringify(remoteLive), 'utf8');
    fs.writeFileSync(path.join(instancesDir, '999999.json'), JSON.stringify(deadProc), 'utf8');

    // Bind subagent conversation ID to root-conv-1
    const registry = new SessionBindingRegistry(sessionsDir);
    registry.writeBinding({
      sessionId: 'subagent-conv-9',
      rootConversationId: 'root-conv-1',
      conversationId: 'subagent-conv-9',
      workspacePaths: [path.join(tmp, 'ws-root-conv-1')],
      cwd: path.join(tmp, 'ws-root-conv-1'),
      updatedAt: now,
    });

    const agg = readAggregatedTelemetry({
      instancesDir,
      localSnapshot: localLive,
      nowMs: now,
      pruneStale: true,
      isPidAlive: (pid) => pid === process.pid || pid === 44444,
    });

    expect(agg.instances.map((i) => i.pid)).toEqual([process.pid, 44444]);
    expect(agg.totalSessions).toBe(2);
    expect(agg.staleFilesPruned).toBe(1);
    expect(fs.existsSync(path.join(instancesDir, '999999.json'))).toBe(false);

    const subMatch = resolveFocusedSession(agg, {
      conversationId: 'subagent-conv-9',
      sessionsDir,
      allowLatestFallback: false,
    });
    expect(subMatch?.session.sessionId).toBe('root-conv-1');
    expect(subMatch?.matchedBy).toBe('conversationId');
  });
});
