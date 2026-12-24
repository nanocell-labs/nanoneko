import * as fs from 'node:fs';
import * as path from 'node:path';
import { getSessionsDir } from '../config/defaults.js';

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

function writeJsonAtomic(filePath: string, payload: unknown): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpPath, filePath);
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

  listBindings(): SessionBindingRecord[] {
    if (!fs.existsSync(this.sessionsDir)) return [];
    const records: SessionBindingRecord[] = [];
    for (const entry of fs.readdirSync(this.sessionsDir)) {
      if (!entry.endsWith('.json') || entry === 'latest.json') continue;
      const rec = this.readRecordFile(path.join(this.sessionsDir, entry));
      if (rec) records.push(rec);
    }
    return records.sort((a, b) => b.updatedAt - a.updatedAt);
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
