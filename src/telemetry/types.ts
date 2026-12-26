import type { WorkspaceSyncMode } from '@nanocell/harness-runtime';
import type { NetworkPolicyMode, OsSandboxBackendChoice } from '../config/schema.js';

export const TELEMETRY_SCHEMA_VERSION = 1 as const;

export type SessionRuntimeState = 'idle' | 'running' | 'awaiting-approval';

export interface ProcessMetrics {
  readonly pid: number;
  readonly startedAt: number;
  readonly uptimeMs: number;
  readonly nodeVersion: string;
  readonly platform: string;
  readonly rssBytes: number;
  readonly heapUsedBytes: number;
  readonly heapTotalBytes: number;
  readonly externalBytes: number;
  readonly arrayBuffersBytes: number;
  readonly cpuPercent: number;
}

export interface ElicitationWaitState {
  readonly kind: 'mount' | 'network';
  readonly target: string;
  readonly startedAt: number;
}

export interface InFlightCall {
  readonly id: string;
  readonly sessionId: string;
  readonly tool: string;
  readonly runtime?: string;
  readonly startedAt: number;
  readonly summary: string;
  readonly atomic?: boolean;
  readonly escalatedFrom?: string;
  readonly awaitingApproval?: ElicitationWaitState;
}

export interface SyncDiffCounts {
  readonly added: number;
  readonly modified: number;
  readonly deleted: number;
}

export interface RecentCallRecord {
  readonly id: string;
  readonly sessionId: string;
  readonly tool: string;
  readonly runtime?: string;
  readonly startedAt: number;
  readonly endedAt: number;
  readonly durationMs: number;
  readonly exitCode: number;
  readonly ok: boolean;
  readonly summary: string;
  readonly escalatedFrom?: string;
  readonly atomic?: boolean;
  readonly rolledBack?: boolean;
  readonly stdoutTruncated?: boolean;
  readonly stderrTruncated?: boolean;
  readonly syncDiff?: SyncDiffCounts;
  readonly blockedDomains?: readonly string[];
}

export interface AuditFeedEntry {
  readonly ts: number;
  readonly sessionId: string;
  readonly kind: string;
  readonly target: string;
  readonly detail?: string;
  readonly ok?: boolean;
  readonly durationMs?: number;
}

export interface TmpUsageMetrics {
  readonly usedBytes: number;
  readonly maxBytes: number;
  readonly usedNodes: number;
  readonly maxNodes: number;
  readonly truncatedScan?: boolean;
}

export interface OverlayDirtyMetrics {
  readonly added: number;
  readonly modified: number;
  readonly deleted: number;
  readonly total: number;
}

export interface SessionOccupancyMetrics {
  readonly overlayDirty: OverlayDirtyMetrics;
  readonly snapshotCount: number;
  readonly mountCount: number;
  readonly shadowAliasCount: number;
  readonly tmp: TmpUsageMetrics;
}

export interface SessionCallCounters {
  readonly totalCalls: number;
  readonly errorCalls: number;
  readonly ptcSubCalls: number;
  readonly escalations: number;
  readonly policyDenials: number;
  readonly avgDurationMs: number;
}

export interface SessionMountTelemetry {
  readonly kind: string;
  readonly guestPath: string;
  readonly hostDir?: string;
  readonly mode: string;
  readonly aliases: readonly string[];
}

export interface SessionSnapshotTelemetry {
  readonly id: string;
  readonly name?: string;
  readonly createdAt: number;
}

export interface SessionTelemetry {
  readonly sessionId: string;
  readonly primaryWorkspaceHostDir: string;
  readonly workspaceGuestPath: string;
  readonly state: SessionRuntimeState;
  readonly createdAt: number;
  readonly lastActivityAt: number;
  readonly workspaceSync: WorkspaceSyncMode;
  readonly networkMode: NetworkPolicyMode;
  readonly grantedNetworkDomains: readonly string[];
  readonly osSandbox: {
    readonly enabled: boolean;
    readonly backend: OsSandboxBackendChoice;
    readonly available: boolean;
    readonly booted: boolean;
    readonly memoryMiB?: number;
    readonly distro?: string;
  };
  readonly toolboxes: readonly string[];
  readonly ptcNamespaces: readonly string[];
  readonly mounts: readonly SessionMountTelemetry[];
  readonly snapshots: readonly SessionSnapshotTelemetry[];
  readonly occupancy: SessionOccupancyMetrics;
  readonly counters: SessionCallCounters;
  readonly inFlight: readonly InFlightCall[];
  readonly awaitingApproval?: ElicitationWaitState;
  readonly warnings: readonly string[];
}

export interface FederatedServerTelemetry {
  readonly serverName: string;
  readonly status: string;
  readonly toolCount: number;
  readonly error?: string;
}

export interface TelemetrySnapshot {
  readonly schemaVersion: typeof TELEMETRY_SCHEMA_VERSION;
  readonly instanceId: string;
  readonly pid: number;
  readonly updatedAt: number;
  readonly serverVersion: string;
  readonly process: ProcessMetrics;
  readonly sessions: readonly SessionTelemetry[];
  readonly federatedServers: readonly FederatedServerTelemetry[];
  readonly recentCalls: readonly RecentCallRecord[];
  readonly recentAudit: readonly AuditFeedEntry[];
}

export interface AggregatedTelemetry {
  readonly generatedAt: number;
  readonly localPid?: number;
  readonly instances: readonly TelemetrySnapshot[];
  readonly totalSessions: number;
  readonly activeCallsCount: number;
  readonly totalRssBytes: number;
  readonly staleFilesPruned: number;
}

export interface FocusedSessionMatch {
  readonly instance: TelemetrySnapshot;
  readonly session: SessionTelemetry;
  readonly matchedBy: 'sessionId' | 'conversationId' | 'workspace' | 'latest';
}
