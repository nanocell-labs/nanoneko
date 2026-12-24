import * as fs from 'node:fs';
import * as path from 'node:path';
import { getSessionsDir, writeJsonAtomic } from '../config/defaults.js';

const MAX_RETAINED_BINDINGS = 100;
const MAX_BINDING_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export interface SessionBindingRecord {
  readonly sessionId: string;
  readonly rootConversationId: string;
  readonly conversationId: string;
  readonly workspacePaths: readonly string[];
  readonly cwd: string;
  readonly updatedAt: number;
}

function sanitizeFilename(sessionId: string): string {
  return sessionId.replace(/[^a-zA-Z0-9._-]/g, '_');
}

/**
 * Persistent file-backed registry bridging Antigravity's `SessionStart` hook process
 * and the long-lived `nanoneko` MCP server process via `${PLUGIN_DATA}/sessions/`.
 */
export class SessionBindingRegistry {
  readonly sessionsDir: string;

  constructor(sessionsDir = getSessionsDir()) {
    this.sessionsDir = path.resolve(sessionsDir);
  }

  writeBinding(record: SessionBindingRecord): void {
    const filePath = path.join(this.sessionsDir, `${sanitizeFilename(record.sessionId)}.json`);
    writeJsonAtomic(filePath, record);
    writeJsonAtomic(path.join(this.sessionsDir, 'latest.json'), {
      sessionId: record.sessionId,
      updatedAt: record.updatedAt,
    });
    this.pruneOldBindings(record.updatedAt);
  }

  readBinding(sessionId: string): SessionBindingRecord | undefined {
    const filePath = path.join(this.sessionsDir, `${sanitizeFilename(sessionId)}.json`);
    return this.readRecordFile(filePath);
  }

  readLatestBinding(): SessionBindingRecord | undefined {
    const latestPath = path.join(this.sessionsDir, 'latest.json');
    try {
      const raw = JSON.parse(fs.readFileSync(latestPath, 'utf8')) as { sessionId?: unknown };
      if (typeof raw.sessionId === 'string' && raw.sessionId.trim()) {
        return this.readBinding(raw.sessionId);
      }
    } catch {
      // No latest pointer yet
    }
    return undefined;
  }

  private pruneOldBindings(nowMs: number): void {
    try {
      const files: Array<{ filePath: string; mtimeMs: number }> = [];
      for (const name of fs.readdirSync(this.sessionsDir)) {
        if (!name.endsWith('.json') || name === 'latest.json') continue;
        const filePath = path.join(this.sessionsDir, name);
        try {
          const stat = fs.statSync(filePath);
          if (stat.isFile()) {
            files.push({ filePath, mtimeMs: stat.mtimeMs });
          }
        } catch {
          // Ignore concurrent removals.
        }
      }
      files.sort((a, b) => b.mtimeMs - a.mtimeMs);
      for (let i = 0; i < files.length; i++) {
        const item = files[i]!;
        if (i >= MAX_RETAINED_BINDINGS || nowMs - item.mtimeMs > MAX_BINDING_AGE_MS) {
          try {
            fs.rmSync(item.filePath, { force: true });
          } catch {
            // Best-effort pruning.
          }
        }
      }
    } catch {
      // Never fail a SessionStart write on pruning issues.
    }
  }

  private readRecordFile(filePath: string): SessionBindingRecord | undefined {
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<SessionBindingRecord>;
      if (
        typeof parsed.sessionId !== 'string' ||
        !Array.isArray(parsed.workspacePaths)
      ) {
        return undefined;
      }
      return {
        sessionId: parsed.sessionId,
        rootConversationId:
          typeof parsed.rootConversationId === 'string'
            ? parsed.rootConversationId
            : parsed.sessionId,
        conversationId:
          typeof parsed.conversationId === 'string' ? parsed.conversationId : parsed.sessionId,
        workspacePaths: parsed.workspacePaths.filter(
          (p): p is string => typeof p === 'string' && p.trim().length > 0
        ),
        cwd: typeof parsed.cwd === 'string' ? parsed.cwd : '',
        updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0,
      };
    } catch {
      return undefined;
    }
  }
}
