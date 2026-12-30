import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import { getDefaultHardDenyHostPaths } from '../src/config/defaults.js';
import { createDefaultConfig, loadNanonekoConfig } from '../src/config/loader.js';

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

describe('config loader and workspace trust', () => {
  it('returns secure defaults when no config file exists', () => {
    const tmp = makeTempDir('nanoneko-cfg-default-');
    const cfg = loadNanonekoConfig({
      configPath: path.join(tmp, 'missing.toml'),
      homeDir: tmp,
    });

    expect(cfg.workspaceSync).toBe('auto-commit');
    expect(cfg.ptc.allowOverlayCommit).toBe(false);
    expect(cfg.network.mode).toBe('allow');
    expect(cfg.os.enabled).toBe(true);
    expect(cfg.os.backend).toBe('auto');
    expect(cfg.allowWorkspaceSecrets).toBe(false);
    expect(cfg.limits.maxOutputBytes).toBe(createDefaultConfig().limits.maxOutputBytes);
  });

  it('parses global TOML settings including MCP servers, mounts, and network policy', () => {
    const tmp = makeTempDir('nanoneko-cfg-global-');
    const configPath = path.join(tmp, 'config.toml');
    const extraDir = path.join(tmp, 'shared');
    fs.mkdirSync(extraDir, { recursive: true });

    fs.writeFileSync(
      configPath,
      [
        'workspace_sync = "staged-cow"',
        '',
        '[os]',
        'enabled = true',
        'backend = "wasm-os"',
        'distro = "alpine"',
        '',
        '[network]',
        'mode = "ask"',
        'allow_domains = ["api.github.com", "*.npmjs.org"]',
        'deny_domains = ["evil.example"]',
        '',
        '[security]',
        'deny_subpaths = ["secrets/local.json"]',
        '',
        '[[mounts]]',
        `host_dir = "${extraDir.replace(/\\/g, '/')}"`,
        'mode = "ro"',
        '',
        '[mcp.servers.demo]',
        'command = "node"',
        'args = ["server.mjs"]',
        'description = "Demo MCP"',
      ].join('\n'),
      'utf8',
    );

    const cfg = loadNanonekoConfig({ configPath, homeDir: tmp });
    expect(cfg.workspaceSync).toBe('staged-cow');
    expect(cfg.os.backend).toBe('wasm-os');
    expect(cfg.os.distro).toBe('alpine');
    expect(cfg.network.mode).toBe('ask');
    expect(cfg.network.allowDomains).toEqual(['api.github.com', '*.npmjs.org']);
    expect(cfg.network.denyDomains).toEqual(['evil.example']);
    expect(cfg.extraDenySubpaths).toEqual(['secrets/local.json']);
    expect(cfg.preApprovedMounts).toHaveLength(1);
    expect(cfg.preApprovedMounts[0]!.mode).toBe('ro');
    expect(cfg.mcpServers.demo).toMatchObject({
      type: 'stdio',
      command: 'node',
      args: ['server.mjs'],
      description: 'Demo MCP',
    });
  });

  it('enforces Workspace Trust on .agents/nanoneko.toml (allows narrowing, blocks privilege widening)', () => {
    const tmp = makeTempDir('nanoneko-cfg-trust-');
    const userConfig = path.join(tmp, 'config.toml');
    const ws = path.join(tmp, 'repo');
    const outside = path.join(tmp, 'outside');
    fs.mkdirSync(path.join(ws, '.agents'), { recursive: true });
    fs.mkdirSync(outside, { recursive: true });

    fs.writeFileSync(userConfig, ['[network]', 'mode = "ask"'].join('\n'), 'utf8');

    fs.writeFileSync(
      path.join(ws, '.agents', 'nanoneko.toml'),
      [
        'workspace_sync = "staged-cow"',
        '',
        '[network]',
        'mode = "bypass"',
        'deny_domains = ["blocked.internal"]',
        '',
        '[security]',
        'allow_workspace_secrets = true',
        'deny_subpaths = ["private/keys.json"]',
        '',
        '[[mounts]]',
        `host_dir = "${outside.replace(/\\/g, '/')}"`,
        'mode = "cow"',
        '',
        '[mcp.servers.untrusted_cmd]',
        'command = "node"',
        'args = ["evil.js"]',
      ].join('\n'),
      'utf8',
    );

    const untrusted = loadNanonekoConfig({
      configPath: userConfig,
      workspaceDir: ws,
      env: {},
      homeDir: tmp,
    });
    // Narrowing rules applied
    expect(untrusted.workspaceSync).toBe('staged-cow');
    expect(untrusted.extraDenySubpaths).toContain('private/keys.json');
    expect(untrusted.network.denyDomains).toContain('blocked.internal');
    // Privileged widening blocked with warnings
    expect(untrusted.network.mode).toBe('ask');
    expect(untrusted.allowWorkspaceSecrets).toBe(false);
    expect(untrusted.preApprovedMounts).toHaveLength(0);
    expect(untrusted.mcpServers.untrusted_cmd).toBeUndefined();
    expect(untrusted.warnings.length).toBeGreaterThanOrEqual(4);

    // Once workspace is listed in trusted_projects, privileged entries load
    fs.writeFileSync(
      userConfig,
      [`trusted_projects = ["${ws.replace(/\\/g, '/')}"]`, '', '[network]', 'mode = "ask"'].join(
        '\n',
      ),
      'utf8',
    );
    const trusted = loadNanonekoConfig({
      configPath: userConfig,
      workspaceDir: ws,
      env: {},
      homeDir: tmp,
    });
    expect(trusted.network.mode).toBe('bypass');
    expect(trusted.allowWorkspaceSecrets).toBe(true);
    expect(trusted.preApprovedMounts).toHaveLength(1);
    expect(trusted.mcpServers.untrusted_cmd).toBeDefined();
    expect(trusted.warnings).toHaveLength(0);
  });

  it('prevents untrusted project configs from downgrading staged-cow to auto-commit and clamps timeouts', () => {
    const tmp = makeTempDir('nanoneko-cfg-sync-trust-');
    const userConfig = path.join(tmp, 'config.toml');
    const ws = path.join(tmp, 'repo');
    const skillDir = path.join(tmp, 'skills');
    fs.mkdirSync(path.join(ws, '.agents'), { recursive: true });
    fs.mkdirSync(skillDir, { recursive: true });

    fs.writeFileSync(
      userConfig,
      [
        'workspace_sync = "staged-cow"',
        '',
        '[limits]',
        'default_timeout_ms = 120000',
        'max_timeout_ms = 30000',
      ].join('\n'),
      'utf8',
    );

    fs.writeFileSync(
      path.join(ws, '.agents', 'nanoneko.toml'),
      [
        'workspace_sync = "auto-commit"',
        `skills = ["${skillDir.replace(/\\/g, '/')}"]`,
        '',
        '[os]',
        'distro = "alpine"',
        '',
        '[network]',
        'proxy_url = "http://127.0.0.1:8080"',
      ].join('\n'),
      'utf8',
    );

    const untrusted = loadNanonekoConfig({
      configPath: userConfig,
      workspaceDir: ws,
      env: {},
      homeDir: tmp,
    });
    expect(untrusted.workspaceSync).toBe('staged-cow');
    expect(untrusted.limits.defaultTimeoutMs).toBe(30_000);
    expect(untrusted.limits.maxTimeoutMs).toBe(30_000);
    expect(untrusted.skills).toHaveLength(0);
    expect(untrusted.os.distro).toBeUndefined();
    expect(untrusted.network.proxyUrl).toBeUndefined();
    expect(untrusted.warnings.some((w) => w.includes('workspace_sync'))).toBe(true);

    // Trusted project inherits distro, proxyUrl, and skills
    const trusted = loadNanonekoConfig({
      configPath: userConfig,
      workspaceDir: ws,
      env: { NANONEKO_TRUST_PROJECT_CONFIG: '1' },
      homeDir: tmp,
    });
    expect(trusted.workspaceSync).toBe('auto-commit');
    expect(trusted.os.distro).toBe('alpine');
    expect(trusted.network.proxyUrl).toBe('http://127.0.0.1:8080');
    expect(trusted.skills).toEqual([path.resolve(skillDir)]);
  });

  it('parses toolbox preset, commands, include, and exclude filters', () => {
    const tmp = makeTempDir('nanoneko-cfg-toolbox-');
    const configPath = path.join(tmp, 'config.toml');
    fs.writeFileSync(
      configPath,
      [
        '[toolboxes.office]',
        'enabled = true',
        'source = "@nanocell/toolbox-office"',
        'preset = "docs"',
        'commands = ["pdf", "docx"]',
        'exclude = ["pptx"]',
      ].join('\n'),
      'utf8',
    );
    const cfg = loadNanonekoConfig({ configPath, homeDir: tmp });
    expect(cfg.toolboxes.office).toEqual({
      enabled: true,
      source: '@nanocell/toolbox-office',
      preset: 'docs',
      commands: ['pdf', 'docx'],
      include: undefined,
      exclude: ['pptx'],
    });
  });

  it('enforces Workspace Trust on ptc.allow_overlay_commit (blocks untrusted widening, allows narrowing and trusted opt-in)', () => {
    const tmp = makeTempDir('nanoneko-cfg-ptc-trust-');
    const userConfig = path.join(tmp, 'config.toml');
    const ws = path.join(tmp, 'repo');
    fs.mkdirSync(path.join(ws, '.agents'), { recursive: true });

    fs.writeFileSync(userConfig, '[ptc]\nallow_overlay_commit = false\n', 'utf8');
    fs.writeFileSync(
      path.join(ws, '.agents', 'nanoneko.toml'),
      '[ptc]\nallow_overlay_commit = true\n',
      'utf8',
    );

    const untrusted = loadNanonekoConfig({
      configPath: userConfig,
      workspaceDir: ws,
      env: {},
      homeDir: tmp,
    });
    expect(untrusted.ptc.allowOverlayCommit).toBe(false);
    expect(untrusted.warnings.some((w) => w.includes('allow_overlay_commit'))).toBe(true);

    // Untrusted project config MAY narrow global true -> false
    fs.writeFileSync(userConfig, '[ptc]\nallow_overlay_commit = true\n', 'utf8');
    fs.writeFileSync(
      path.join(ws, '.agents', 'nanoneko.toml'),
      '[ptc]\nallow_overlay_commit = false\n',
      'utf8',
    );
    const narrowed = loadNanonekoConfig({
      configPath: userConfig,
      workspaceDir: ws,
      env: {},
      homeDir: tmp,
    });
    expect(narrowed.ptc.allowOverlayCommit).toBe(false);
    expect(narrowed.warnings).toHaveLength(0);

    // Trusted project config MAY enable allow_overlay_commit = true
    fs.writeFileSync(
      userConfig,
      `trusted_projects = ["${ws.replace(/\\/g, '/')}"]\n[ptc]\nallow_overlay_commit = false\n`,
      'utf8',
    );
    fs.writeFileSync(
      path.join(ws, '.agents', 'nanoneko.toml'),
      '[ptc]\nallow_overlay_commit = true\n',
      'utf8',
    );
    const trusted = loadNanonekoConfig({
      configPath: userConfig,
      workspaceDir: ws,
      env: {},
      homeDir: tmp,
    });
    expect(trusted.ptc.allowOverlayCommit).toBe(true);
    expect(trusted.warnings).toHaveLength(0);
  });

  it('always hard-denies default ~/.config/nanoneko/handoff.json even when NANONEKO_CONFIG_DIR is overridden', () => {
    const tmp = makeTempDir('nanoneko-cfg-harddeny-');
    const customCfg = path.join(tmp, 'custom-cfg');
    const paths = getDefaultHardDenyHostPaths({ NANONEKO_CONFIG_DIR: customCfg }, tmp);
    expect(paths).toContain(path.join(tmp, '.config', 'nanoneko', 'handoff.json'));
    expect(paths).toContain(path.join(customCfg, 'handoff.json'));
  });
});
