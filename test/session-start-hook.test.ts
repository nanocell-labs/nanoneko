import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import { handleSessionStartPayload } from '../src/hooks/session-start.js';
import { SessionBindingRegistry } from '../src/session/session-registry.js';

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

describe('SessionStart hook handler', () => {
  it('binds rootConversationId and workspacePaths and emits valid protojson injectSteps', () => {
    const tmp = makeTempDir('nanoneko-hook-');
    const ws1 = path.join(tmp, 'ws1');
    const ws2 = path.join(tmp, 'ws2');
    fs.mkdirSync(ws1, { recursive: true });
    fs.mkdirSync(ws2, { recursive: true });

    const registry = new SessionBindingRegistry(path.join(tmp, 'sessions'));
    const output = handleSessionStartPayload(
      {
        conversationId: 'subagent-conv-2',
        rootConversationId: 'root-conv-1',
        workspacePaths: [ws1, ws2],
        cwd: ws1,
        hookEventName: 'SessionStart',
      },
      registry,
    );

    expect(output.injectSteps).toHaveLength(1);
    const msg = output.injectSteps![0]!.systemMessage.systemMessage;
    expect(msg).toContain('root-conv-1');
    expect(msg).toContain('~/workspace');
    expect(msg).toContain('run_command');

    const stored = registry.readBinding('root-conv-1');
    expect(stored).toBeDefined();
    expect(stored!.workspacePaths).toEqual([path.resolve(ws1), path.resolve(ws2)]);
    expect(registry.readLatestBinding()?.sessionId).toBe('root-conv-1');
  });

  it('returns empty protojson object when payload lacks conversation and workspace info', () => {
    const tmp = makeTempDir('nanoneko-hook-empty-');
    const registry = new SessionBindingRegistry(path.join(tmp, 'sessions'));
    expect(handleSessionStartPayload({}, registry)).toEqual({});
  });
});
