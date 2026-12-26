import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { getSessionsDir, getTelemetryInstancesDir } from '../config/defaults.js';
import {
  TELEMETRY_SCHEMA_VERSION,
  type AggregatedTelemetry,
  type FocusedSessionMatch,
  type SessionTelemetry,
  type TelemetrySnapshot,
} from './types.js';

export const DEFAULT_STALE_SNAPSHOT_TTL_MS = 20_000;

export interface ReadAggregatedTelemetryOptions {
  readonly instancesDir?: string;
  readonly localSnapshot?: TelemetrySnapshot;
  readonly staleTtlMs?: number;
  readonly pruneStale?: boolean;
  readonly nowMs?: number;
  readonly isPidAlive?: (pid: number) => boolean;
}

export interface ResolveFocusedSessionHint {
  readonly sessionId?: string;
  readonly conversationId?: string;
  readonly workspaceDir?: string;
  readonly sessionsDir?: string;
  readonly allowLatestFallback?: boolean;
}

/**
 * Check whether an OS process ID is still alive. `EPERM` means the process exists
 * under different credentials and is still running.
 */
export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException | undefined)?.code === 'EPERM';
  }
}

function isValidSnapshot(raw: unknown): raw is TelemetrySnapshot {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const obj = raw as Partial<TelemetrySnapshot>;
  return (
    obj.schemaVersion === TELEMETRY_SCHEMA_VERSION &&
    typeof obj.pid === 'number' &&
    Number.isInteger(obj.pid) &&
    obj.pid > 0 &&
    typeof obj.updatedAt === 'number' &&
    Array.isArray(obj.sessions) &&
    Boolean(obj.process) &&
    typeof obj.process === 'object'
  );
}

function normalizePathForCompare(p: string): string {
  const resolved = path.resolve(p).replace(/[\\/]+$/, '');
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function getCandidateSessionDirs(explicitSessionsDir?: string): string[] {
  if (explicitSessionsDir) {
    return [path.resolve(explicitSessionsDir)];
  }
  const geminiBase = process.env.ANTIGRAVITY_GEMINI_DIR?.trim()
    ? path.resolve(process.env.ANTIGRAVITY_GEMINI_DIR.trim())
    : path.join(os.homedir(), '.gemini');
  return Array.from(
    new Set([
      getSessionsDir(),
      path.join(geminiBase, 'antigravity-cli', 'plugin_data', 'nanoneko', 'sessions'),
      path.join(geminiBase, 'antigravity', 'plugin_data', 'nanoneko', 'sessions'),
    ]),
  );
}

function tryResolveRootSessionFromBinding(
  conversationId: string,
  explicitSessionsDir?: string,
): string | undefined {
  const safeName = conversationId.replace(/[^a-zA-Z0-9._-]/g, '_');
  for (const sessionsDir of getCandidateSessionDirs(explicitSessionsDir)) {
    const filePath = path.join(sessionsDir, `${safeName}.json`);
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as {
        sessionId?: unknown;
        rootConversationId?: unknown;
      };
      if (typeof parsed.rootConversationId === 'string' && parsed.rootConversationId.trim()) {
        return parsed.rootConversationId.trim();
      }
      if (typeof parsed.sessionId === 'string' && parsed.sessionId.trim()) {
        return parsed.sessionId.trim();
      }
    } catch {
      // Try next candidate sessions directory
    }
  }
  return undefined;
}

/**
 * Merge an optional in-memory local Telemetry Snapshot (zero disk lag) with all live
 * per-PID Telemetry Snapshot files under `${PLUGIN_DATA}/telemetry/instances/`, pruning
 * dead or expired files cleanly.
 */
