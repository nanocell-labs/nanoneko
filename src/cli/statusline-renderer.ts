import { stripVTControlCharacters } from 'node:util';
import type {
  AggregatedTelemetry,
  SessionTelemetry,
  TelemetrySnapshot,
} from '../telemetry/types.js';
import { resolveFocusedSession } from '../telemetry/reader.js';

export interface CliStatusLineStdin {
  readonly cwd?: string;
  readonly session_id?: string;
  readonly conversation_id?: string;
  readonly workspace?: {
    readonly current_dir?: string;
    readonly project_dir?: string;
  };
  readonly agent_state?: string;
  readonly terminal_width?: number;
}

export interface RenderStatusLineOptions {
  readonly color?: boolean;
  readonly nowMs?: number;
  readonly sessionsDir?: string;
}

const ANSI = {
  reset: '\x1b[0m',
  dim: '\x1b[2m',
  bold: '\x1b[1m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  red: '\x1b[31m',
  cyan: '\x1b[36m',
} as const;

export function stripAnsi(text: string): string {
  return stripVTControlCharacters(text);
}

function paint(text: string, code: string, color: boolean): string {
  return color ? `${code}${text}${ANSI.reset}` : text;
}

export function formatCompactBytes(bytes: number): string {
  const n = Math.max(0, bytes);
  if (n >= 1024 * 1024 * 1024) return `${(n / (1024 * 1024 * 1024)).toFixed(1)}G`;
  if (n >= 1024 * 1024) return `${Math.round(n / (1024 * 1024))}M`;
  if (n >= 1024) return `${Math.round(n / 1024)}K`;
  return `${n}B`;
}

export function formatCompactDuration(ms: number): string {
  const n = Math.max(0, ms);
  if (n >= 60_000) return `${Math.floor(n / 60_000)}m${Math.floor((n % 60_000) / 1000)}s`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}s`;
  return `${Math.round(n)}ms`;
}

function formatSyncSegment(session: SessionTelemetry, color: boolean, compact: boolean): string {
  const d = session.occupancy.overlayDirty;
  if (session.workspaceSync === 'staged-cow') {
    if (d.total === 0) return paint('cow', ANSI.yellow, color);
    const detail = compact
      ? `+${d.total}`
      : [
          d.added > 0 ? `+${d.added}` : '',
          d.modified > 0 ? `~${d.modified}` : '',
          d.deleted > 0 ? `-${d.deleted}` : '',
        ]
          .filter(Boolean)
          .join(' ');
    return paint(`cow(${detail})`, ANSI.yellow, color);
  }
  if (d.total > 0) {
    return paint(`auto(+${d.total})`, ANSI.yellow, color);
  }
  return paint('auto', ANSI.dim, color);
}

function formatNetworkSegment(session: SessionTelemetry, color: boolean): string {
  const grants = session.grantedNetworkDomains.length;
  if (session.networkMode === 'deny') {
    return paint('deny', ANSI.red, color);
  }
  if (session.networkMode === 'ask') {
    return paint(grants > 0 ? `ask(${grants})` : 'ask', ANSI.yellow, color);
  }
  if (session.networkMode === 'bypass') {
    return paint('bypass', ANSI.yellow, color);
  }
  return paint('allow', ANSI.dim, color);
}

function formatActivitySegment(
  session: SessionTelemetry,
  nowMs: number,
  color: boolean,
): { dot: string; label: string } {
  if (session.awaitingApproval) {
    const dot = paint('▲', ANSI.yellow, color);
    const label = paint(`wait:${session.awaitingApproval.kind}`, ANSI.yellow, color);
    return { dot, label };
  }
  const active = session.inFlight[0];
  if (active) {
    const elapsed = formatCompactDuration(nowMs - active.startedAt);
    const rt = active.runtime ? `${active.tool}:${active.runtime}` : active.tool;
    const escHint = active.escalatedFrom ? '↗os' : '';
    const dot = paint('●', ANSI.cyan, color);
    const label = paint(`${rt}${escHint} ${elapsed}`, ANSI.cyan, color);
    return { dot, label };
  }
  const dot = paint('●', ANSI.green, color);
  const osPart =
    session.osSandbox.enabled && session.osSandbox.booted
      ? `core+os:${session.osSandbox.backend}`
      : 'core';
  return { dot, label: paint(osPart, ANSI.dim, color) };
}

function formatStandbyLine(aggregated: AggregatedTelemetry, width: number, color: boolean): string {
  const countTag = aggregated.totalSessions > 0 ? `(${aggregated.totalSessions})` : '';
  const rss = formatCompactBytes(aggregated.totalRssBytes);
  if (aggregated.activeCallsCount > 0) {
    const dot = paint('◌', ANSI.cyan, color);
    const tag = paint(`neko${countTag}`, ANSI.bold, color);
    const active = paint(`${aggregated.activeCallsCount} active`, ANSI.cyan, color);
    return width < 60
      ? `${dot} ${tag} ${active} | ${rss}`
      : `${dot} ${tag} · ${active} · ${paint(rss, ANSI.dim, color)}`;
  }
  const dot = paint('○', ANSI.dim, color);
  const tag = paint(`neko${countTag}`, ANSI.dim, color);
  return width < 55
    ? `${dot} ${tag} · ${paint(rss, ANSI.dim, color)}`
    : `${dot} ${tag} ${paint('standby', ANSI.dim, color)} · ${paint(rss, ANSI.dim, color)}`;
}

function formatFocusedSessionLine(
  instance: TelemetrySnapshot,
  session: SessionTelemetry,
  totalSessions: number,
  width: number,
  nowMs: number,
  color: boolean,
): string {
  const countSuffix = totalSessions > 1 ? `(${totalSessions})` : '';
  const nekoTag = paint(`neko${countSuffix}`, ANSI.bold, color);
  const { dot, label: activity } = formatActivitySegment(session, nowMs, color);
  const rss = formatCompactBytes(instance.process.rssBytes);

  if (width < 70) {
    const sync = formatSyncSegment(session, color, true);
    return `${dot} ${nekoTag} ${activity} | ${sync} | ${paint(rss, ANSI.dim, color)}`;
  }

  const sync = formatSyncSegment(session, color, false);
  const net = formatNetworkSegment(session, color);
  const sep = paint(' · ', ANSI.dim, color);

  if (width < 100) {
    return `${dot} ${nekoTag}${sep}${activity}${sep}${sync}${sep}${net}${sep}${paint(rss, ANSI.dim, color)}`;
  }

  const tmpUsed = session.occupancy.tmp.usedBytes;
  const memPart = tmpUsed > 0 ? `${rss} (/tmp ${formatCompactBytes(tmpUsed)})` : rss;
  const callsPart =
    session.counters.errorCalls > 0
      ? `${session.counters.totalCalls} calls (${paint(`${session.counters.errorCalls} err`, ANSI.red, color)})`
      : `${session.counters.totalCalls} calls`;

  return [
    `${dot} ${nekoTag}`,
    activity,
    sync,
    net,
    paint(memPart, ANSI.dim, color),
    paint(callsPart, ANSI.dim, color),
  ].join(sep);
}

/**
 * Render a single-line, width-adaptive Antigravity CLI `statusLine` segment for Nanoneko.
 * Returns an empty string when no live Nanoneko MCP server process exists so terminals stay clean.
 */
export function renderCliStatusLine(
  stdin: CliStatusLineStdin | null,
  aggregated: AggregatedTelemetry,
  opts: RenderStatusLineOptions = {},
): string {
  if (aggregated.instances.length === 0) {
    return '';
  }

  const color = opts.color ?? true;
  const nowMs = opts.nowMs ?? aggregated.generatedAt ?? Date.now();
  const width =
    typeof stdin?.terminal_width === 'number' &&
    Number.isFinite(stdin.terminal_width) &&
    stdin.terminal_width > 0
      ? Math.floor(stdin.terminal_width)
      : 100;

  const hasHint = Boolean(
    stdin?.conversation_id?.trim() ||
    stdin?.session_id?.trim() ||
    stdin?.workspace?.project_dir?.trim() ||
    stdin?.workspace?.current_dir?.trim() ||
    stdin?.cwd?.trim(),
  );

  const match = resolveFocusedSession(aggregated, {
    conversationId: stdin?.conversation_id ?? stdin?.session_id,
    workspaceDir: stdin?.workspace?.project_dir ?? stdin?.workspace?.current_dir ?? stdin?.cwd,
    sessionsDir: opts.sessionsDir,
    allowLatestFallback: !hasHint,
  });

  if (!match) {
    return formatStandbyLine(aggregated, width, color);
  }

  return formatFocusedSessionLine(
    match.instance,
    match.session,
    aggregated.totalSessions,
    width,
    nowMs,
    color,
  );
}
