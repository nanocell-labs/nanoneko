import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { AuditEvent } from '@nanocell/core';
import { getTelemetryInstancesDir, writeJsonAtomic } from '../config/defaults.js';
import type { McpFederationHub } from '../federation/ptc-hub.js';
import type { SandboxSession } from '../session/sandbox-session.js';
import type { SessionManager } from '../session/session-manager.js';
import { redactTarget, summarizeInvocationText } from './redactor.js';
import {
  TELEMETRY_SCHEMA_VERSION,
  type AuditFeedEntry,
  type ElicitationWaitState,
  type FederatedServerTelemetry,
  type InFlightCall,
  type ProcessMetrics,
  type RecentCallRecord,
  type SessionRuntimeState,
  type SessionTelemetry,
  type SyncDiffCounts,
  type TelemetrySnapshot,
} from './types.js';

const MAX_RECENT_CALLS = 80;
const MAX_RECENT_AUDIT = 120;
const DEFAULT_FLUSH_THROTTLE_MS = 200;
const DEFAULT_HEARTBEAT_MS = 5_000;

export interface TelemetryCollectorOptions {
  readonly sessions: SessionManager;
  readonly hub: McpFederationHub;
  readonly serverVersion: string;
  readonly instancesDir?: string;
  readonly flushThrottleMs?: number;
  readonly heartbeatMs?: number;
  readonly persistToDisk?: boolean;
}

export interface BeginCallParams {
  readonly sessionId: string;
  readonly tool: string;
  readonly runtime?: string;
  readonly rawPreview?: string;
  readonly atomic?: boolean;
}

export interface EndCallParams {
  readonly callId: string;
  readonly runtime?: string;
  readonly exitCode: number;
  readonly ok: boolean;
  readonly durationMs: number;
  readonly escalatedFrom?: string;
  readonly rolledBack?: boolean;
  readonly stdoutTruncated?: boolean;
  readonly stderrTruncated?: boolean;
  readonly syncDiff?: SyncDiffCounts;
  readonly blockedDomains?: readonly string[];
}

interface MutableSessionCounters {
  totalCalls: number;
  errorCalls: number;
  ptcSubCalls: number;
  escalations: number;
  policyDenials: number;
  totalDurationMs: number;
  lastActivityAt: number;
}

function formatAuditEntry(sessionId: string, ev: AuditEvent): AuditFeedEntry {
  switch (ev.kind) {
    case 'exec.start':
      return {
        ts: ev.ts,
        sessionId,
        kind: ev.kind,
        target: redactTarget(ev.component),
        detail: ev.args.length > 0 ? redactTarget(ev.args.slice(0, 3).join(' '), 64) : undefined,
      };
    case 'exec.end':
      return {
        ts: ev.ts,
        sessionId,
        kind: ev.kind,
        target: redactTarget(ev.component),
        ok: ev.exitCode === 0,
        durationMs: ev.durationMs,
        detail: `exit=${ev.exitCode}`,
      };
    case 'exec.timeout':
      return {
        ts: ev.ts,
        sessionId,
        kind: ev.kind,
        target: redactTarget(ev.component),
        ok: false,
        detail: `timeout=${ev.timeoutMs}ms`,
      };
    case 'exec.abort':
      return {
        ts: ev.ts,
        sessionId,
        kind: ev.kind,
        target: redactTarget(ev.component),
        ok: false,
      };
    case 'tool.call':
      return {
        ts: ev.ts,
        sessionId,
        kind: ev.kind,
        target: redactTarget(ev.command),
        ok: ev.exitCode === 0,
        durationMs: ev.durationMs,
        detail: `exit=${ev.exitCode}`,
      };
    case 'ptc.call':
      return {
        ts: ev.ts,
        sessionId,
        kind: ev.kind,
        target: redactTarget(ev.tool),
        ok: ev.ok,
        durationMs: ev.durationMs,
      };
    case 'fs.denied':
      return {
        ts: ev.ts,
        sessionId,
        kind: ev.kind,
        target: redactTarget(ev.path),
        ok: false,
        detail: `${ev.op}: ${redactTarget(ev.reason, 64)}`,
      };
    case 'fs.quota':
      return {
        ts: ev.ts,
        sessionId,
        kind: ev.kind,
        target: redactTarget(ev.path),
        ok: false,
        detail: redactTarget(ev.limit, 64),
      };
    case 'stream.truncated':
      return {
        ts: ev.ts,
        sessionId,
        kind: ev.kind,
        target: ev.stream,
        detail: `max=${ev.maxBytes}B`,
      };
    case 'mount.requested':
    case 'mount.granted':
      return {
        ts: ev.ts,
        sessionId,
        kind: ev.kind,
        target: redactTarget(ev.guestPath || ev.hostDir),
        ok: true,
        detail: `mode=${ev.mode}`,
      };
    case 'mount.denied':
      return {
        ts: ev.ts,
        sessionId,
        kind: ev.kind,
        target: redactTarget(ev.guestPath || ev.hostDir),
        ok: false,
        detail: ev.reason ? redactTarget(ev.reason, 64) : undefined,
      };
    case 'mount.unmounted':
      return {
        ts: ev.ts,
        sessionId,
        kind: ev.kind,
        target: redactTarget(ev.guestPath),
        ok: true,
      };
  }
}

