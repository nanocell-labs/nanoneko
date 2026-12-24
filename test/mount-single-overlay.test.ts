import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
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
});
