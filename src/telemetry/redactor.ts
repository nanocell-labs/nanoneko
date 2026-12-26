export const MAX_SUMMARY_LENGTH = 120;
export const MAX_TARGET_LENGTH = 96;

const REDACTED = '[REDACTED]';

const SECRET_PATTERNS: ReadonlyArray<{ readonly re: RegExp; readonly replace: string }> = [
  // Authorization headers / bearer & basic tokens
  {
    re: /\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{8,}/gi,
    replace: `$1 ${REDACTED}`,
  },
  // URL userinfo credentials (`https://user:pass@host`)
  {
    re: /([a-z][a-z0-9+.-]*:\/\/)([^/\s:@]+:[^/\s@]+)@/gi,
    replace: `$1${REDACTED}@`,
  },
  // JWT tokens (`header.payload.signature`)
  {
    re: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
    replace: REDACTED,
  },
  // Well-known provider API keys & personal access tokens
  {
    re: /\b(?:gh[pousr]_[A-Za-z0-9_]{16,}|github_pat_[A-Za-z0-9_]{20,}|sk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,})\b/g,
    replace: REDACTED,
  },
  // Inline assignments like API_KEY=..., token: "...", password='...'
  {
    re: /\b((?:[A-Z0-9_]*?(?:API_?KEY|ACCESS_?TOKEN|AUTH_?TOKEN|SECRET|PASSWORD|PASSWD|PRIVATE_?KEY|CLIENT_?SECRET|TOKEN|PWD)))\s*([:=])\s*(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s,;&|)`]+)/gi,
    replace: `$1$2${REDACTED}`,
  },
];

/**
 * Redact credentials, tokens, URL passwords, and secret key-value assignments
 * before any snippet enters an in-memory or on-disk Telemetry Snapshot.
 */
export function redactSensitiveText(input: string): string {
  if (!input) return '';
  let text = input;
  for (const { re, replace } of SECRET_PATTERNS) {
    text = text.replace(re, replace);
  }
  return text;
}

function isPureCommentLine(line: string): boolean {
  return (
    line.startsWith('//') ||
    line.startsWith('#') ||
    line.startsWith('/*') ||
    line.startsWith('*') ||
    line.startsWith('*/')
  );
}

/**
 * Produce a redacted, single-line preview capped at `maxLen` characters.
 * Prefers the first non-comment executable line so previews stay informative.
 */
export function summarizeInvocationText(raw: string, maxLen = MAX_SUMMARY_LENGTH): string {
  if (!raw || !raw.trim()) return '';
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length === 0) return '';

  const picked = lines.find((line) => !isPureCommentLine(line)) ?? lines[0]!;
  const collapsed = redactSensitiveText(picked).replace(/\s+/g, ' ').trim();
  if (collapsed.length <= maxLen) return collapsed;
  return `${collapsed.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

/**
 * Redact and bound a short audit target or approval identifier.
 */
export function redactTarget(raw: string, maxLen = MAX_TARGET_LENGTH): string {
  const collapsed = redactSensitiveText(raw).replace(/\s+/g, ' ').trim();
  if (collapsed.length <= maxLen) return collapsed;
  return `${collapsed.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}
