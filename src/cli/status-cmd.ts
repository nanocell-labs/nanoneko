import { getSessionsDir, getTelemetryInstancesDir } from '../config/defaults.js';
import { readAggregatedTelemetry, resolveFocusedSession } from '../telemetry/reader.js';
import type { AggregatedTelemetry } from '../telemetry/types.js';
import { formatCompactBytes, formatCompactDuration } from './statusline-renderer.js';

export interface FormatStatusReportOptions {
  readonly sessionId?: string;
  readonly color?: boolean;
  readonly nowMs?: number;
  readonly sessionsDir?: string;
}

const C = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  red: '\x1b[31m',
  cyan: '\x1b[36m',
} as const;

function col(text: string, code: string, enabled: boolean): string {
  return enabled ? `${code}${text}${C.reset}` : text;
}

/**
 * Format a live human-readable terminal snapshot of all local Nanoneko MCP servers,
 * bound Sessions, resource occupancy, and active/recent calls.
 */
export function formatTerminalStatusReport(
  aggregated: AggregatedTelemetry,
  opts: FormatStatusReportOptions = {},
): string {
  const color = opts.color ?? false;
  const nowMs = opts.nowMs ?? aggregated.generatedAt;
  const lines: string[] = [];

  lines.push(
    col(
      `Nanoneko Sandbox Monitor  (${aggregated.instances.length} server(s) · ${aggregated.totalSessions} session(s) · ${aggregated.activeCallsCount} active · RSS ${formatCompactBytes(aggregated.totalRssBytes)})`,
      C.bold,
      color,
    ),
  );

  if (aggregated.instances.length === 0) {
    lines.push(col('  No live Nanoneko MCP server instances detected.', C.dim, color));
    return `${lines.join('\n')}\n`;
  }

  const focused = opts.sessionId
    ? resolveFocusedSession(aggregated, {
        sessionId: opts.sessionId,
        sessionsDir: opts.sessionsDir ?? getSessionsDir(),
        allowLatestFallback: false,
      })
    : undefined;

  for (const inst of aggregated.instances) {
    const fedConn = inst.federatedServers.filter((s) => s.status === 'connected').length;
    lines.push('');
    lines.push(
      `Server PID ${col(String(inst.pid), C.bold, color)}  RSS=${formatCompactBytes(inst.process.rssBytes)} (heap ${formatCompactBytes(inst.process.heapUsedBytes)}, buf ${formatCompactBytes(inst.process.arrayBuffersBytes)})  CPU=${inst.process.cpuPercent.toFixed(1)}%  uptime=${formatCompactDuration(inst.process.uptimeMs)}  mcp=${fedConn}/${inst.federatedServers.length}`,
    );

    const sessions = focused
      ? inst.sessions.filter((s) => s.sessionId === focused.session.sessionId)
      : inst.sessions;

    if (sessions.length === 0) {
      lines.push(col('  (standby — no bound sessions)', C.dim, color));
      continue;
    }

    for (const s of sessions) {
      const stateColor =
        s.state === 'running' ? C.cyan : s.state === 'awaiting-approval' ? C.yellow : C.green;
      const osBadge = !s.osSandbox.enabled
        ? 'off'
        : s.osSandbox.booted
          ? `booted:${s.osSandbox.backend}`
          : s.osSandbox.available
            ? `standby:${s.osSandbox.backend}`
            : 'unavailable';
      const dirty = s.occupancy.overlayDirty;
      const dirtyText =
        dirty.total === 0
          ? 'clean'
          : col(`+${dirty.added} ~${dirty.modified} -${dirty.deleted}`, C.yellow, color);
      const netText =
        s.grantedNetworkDomains.length > 0
          ? `${s.networkMode}(${s.grantedNetworkDomains.length})`
          : s.networkMode;

      lines.push(
        `  ${col(`[${s.state}]`, stateColor, color)} ${s.sessionId}  ${col(s.primaryWorkspaceHostDir, C.dim, color)}`,
      );
      lines.push(
        `    sync=${s.workspaceSync}  net=${netText}  os=${osBadge}  overlay=${dirtyText}  snaps=${s.occupancy.snapshotCount}  mounts=${s.occupancy.mountCount}(+${s.occupancy.shadowAliasCount} alias)  /tmp=${formatCompactBytes(s.occupancy.tmp.usedBytes)}/${formatCompactBytes(s.occupancy.tmp.maxBytes)} (${s.occupancy.tmp.usedNodes}/${s.occupancy.tmp.maxNodes})`,
      );
      lines.push(
        `    calls=${s.counters.totalCalls}  err=${s.counters.errorCalls}  ptc=${s.counters.ptcSubCalls}  escalations=${s.counters.escalations}  denied=${s.counters.policyDenials}  avg=${formatCompactDuration(s.counters.avgDurationMs)}`,
      );

      for (const active of s.inFlight) {
        const elapsed = formatCompactDuration(nowMs - active.startedAt);
        const rt = active.runtime ? `${active.tool}:${active.runtime}` : active.tool;
        lines.push(
          `    ${col('▸ LIVE', C.cyan, color)} ${rt} (${elapsed})${
            active.escalatedFrom ? ` [from ${active.escalatedFrom}]` : ''
          }${
            active.awaitingApproval
              ? col(
                  ` [awaiting ${active.awaitingApproval.kind}: ${active.awaitingApproval.target}]`,
                  C.yellow,
                  color,
                )
              : ''
          }${active.summary ? `  ${active.summary}` : ''}`,
        );
      }
    }

    const recent = inst.recentCalls
      .filter((c) => !focused || c.sessionId === focused.session.sessionId)
      .slice(0, 5);
    if (recent.length > 0) {
      lines.push(col('  Recent calls:', C.dim, color));
      for (const r of recent) {
        const status = r.ok ? col('OK', C.green, color) : col(`EXIT ${r.exitCode}`, C.red, color);
        const rt = r.runtime ? `${r.tool}:${r.runtime}` : r.tool;
        lines.push(
          `    ${status}  ${rt}  ${formatCompactDuration(r.durationMs)}${r.summary ? `  ${r.summary}` : ''}`,
        );
      }
    }
  }

  return `${lines.join('\n')}\n`;
}

export async function runWatchStatusLoop(opts: {
  readonly intervalMs?: number;
  readonly sessionId?: string;
  readonly instancesDir?: string;
  readonly sessionsDir?: string;
  readonly write?: (text: string) => void;
}): Promise<number> {
  const intervalMs = Math.max(250, Math.floor(opts.intervalMs ?? 1000));
  const instancesDir = opts.instancesDir ?? getTelemetryInstancesDir();
  const sessionsDir = opts.sessionsDir ?? getSessionsDir();
  const write = opts.write ?? ((text: string) => process.stdout.write(text));
  const color = process.stdout.isTTY && process.env.NO_COLOR === undefined;

  const renderFrame = () => {
    const aggregated = readAggregatedTelemetry({ instancesDir, pruneStale: true });
    const body = formatTerminalStatusReport(aggregated, {
      sessionId: opts.sessionId,
      color,
      sessionsDir,
    });
    const footer = col(
      `\nRefreshing every ${intervalMs}ms — press Ctrl+C to exit.\n`,
      C.dim,
      color,
    );
    write(`\x1b[2J\x1b[H${body}${footer}`);
  };

  renderFrame();
  return new Promise<number>((resolve) => {
    const timer = setInterval(renderFrame, intervalMs);
    const stop = () => {
      clearInterval(timer);
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
      resolve(0);
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  });
}
