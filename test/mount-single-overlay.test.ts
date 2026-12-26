import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import { createDefaultConfig } from '../src/config/loader.js';
import { SandboxSession } from '../src/session/sandbox-session.js';

const tmpDirs: string[] = [];
const sessions: SandboxSession[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (sessions.length > 0) {
    await sessions.pop()!.dispose();
  }
  while (tmpDirs.length > 0) {
    fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Single-Overlay Invariant and secret isolation', () => {
  it('reuses covering mount for subpath requests without creating a second overlay', async () => {
    const root = makeTempDir('nanoneko-subpath-');
    const sub = path.join(root, 'packages', 'app');
    fs.mkdirSync(sub, { recursive: true });
    fs.writeFileSync(path.join(sub, 'hello.txt'), 'initial\n', 'utf8');

    const session = new SandboxSession({
      sessionId: 'test-subpath',
      workspacePaths: [root],
      config: createDefaultConfig(),
    });
    sessions.push(session);

    const beforeCount = session.mounts.listHostMounts().length;
    const res = session.mounts.mountHostDirectory(sub, 'cow');
    expect(res.reused).toBe(true);
    expect(res.guestPath).toBe('/home/agent/workspace/packages/app');
    expect(session.mounts.listHostMounts().length).toBe(beforeCount);
  });

  it('attaches an Alias Mount when mounting an ancestor directory wrapping the active Workspace', async () => {
    const parent = makeTempDir('nanoneko-ancestor-');
    const ws = path.join(parent, 'apps', 'web');
    const sibling = path.join(parent, 'libs', 'shared');
    fs.mkdirSync(ws, { recursive: true });
    fs.mkdirSync(sibling, { recursive: true });
    fs.writeFileSync(path.join(ws, 'data.txt'), 'v1\n', 'utf8');
    fs.writeFileSync(path.join(sibling, 'lib.txt'), 'shared-lib\n', 'utf8');

    const cfg = {
      ...createDefaultConfig(),
      workspaceSync: 'staged-cow' as const,
    };
    const session = new SandboxSession({
      sessionId: 'test-ancestor',
      workspacePaths: [ws],
      config: cfg,
    });
    sessions.push(session);

    const mounted = session.mounts.mountHostDirectory(parent, 'cow');
    expect(mounted.reused).toBe(false);
    expect(mounted.shadowAliasesAttached).toHaveLength(1);
    const shadowPath = mounted.shadowAliasesAttached[0]!;

    // Write via ~/workspace and verify the exact same staged content is visible through the ancestor path
    const writeRes = await session.execShell({
      script: 'printf "from-workspace\\n" > ~/workspace/data.txt',
      runtime: 'bash',
    });
    expect(writeRes.exitCode).toBe(0);

    const readViaAncestor = await session.execShell({
      script: `cat "${shadowPath}/data.txt" && cat "${mounted.guestPath}/libs/shared/lib.txt"`,
      runtime: 'bash',
    });
    expect(readViaAncestor.exitCode).toBe(0);
    expect(readViaAncestor.stdout).toContain('from-workspace');
    expect(readViaAncestor.stdout).toContain('shared-lib');

    // Host file is still untouched in staged-cow until explicit commit
    expect(fs.readFileSync(path.join(ws, 'data.txt'), 'utf8')).toBe('v1\n');

    // Write through the ancestor path and verify ~/workspace sees it immediately (single overlay!)
    const writeViaAncestor = await session.execShell({
      script: `printf "from-ancestor\\n" > "${shadowPath}/data.txt"`,
      runtime: 'bash',
    });
    expect(writeViaAncestor.exitCode).toBe(0);

    const readViaWs = await session.execShell({
      script: 'cat ~/workspace/data.txt',
      runtime: 'bash',
    });
    expect(readViaWs.stdout.trim()).toBe('from-ancestor');

    // Commit once cleanly persists the single authoritative version to host
    session.commitOverlay();
    expect(fs.readFileSync(path.join(ws, 'data.txt'), 'utf8')).toBe('from-ancestor\n');

    // Unmounting ancestor cleans shadow alias while keeping ~/workspace alive
    expect(session.unmountHostDir(parent)).toBe(true);
    expect(session.mounts.listShadowAliases()).toHaveLength(0);
    const stillWorks = await session.execShell({
      script: 'cat ~/workspace/data.txt',
      runtime: 'bash',
    });
    expect(stillWorks.stdout.trim()).toBe('from-ancestor');
  });

  it('denies workspace secrets (.env, *.key) by default while allowing .env.example and hard-denying sensitive host paths', async () => {
    const root = makeTempDir('nanoneko-secrets-');
    const ws = path.join(root, 'proj');
    const fakeSsh = path.join(root, 'fake-ssh');
    fs.mkdirSync(ws, { recursive: true });
    fs.mkdirSync(fakeSsh, { recursive: true });

    fs.writeFileSync(path.join(ws, '.env'), 'SECRET=topsecret\n', 'utf8');
    fs.writeFileSync(path.join(ws, '.env.example'), 'SECRET=placeholder\n', 'utf8');
    fs.writeFileSync(path.join(ws, 'private.key'), 'PRIVATE-KEY\n', 'utf8');
    fs.writeFileSync(path.join(fakeSsh, 'id_ed25519'), 'SSH-KEY\n', 'utf8');

    const cfg = {
      ...createDefaultConfig(),
      extraHardDenyHostPaths: [fakeSsh],
    };

    const session = new SandboxSession({
      sessionId: 'test-secrets',
      workspacePaths: [ws],
      config: cfg,
      onMountApproval: async () => 'allow-read',
    });
    sessions.push(session);

    // .env.example is readable
    const okRes = await session.execShell({
      script: 'cat ~/workspace/.env.example',
      runtime: 'bash',
    });
    expect(okRes.exitCode).toBe(0);
    expect(okRes.stdout).toContain('placeholder');

    // .env and private.key are denied by PolicyVfs
    const envRes = await session.execShell({
      script: 'cat ~/workspace/.env',
      runtime: 'bash',
    });
    expect(envRes.exitCode).not.toBe(0);

    const keyRes = await session.execShell({
      script: 'cat ~/workspace/private.key',
      runtime: 'bash',
    });
    expect(keyRes.exitCode).not.toBe(0);

    // Direct requestMount on a hard-denied host path is permanently refused even when onMountApproval approves
    const denyDirect = await session.requestHostMount({
      hostDir: fakeSsh,
      mode: 'ro',
      reason: 'try reading ssh',
    });
    expect(denyDirect.granted).toBe(false);

    // Mounting the parent directory STILL denies reading the projected hard-denied child directory
    const grantParent = await session.requestHostMount({
      hostDir: root,
      mode: 'ro',
      reason: 'read parent',
    });
    expect(grantParent.granted).toBe(true);
    const readHardDeniedThroughParent = await session.execShell({
      script: `cat "${grantParent.guestPath}/fake-ssh/id_ed25519"`,
      runtime: 'bash',
    });
    expect(readHardDeniedThroughParent.exitCode).not.toBe(0);

    // Live cell.host PolicyVfs (used by OS Sandbox) must also enforce workspace secret denial
    expect(session.cell.host.policyOptions).toBeDefined();
    expect(() => session.cell.host.vfs.readFile('/home/agent/workspace/.env')).toThrow();
  });

  it('keeps an ro ancestor read-only when granting cow to a strict child, revokes grants on guestPath unmount, and prevents double-mount via requestMount', async () => {
    const root = makeTempDir('nanoneko-ro-child-');
    const ws = path.join(root, 'workspace');
    const subWs = path.join(ws, 'nested');
    const docs = path.join(root, 'docs');
    const scratch = path.join(docs, 'scratch');
    const extra = path.join(root, 'extra');
    fs.mkdirSync(subWs, { recursive: true });
    fs.mkdirSync(scratch, { recursive: true });
    fs.mkdirSync(extra, { recursive: true });
    fs.writeFileSync(path.join(docs, 'readonly.txt'), 'keep\n', 'utf8');
    fs.writeFileSync(path.join(scratch, 'note.txt'), 'ok\n', 'utf8');

    let approvalPrompts = 0;
    const cfg = {
      ...createDefaultConfig(),
      preApprovedMounts: [{ hostDir: docs, mode: 'ro' as const }],
    };
    const session = new SandboxSession({
      sessionId: 'test-ro-child',
      workspacePaths: [ws],
      config: cfg,
      onMountApproval: async (req) => {
        approvalPrompts++;
        return req.access === 'write' ? 'allow-write' : 'allow-read';
      },
    });
    sessions.push(session);

    // Requesting a subpath already covered by cow workspace must reuse without prompting
    const subRes = await session.requestHostMount({ hostDir: subWs, mode: 'cow' });
    expect(subRes.granted).toBe(true);
    expect(subRes.reused).toBe(true);
    expect(approvalPrompts).toBe(0);

    // Internal ptc.preset.requestMount on workspace subpath must NOT stack a second CoW mount
    const beforeMountCount = session.cell.listMounts().length;
    const ptcMount = await session.execPtc({
      language: 'ts',
      code: `
        import ptc from 'ptc';
        return await ptc.preset.requestMount({ hostDir: ${JSON.stringify(subWs)}, mode: 'cow' });
      `,
    });
    expect(ptcMount.exitCode).toBe(0);
    expect(session.cell.listMounts().length).toBe(beforeMountCount);

    // Grant cow ONLY to `docs/scratch` inside pre-approved `ro` mount `docs`
    const scratchGrant = await session.requestHostMount({ hostDir: scratch, mode: 'cow' });
    expect(scratchGrant.granted).toBe(true);
    expect(scratchGrant.mode).toBe('cow');
    expect(approvalPrompts).toBe(1);

    // Writing inside `docs/scratch` succeeds
    const writeChild = await session.execShell({
      runtime: 'bash',
      script: `printf "updated\\n" > "${scratchGrant.guestPath}/note.txt"`,
    });
    expect(writeChild.exitCode).toBe(0);
    expect(fs.readFileSync(path.join(scratch, 'note.txt'), 'utf8')).toBe('updated\n');

    // Writing to sibling file in `docs` MUST still be denied (ancestor remains read-only)
    const docsGuest = path.posix.dirname(scratchGrant.guestPath!);
    const writeAncestor = await session.execShell({
      runtime: 'bash',
      script: `printf "pwned\\n" > "${docsGuest}/readonly.txt"`,
    });
    expect(writeAncestor.exitCode).not.toBe(0);
    expect(fs.readFileSync(path.join(docs, 'readonly.txt'), 'utf8')).toBe('keep\n');

    // Mount `extra`, unmount by guestPath, and confirm the grant was revoked (prompts again)
    const extraMount = await session.requestHostMount({ hostDir: extra, mode: 'cow' });
    expect(extraMount.granted).toBe(true);
    expect(approvalPrompts).toBe(2);

    expect(session.unmountHostDir(extraMount.guestPath!)).toBe(true);
    const reMount = await session.requestHostMount({ hostDir: extra, mode: 'cow' });
    expect(reMount.granted).toBe(true);
    expect(approvalPrompts).toBe(3);
  });

  it('normalizes intra-workspace absolute symlinks on commit and never poisons auto-commit sessions on escaping symlinks', async () => {
    const ws = makeTempDir('nanoneko-symlink-autocommit-');
    fs.writeFileSync(path.join(ws, '.env'), 'SECRET=topsecret-env\n', 'utf8');
    fs.mkdirSync(path.join(ws, 'sub'), { recursive: true });
    fs.writeFileSync(path.join(ws, 'sub', 'nested.txt'), 'nested-ok\n', 'utf8');

    const session = new SandboxSession({
      sessionId: 'test-symlink-autocommit',
      workspacePaths: [ws],
      config: createDefaultConfig(),
    });
    sessions.push(session);

    // 1. Legitimate intra-workspace absolute guest symlink via QuickJS node:fs commits cleanly
    const jsAbs = await session.execPtc({
      language: 'ts',
      code: `
        import nfs from 'node:fs';
        nfs.writeFileSync('/home/agent/workspace/target.txt', 'abs-target-ok');
        nfs.symlinkSync('/home/agent/workspace/target.txt', '/home/agent/workspace/abs-link.txt');
        return nfs.readlinkSync('/home/agent/workspace/abs-link.txt');
      `,
    });
    expect(jsAbs.exitCode, jsAbs.error ?? jsAbs.stderr).toBe(0);
    expect(jsAbs.value).toBe('/home/agent/workspace/target.txt');
    expect(fs.readFileSync(path.join(ws, 'target.txt'), 'utf8')).toBe('abs-target-ok');

    // Cross-subdirectory absolute intra-workspace symlink via Bash commits cleanly too
    const bashAbs = await session.execShell({
      runtime: 'bash',
      script:
        'mkdir -p /home/agent/workspace/deep && ln -sf /home/agent/workspace/sub/nested.txt /home/agent/workspace/deep/link.txt && cat /home/agent/workspace/deep/link.txt',
    });
    expect(bashAbs.exitCode, bashAbs.stderr).toBe(0);
    expect(bashAbs.stdout.trim()).toBe('nested-ok');

    // 2. Intra-workspace absolute symlink to denied `.env`: secret blocked, session stays healthy
    const secretAttack = await session.execShell({
      runtime: 'bash',
      script:
        'ln -sf /home/agent/workspace/.env /home/agent/workspace/escape-env.txt && cat /home/agent/workspace/escape-env.txt',
    });
    expect(secretAttack.exitCode).not.toBe(0);
    expect(secretAttack.stdout).not.toContain('topsecret-env');

    const afterSecret = await session.execShell({
      runtime: 'bash',
      script: 'echo still-healthy-after-env-link',
    });
    expect(afterSecret.exitCode, afterSecret.stderr).toBe(0);
    expect(afterSecret.stdout.trim()).toBe('still-healthy-after-env-link');

    const secretReadViaJs = await session.execPtc({
      language: 'ts',
      code: `return fs.readFile('/home/agent/workspace/escape-env.txt');`,
    });
    expect(secretReadViaJs.exitCode).not.toBe(0);
    expect(JSON.stringify(secretReadViaJs.value ?? '')).not.toContain('topsecret-env');

    // 3. External escaping symlink exiting 0 fails auto-commit, rolls back, and never poisons next call
    const evilZero = await session.execShell({
      runtime: 'bash',
      script: 'ln -sf /etc/passwd /home/agent/workspace/evil-zero.txt',
    });
    expect(evilZero.exitCode).toBe(1);
    expect(evilZero.stderr).toContain('Auto-commit failed');
    expect(evilZero.stderr).toContain('escapes lowerDir boundary');

    const afterEvilZero = await session.execShell({
      runtime: 'bash',
      script: 'echo after-evil-zero-ok',
    });
    expect(afterEvilZero.exitCode, afterEvilZero.stderr).toBe(0);
    expect(afterEvilZero.stdout.trim()).toBe('after-evil-zero-ok');

    // 4. External escaping symlink followed by non-zero exit is pruned so next call is not poisoned
    const evilNonZero = await session.execShell({
      runtime: 'bash',
      script: 'ln -sf /etc/passwd /home/agent/workspace/evil-fail.txt && false',
    });
    expect(evilNonZero.exitCode).not.toBe(0);

    const afterEvilNonZero = await session.execShell({
      runtime: 'bash',
      script: 'echo after-evil-nonzero-ok',
    });
    expect(afterEvilNonZero.exitCode, afterEvilNonZero.stderr).toBe(0);
    expect(afterEvilNonZero.stdout.trim()).toBe('after-evil-nonzero-ok');

    // 5. Same rollback & non-poisoning guarantee for escaping symlink created from QuickJS PTC
    const jsEvil = await session.execPtc({
      language: 'ts',
      code: `
        import nfs from 'node:fs';
        nfs.symlinkSync('/etc/passwd', '/home/agent/workspace/js-evil.txt');
        return 'created';
      `,
    });
    expect(jsEvil.exitCode).toBe(1);
    expect(jsEvil.error).toContain('Auto-commit failed');

    const afterJsEvil = await session.execPtc({
      language: 'ts',
      code: `return 'ptc-still-healthy';`,
    });
    expect(afterJsEvil.exitCode, afterJsEvil.error ?? afterJsEvil.stderr).toBe(0);
    expect(afterJsEvil.value).toBe('ptc-still-healthy');

    // 6. In staged-cow, escaping symlink still rejects explicit commitOverlay until discarded
    session.setWorkspaceSyncMode('staged-cow');
    const stagedEvil = await session.execShell({
      runtime: 'bash',
      script: 'ln -sf /etc/passwd /home/agent/workspace/staged-evil.txt',
    });
    expect(stagedEvil.exitCode).toBe(0);
    expect(() => session.commitOverlay()).toThrow(/escapes lowerDir boundary/);
    session.discardOverlay();
  });
});
