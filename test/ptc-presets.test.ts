import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import { createDefaultConfig } from '../src/config/loader.js';
import type { NanonekoConfig } from '../src/config/schema.js';
import { SandboxSession } from '../src/session/sandbox-session.js';

const tmpDirs: string[] = [];
const sessions: SandboxSession[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

function makeConfig(overrides: Partial<NanonekoConfig> = {}): NanonekoConfig {
  const base = createDefaultConfig();
  return {
    ...base,
    os: { enabled: false, backend: 'auto' },
    ...overrides,
  };
}

afterEach(async () => {
  while (sessions.length > 0) {
    await sessions.pop()!.dispose();
  }
  while (tmpDirs.length > 0) {
    fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
  }
});

describe('local policy-enforced ptc.preset.* primitives', () => {
  it('supports ptc.preset.exec, grep, glob, and read-only diff under PolicyVfs while hiding commit/discard by default', async () => {
    const tmp = makeTempDir('nanoneko-ptc-preset-');
    const ws = path.join(tmp, 'ws');
    fs.mkdirSync(path.join(ws, 'src'), { recursive: true });
    fs.mkdirSync(path.join(ws, '.agents'), { recursive: true });
    fs.mkdirSync(path.join(ws, 'dist'), { recursive: true });

    fs.writeFileSync(path.join(ws, 'src', 'alpha.ts'), 'export const TOKEN_MARKER = 1;\n', 'utf8');
    fs.writeFileSync(
      path.join(ws, 'src', 'beta.ts'),
      'export const other = "token_marker";\n',
      'utf8',
    );
    fs.writeFileSync(path.join(ws, 'dist', 'bundle.js'), 'TOKEN_MARKER\n', 'utf8');
    fs.writeFileSync(
      path.join(ws, '.agents', 'nanoneko.toml'),
      'workspace_sync = "staged-cow"\n',
      'utf8',
    );
    fs.writeFileSync(path.join(ws, '.env'), 'SECRET_KEY=TOKEN_MARKER_SECRET\n', 'utf8');
    fs.writeFileSync(path.join(ws, 'private.json'), '{"token":"TOKEN_MARKER_DENIED"}\n', 'utf8');

    const session = new SandboxSession({
      sessionId: 'preset-default',
      workspacePaths: [ws],
      config: makeConfig({
        workspaceSync: 'auto-commit',
        extraDenySubpaths: ['private.json'],
      }),
      homeDir: tmp,
      env: {},
    });
    sessions.push(session);

    // 1. Default preset catalog exposes exec, grep, glob, diff, requestMount — NOT commit/discard
    const presetDecls = session.cell.ptc.listNamespace('preset', 'ts');
    expect(presetDecls).toContain('exec(');
    expect(presetDecls).toContain('grep(');
    expect(presetDecls).toContain('glob(');
    expect(presetDecls).toContain('diff(');
    expect(presetDecls).toContain('requestMount(');
    expect(presetDecls).not.toContain('commit(');
    expect(presetDecls).not.toContain('discard(');

    // 2. QuickJS TS: ptc.preset.exec, grep, glob (with PolicyVfs isolation on .env and private.json)
    const tsRes = await session.execPtc({
      language: 'ts',
      code: `
        import ptc from 'ptc';

        const execOk = await ptc.preset.exec({ script: 'printf "hi:%s" "$(basename "$PWD")"' });
        const execSecret = await ptc.preset.exec({ script: 'cat ~/workspace/.env' });

        const grepMatches = await ptc.preset.grep({
          pattern: 'TOKEN_MARKER',
          caseInsensitive: true,
          glob: '!dist/**',
        });
        const grepZero = await ptc.preset.grep({ pattern: 'NO_SUCH_PATTERN_XYZ_999' });

        const globTs = await ptc.preset.glob({ pattern: '**/*.ts', ignore: ['dist/**'] });
        const globAgents = await ptc.preset.glob({ pattern: '.agents/*.toml' });
        const globAllHidden = await ptc.preset.glob({ pattern: '**/*', includeHidden: true });

        return {
          execOk: execOk.data,
          execSecretExit: execSecret.data.exitCode,
          execSecretOut: execSecret.data.stdout,
          grepPaths: grepMatches.data.matches.map((m: { path: string }) => m.path).sort(),
          grepTexts: grepMatches.data.matches.map((m: { text: string }) => m.text),
          grepZeroCount: grepZero.data.totalMatches,
          globTs: globTs.data.matches,
          globAgents: globAgents.data.matches,
          globAllHidden: globAllHidden.data.matches,
        };
      `,
    });

    expect(tsRes.exitCode, tsRes.error || tsRes.stderr).toBe(0);
    const val = tsRes.value as {
      execOk: { exitCode: number; stdout: string };
      execSecretExit: number;
      execSecretOut: string;
      grepPaths: string[];
      grepTexts: string[];
      grepZeroCount: number;
      globTs: string[];
      globAgents: string[];
      globAllHidden: string[];
    };

    expect(val.execOk.exitCode).toBe(0);
    expect(val.execOk.stdout).toBe('hi:workspace');
    expect(val.execSecretExit).not.toBe(0);
    expect(val.execSecretOut).not.toContain('TOKEN_MARKER_SECRET');

    expect(val.grepPaths.length).toBe(2);
    expect(val.grepPaths.some((p) => p.endsWith('src/alpha.ts'))).toBe(true);
    expect(val.grepPaths.some((p) => p.endsWith('src/beta.ts'))).toBe(true);
    expect(val.grepPaths.some((p) => p.includes('.env') || p.includes('private.json'))).toBe(false);
    expect(val.grepTexts.join('\n')).not.toContain('TOKEN_MARKER_SECRET');
    expect(val.grepTexts.join('\n')).not.toContain('TOKEN_MARKER_DENIED');
    expect(val.grepZeroCount).toBe(0);

    expect(val.globTs).toEqual(['src/alpha.ts', 'src/beta.ts']);
    expect(val.globAgents).toEqual(['.agents/nanoneko.toml']);
    expect(val.globAllHidden).not.toContain('.env');
    expect(val.globAllHidden).not.toContain('private.json');

    // 3. Atomicity: writes made via ptc.preset.exec inside an `atomic: true` PTC call that throws
    //    must roll back cleanly and NEVER leak to host disk mid-PTC.
    const atomicFail = await session.execPtc({
      language: 'ts',
      atomic: true,
      code: `
        import ptc from 'ptc';
        await ptc.preset.exec({ script: 'echo leaked > ~/workspace/should-not-exist.txt' });
        throw new Error('abort-atomic');
      `,
    });
    expect(atomicFail.exitCode).not.toBe(0);
    expect(atomicFail.rolledBack).toBe(true);
    expect(fs.existsSync(path.join(ws, 'should-not-exist.txt'))).toBe(false);

    // 4. Staged diff works read-only from Python PTC too, while commit is unavailable
    session.setWorkspaceSyncMode('staged-cow');
    const pyRes = await session.execPtc({
      language: 'py',
      code: `
import ptc
open('/home/agent/workspace/staged.txt', 'w').write('hello')
diff_res = await ptc.preset.diff()
commit_failed = False
try:
    await ptc.preset.commit()
except Exception:
    commit_failed = True
{'added': diff_res['data']['added'], 'total': diff_res['data']['totalChanges'], 'commit_failed': commit_failed}
`,
    });
    expect(pyRes.exitCode, pyRes.error || pyRes.stderr).toBe(0);
    expect(pyRes.value).toEqual({ added: 1, total: 1, commit_failed: true });
    expect(fs.existsSync(path.join(ws, 'staged.txt'))).toBe(false);
  });

  it('registers ptc.preset.commit and ptc.preset.discard only when ptc.allowOverlayCommit is explicitly enabled', async () => {
    const tmp = makeTempDir('nanoneko-ptc-commit-');
    const ws = path.join(tmp, 'ws');
    fs.mkdirSync(ws, { recursive: true });

    const session = new SandboxSession({
      sessionId: 'preset-commit-enabled',
      workspacePaths: [ws],
      config: makeConfig({
        workspaceSync: 'staged-cow',
        ptc: { allowOverlayCommit: true },
      }),
      homeDir: tmp,
      env: {},
    });
    sessions.push(session);

    const presetDecls = session.cell.ptc.listNamespace('preset', 'ts');
    expect(presetDecls).toContain('commit(');
    expect(presetDecls).toContain('discard(');

    // Discard drops staged writes without modifying host disk
    const discardRes = await session.execPtc({
      language: 'ts',
      code: `
        import ptc from 'ptc';
        fs.writeFile('/home/agent/workspace/discarded.txt', 'temp');
        const before = await ptc.preset.diff({});
        const disc = await ptc.preset.discard({});
        const after = await ptc.preset.diff({});
        return { before: before.data.totalChanges, discarded: disc.data.discarded, after: after.data.totalChanges };
      `,
    });
    expect(discardRes.exitCode, discardRes.error || discardRes.stderr).toBe(0);
    expect(discardRes.value).toEqual({ before: 1, discarded: true, after: 0 });
    expect(fs.existsSync(path.join(ws, 'discarded.txt'))).toBe(false);

    // Commit flushes staged writes to host disk
    const commitRes = await session.execPtc({
      language: 'ts',
      code: `
        import ptc from 'ptc';
        fs.writeFile('/home/agent/workspace/committed.txt', 'persisted');
        const res = await ptc.preset.commit({});
        return res.data;
      `,
    });
    expect(commitRes.exitCode, commitRes.error || commitRes.stderr).toBe(0);
    expect(commitRes.value).toMatchObject({ committed: true, added: 1 });
    expect(fs.readFileSync(path.join(ws, 'committed.txt'), 'utf8')).toBe('persisted');
  });
});