export function readAggregatedTelemetry(
  opts: ReadAggregatedTelemetryOptions = {},
): AggregatedTelemetry {
  const nowMs = opts.nowMs ?? Date.now();
  const staleTtlMs = opts.staleTtlMs ?? DEFAULT_STALE_SNAPSHOT_TTL_MS;
  const pruneStale = opts.pruneStale ?? true;
  const checkAlive = opts.isPidAlive ?? isProcessAlive;
  const instancesDir = path.resolve(opts.instancesDir ?? getTelemetryInstancesDir());
  const localPid = opts.localSnapshot?.pid;

  const byPid = new Map<number, TelemetrySnapshot>();
  if (opts.localSnapshot) {
    byPid.set(opts.localSnapshot.pid, opts.localSnapshot);
  }

  let staleFilesPruned = 0;

  try {
    if (fs.existsSync(instancesDir)) {
      for (const name of fs.readdirSync(instancesDir)) {
        if (!name.endsWith('.json')) continue;
        const filePath = path.join(instancesDir, name);
        let parsed: unknown;
        try {
          parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        } catch {
          // Ignore transient partial/corrupt files; prune only if visibly stale.
          try {
            const st = fs.statSync(filePath);
            if (pruneStale && nowMs - st.mtimeMs > staleTtlMs) {
              fs.rmSync(filePath, { force: true });
              staleFilesPruned++;
            }
          } catch {
            // ignore
          }
          continue;
        }

        if (!isValidSnapshot(parsed)) {
          continue;
        }

        if (localPid !== undefined && parsed.pid === localPid) {
          continue;
        }

        const ageMs = nowMs - parsed.updatedAt;
        const alive = checkAlive(parsed.pid);
        if (!alive || ageMs > staleTtlMs) {
          if (pruneStale && (!alive || ageMs > staleTtlMs * 2)) {
            try {
              fs.rmSync(filePath, { force: true });
              staleFilesPruned++;
            } catch {
              // best-effort pruning
            }
          }
          continue;
        }

        const existing = byPid.get(parsed.pid);
        if (!existing || parsed.updatedAt > existing.updatedAt) {
          byPid.set(parsed.pid, parsed);
        }
      }
    }
  } catch {
    // Fail open when telemetry directory is unreadable
  }

  const instances = Array.from(byPid.values()).sort((a, b) => {
    if (localPid !== undefined) {
      if (a.pid === localPid) return -1;
      if (b.pid === localPid) return 1;
    }
    return b.updatedAt - a.updatedAt;
  });

  let totalSessions = 0;
  let activeCallsCount = 0;
  let totalRssBytes = 0;
  for (const inst of instances) {
    totalSessions += inst.sessions.length;
    totalRssBytes += inst.process.rssBytes;
    for (const s of inst.sessions) {
      activeCallsCount += s.inFlight.length;
    }
  }

  return {
    generatedAt: nowMs,
    ...(localPid !== undefined ? { localPid } : {}),
    instances,
    totalSessions,
    activeCallsCount,
    totalRssBytes,
    staleFilesPruned,
  };
}

/**
 * Resolve the most relevant Session for a CLI statusLine payload or focused monitor view.
 */
export function resolveFocusedSession(
  aggregated: AggregatedTelemetry,
  hint: ResolveFocusedSessionHint = {},
): FocusedSessionMatch | undefined {
  const allPairs: Array<{ instance: TelemetrySnapshot; session: SessionTelemetry }> = [];
  for (const instance of aggregated.instances) {
    for (const session of instance.sessions) {
      allPairs.push({ instance, session });
    }
  }
  if (allPairs.length === 0) return undefined;

  const targetSessionId = hint.sessionId?.trim();
  if (targetSessionId) {
    const exact = allPairs.find((p) => p.session.sessionId === targetSessionId);
    if (exact) return { ...exact, matchedBy: 'sessionId' };
  }

  const convId = hint.conversationId?.trim();
  if (convId) {
    const directConv = allPairs.find((p) => p.session.sessionId === convId);
    if (directConv) return { ...directConv, matchedBy: 'conversationId' };

    const mappedRoot = tryResolveRootSessionFromBinding(convId, hint.sessionsDir);
    if (mappedRoot) {
      const rootMatch = allPairs.find((p) => p.session.sessionId === mappedRoot);
      if (rootMatch) return { ...rootMatch, matchedBy: 'conversationId' };
    }
  }

  const workspaceDir = hint.workspaceDir?.trim();
  if (workspaceDir) {
    const normTarget = normalizePathForCompare(workspaceDir);
    const wsMatches = allPairs
      .filter((p) => normalizePathForCompare(p.session.primaryWorkspaceHostDir) === normTarget)
      .sort((a, b) => b.session.lastActivityAt - a.session.lastActivityAt);
    if (wsMatches[0]) {
      return { ...wsMatches[0], matchedBy: 'workspace' };
    }
  }

  if (hint.allowLatestFallback !== false) {
    allPairs.sort((a, b) => {
      if (a.session.inFlight.length !== b.session.inFlight.length) {
        return b.session.inFlight.length - a.session.inFlight.length;
      }
      return b.session.lastActivityAt - a.session.lastActivityAt;
    });
    return { ...allPairs[0]!, matchedBy: 'latest' };
  }

  return undefined;
}