/**
 * In-process telemetry collector for a single live `nanoneko` MCP server.
 * Maintains zero-lag in-memory state for same-process MCP App polling and publishes
 * throttled atomic per-PID Telemetry Snapshots for cross-process CLI & App consumers.
 */
export class SandboxTelemetryCollector {
  readonly instanceId: string;
  readonly instancesDir: string;
  readonly snapshotFilePath: string;

  private readonly sessions: SessionManager;
  private readonly hub: McpFederationHub;
  private readonly serverVersion: string;
  private readonly persistToDisk: boolean;
  private readonly flushThrottleMs: number;
  private readonly heartbeatMs: number;
  private readonly startedAt = Date.now();

  private readonly inFlightById = new Map<string, InFlightCall>();
  private readonly sessionCounters = new Map<string, MutableSessionCounters>();
  private readonly awaitingBySession = new Map<string, ElicitationWaitState>();
  private readonly recentCalls: RecentCallRecord[] = [];
  private readonly recentAudit: AuditFeedEntry[] = [];

  private lastCpuUsage: NodeJS.CpuUsage = process.cpuUsage();
  private lastCpuSampleMs = Date.now();
  private lastCpuPercent = 0;

  private flushTimer: NodeJS.Timeout | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private disposed = false;

  constructor(opts: TelemetryCollectorOptions) {
    this.sessions = opts.sessions;
    this.hub = opts.hub;
    this.serverVersion = opts.serverVersion;
    this.persistToDisk = opts.persistToDisk ?? true;
    this.flushThrottleMs = opts.flushThrottleMs ?? DEFAULT_FLUSH_THROTTLE_MS;
    this.heartbeatMs = opts.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
    this.instanceId = `nk-${process.pid}-${crypto.randomBytes(3).toString('hex')}`;
    this.instancesDir = path.resolve(opts.instancesDir ?? getTelemetryInstancesDir());
    this.snapshotFilePath = path.join(this.instancesDir, `${process.pid}.json`);

    if (this.persistToDisk) {
      this.flushNow();
      this.heartbeatTimer = setInterval(() => {
        if (!this.disposed) {
          this.flushNow();
        }
      }, this.heartbeatMs);
      this.heartbeatTimer.unref?.();
    }
  }

  private getOrInitCounters(sessionId: string): MutableSessionCounters {
    let counters = this.sessionCounters.get(sessionId);
    if (!counters) {
      counters = {
        totalCalls: 0,
        errorCalls: 0,
        ptcSubCalls: 0,
        escalations: 0,
        policyDenials: 0,
        totalDurationMs: 0,
        lastActivityAt: Date.now(),
      };
      this.sessionCounters.set(sessionId, counters);
    }
    return counters;
  }

  beginCall(params: BeginCallParams): string {
    const id = `c-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
    const now = Date.now();
    const counters = this.getOrInitCounters(params.sessionId);
    counters.lastActivityAt = now;

    const call: InFlightCall = {
      id,
      sessionId: params.sessionId,
      tool: params.tool,
      ...(params.runtime ? { runtime: params.runtime } : {}),
      startedAt: now,
      summary: summarizeInvocationText(params.rawPreview ?? params.tool),
      ...(params.atomic !== undefined ? { atomic: params.atomic } : {}),
    };
    this.inFlightById.set(id, call);
    this.flushNow();
    return id;
  }

  markCallEscalated(callId: string, runtime: string, escalatedFrom: string): void {
    const existing = this.inFlightById.get(callId);
    if (!existing) return;
    this.inFlightById.set(callId, {
      ...existing,
      runtime,
      escalatedFrom,
    });
    this.scheduleFlush();
  }

  endCall(params: EndCallParams): void {
    const existing = this.inFlightById.get(params.callId);
    this.inFlightById.delete(params.callId);
    const endedAt = Date.now();
    const sessionId = existing?.sessionId ?? 'unknown';
    const counters = this.getOrInitCounters(sessionId);
    counters.totalCalls += 1;
    if (!params.ok || params.exitCode !== 0) {
      counters.errorCalls += 1;
    }
    if (params.escalatedFrom) {
      counters.escalations += 1;
    }
    counters.totalDurationMs += Math.max(0, params.durationMs);
    counters.lastActivityAt = endedAt;

    const record: RecentCallRecord = {
      id: params.callId,
      sessionId,
      tool: existing?.tool ?? 'unknown',
      ...((params.runtime ?? existing?.runtime)
        ? { runtime: params.runtime ?? existing?.runtime }
        : {}),
      startedAt: existing?.startedAt ?? Math.max(0, endedAt - params.durationMs),
      endedAt,
      durationMs: Math.round(params.durationMs * 10) / 10,
      exitCode: params.exitCode,
      ok: params.ok,
      summary: existing?.summary ?? '',
      ...((params.escalatedFrom ?? existing?.escalatedFrom)
        ? { escalatedFrom: params.escalatedFrom ?? existing?.escalatedFrom }
        : {}),
      ...(existing?.atomic !== undefined ? { atomic: existing.atomic } : {}),
      ...(params.rolledBack ? { rolledBack: true } : {}),
      ...(params.stdoutTruncated ? { stdoutTruncated: true } : {}),
      ...(params.stderrTruncated ? { stderrTruncated: true } : {}),
      ...(params.syncDiff ? { syncDiff: params.syncDiff } : {}),
      ...(params.blockedDomains && params.blockedDomains.length > 0
        ? { blockedDomains: [...params.blockedDomains] }
        : {}),
    };
    this.recentCalls.unshift(record);
    if (this.recentCalls.length > MAX_RECENT_CALLS) {
      this.recentCalls.length = MAX_RECENT_CALLS;
    }
    this.flushNow();
  }

  setAwaitingApproval(sessionId: string, wait: Omit<ElicitationWaitState, 'startedAt'>): void {
    const state: ElicitationWaitState = {
      kind: wait.kind,
      target: redactTarget(wait.target),
      startedAt: Date.now(),
    };
    this.awaitingBySession.set(sessionId, state);
    for (const [id, call] of this.inFlightById) {
      if (call.sessionId === sessionId) {
        this.inFlightById.set(id, { ...call, awaitingApproval: state });
      }
    }
    this.flushNow();
  }

  clearAwaitingApproval(sessionId: string): void {
    if (!this.awaitingBySession.delete(sessionId)) return;
    for (const [id, call] of this.inFlightById) {
      if (call.sessionId === sessionId && call.awaitingApproval) {
        const { awaitingApproval: _removed, ...rest } = call;
        this.inFlightById.set(id, rest);
      }
    }
    this.flushNow();
  }

  recordAudit(sessionId: string, ev: AuditEvent): void {
    const counters = this.getOrInitCounters(sessionId);
    counters.lastActivityAt = ev.ts || Date.now();
    if (ev.kind === 'ptc.call') {
      counters.ptcSubCalls += 1;
    } else if (ev.kind === 'fs.denied' || ev.kind === 'fs.quota' || ev.kind === 'mount.denied') {
      counters.policyDenials += 1;
    }

    const entry = formatAuditEntry(sessionId, ev);
    this.recentAudit.unshift(entry);
    if (this.recentAudit.length > MAX_RECENT_AUDIT) {
      this.recentAudit.length = MAX_RECENT_AUDIT;
    }
    this.scheduleFlush();
  }

  notifySessionStateChanged(sessionId?: string): void {
    if (sessionId) {
      this.getOrInitCounters(sessionId).lastActivityAt = Date.now();
    }
    this.flushNow();
  }

  notifySessionDisposed(sessionId: string): void {
    this.awaitingBySession.delete(sessionId);
    for (const [id, call] of this.inFlightById) {
      if (call.sessionId === sessionId) {
        this.inFlightById.delete(id);
      }
    }
    this.flushNow();
  }

  getLiveSnapshot(): TelemetrySnapshot {
    const now = Date.now();
    const processMetrics = this.sampleProcessMetrics(now);
    const liveSessions = this.sessions.listSessions().map((s) => this.buildSessionTelemetry(s));
    const federatedServers: FederatedServerTelemetry[] = this.hub.pool.listServers().map((srv) => ({
      serverName: srv.serverName,
      status: srv.status,
      toolCount: srv.tools.length,
      ...(srv.error ? { error: redactTarget(srv.error, 120) } : {}),
    }));

    return {
      schemaVersion: TELEMETRY_SCHEMA_VERSION,
      instanceId: this.instanceId,
      pid: process.pid,
      updatedAt: now,
      serverVersion: this.serverVersion,
      process: processMetrics,
      sessions: liveSessions,
      federatedServers,
      recentCalls: [...this.recentCalls],
      recentAudit: [...this.recentAudit],
    };
  }

  scheduleFlush(): void {
    if (this.disposed || !this.persistToDisk || this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      if (!this.disposed) {
        this.flushNow();
      }
    }, this.flushThrottleMs);
    this.flushTimer.unref?.();
  }

  flushNow(): void {
    if (this.disposed || !this.persistToDisk) return;
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    try {
      const snapshot = this.getLiveSnapshot();
      writeJsonAtomic(this.snapshotFilePath, snapshot);
    } catch {
      // Observability persistence must never disrupt sandbox execution
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.persistToDisk) {
      try {
        fs.rmSync(this.snapshotFilePath, { force: true });
      } catch {
        // best-effort cleanup on shutdown
      }
    }
  }

  private sampleProcessMetrics(nowMs: number): ProcessMetrics {
    const mem = process.memoryUsage();
    const elapsedMs = nowMs - this.lastCpuSampleMs;
    if (elapsedMs >= 150) {
      const delta = process.cpuUsage(this.lastCpuUsage);
      const cpuUs = delta.user + delta.system;
      const pct = (cpuUs / (elapsedMs * 1000)) * 100;
      this.lastCpuPercent = Math.round(Math.max(0, pct) * 10) / 10;
      this.lastCpuUsage = process.cpuUsage();
      this.lastCpuSampleMs = nowMs;
    }
    return {
      pid: process.pid,
      startedAt: this.startedAt,
      uptimeMs: Math.max(0, nowMs - this.startedAt),
      nodeVersion: process.versions.node,
      platform: `${process.platform}-${process.arch}`,
      rssBytes: mem.rss,
      heapUsedBytes: mem.heapUsed,
      heapTotalBytes: mem.heapTotal,
      externalBytes: mem.external,
      arrayBuffersBytes: mem.arrayBuffers,
      cpuPercent: this.lastCpuPercent,
    };
  }

  private buildSessionTelemetry(session: SandboxSession): SessionTelemetry {
    const info = session.info();
    const counters = this.getOrInitCounters(session.sessionId);
    const inFlight = Array.from(this.inFlightById.values()).filter(
      (c) => c.sessionId === session.sessionId,
    );
    const awaiting = this.awaitingBySession.get(session.sessionId);

    const state: SessionRuntimeState = awaiting
      ? 'awaiting-approval'
      : inFlight.length > 0
        ? 'running'
        : 'idle';

    const snapshots = session.listSnapshots().map((snap) => ({
      id: snap.id,
      ...(snap.name ? { name: snap.name } : {}),
      createdAt: snap.createdAt,
    }));

    const overlayDirty = session.measureOverlayDirty();
    const tmp = session.measureTmpUsage();

    return {
      sessionId: info.sessionId,
      primaryWorkspaceHostDir: info.primaryWorkspaceHostDir,
      workspaceGuestPath: info.workspaceGuestPath,
      state,
      createdAt: session.createdAt,
      lastActivityAt: Math.max(session.createdAt, counters.lastActivityAt),
      workspaceSync: info.workspaceSync,
      networkMode: info.networkMode,
      grantedNetworkDomains: info.grantedNetworkDomains,
      osSandbox: {
        ...info.osSandbox,
        ...(session.config.os.memoryMiB !== undefined
          ? { memoryMiB: session.config.os.memoryMiB }
          : {}),
        ...(session.config.os.distro ? { distro: session.config.os.distro } : {}),
      },
      toolboxes: session.getLoadedToolboxNames(),
      ptcNamespaces: info.ptcNamespaces,
      mounts: info.mounts,
      snapshots,
      occupancy: {
        overlayDirty,
        snapshotCount: snapshots.length,
        mountCount: info.mounts.length,
        shadowAliasCount: info.shadowAliases.length,
        tmp,
      },
      counters: {
        totalCalls: counters.totalCalls,
        errorCalls: counters.errorCalls,
        ptcSubCalls: counters.ptcSubCalls,
        escalations: counters.escalations,
        policyDenials: counters.policyDenials,
        avgDurationMs:
          counters.totalCalls > 0
            ? Math.round((counters.totalDurationMs / counters.totalCalls) * 10) / 10
            : 0,
      },
      inFlight,
      ...(awaiting ? { awaitingApproval: awaiting } : {}),
      warnings: info.warnings,
    };
  }
}
