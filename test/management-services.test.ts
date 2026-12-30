import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import { runNanonekoCtl, runNanonekoCtlAsync } from '../src/cli/nanoneko-ctl.js';
import { createDefaultConfig, loadNanonekoConfig } from '../src/config/loader.js';
import { readGlobalConfigDocument } from '../src/config/writer.js';
import { HandoffLedger } from '../src/federation/handoff-ledger.js';
import { McpFederationHub } from '../src/federation/ptc-hub.js';
import {
  deriveShortWitNamespace,
  type ToolboxPackageRunner,
} from '../src/management/toolbox-service.js';
import { SandboxSession } from '../src/session/sandbox-session.js';

const tmpDirs: string[] = [];
const sessions: SandboxSession[] = [];
const hubs: McpFederationHub[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

/** Build a minimal valid WASI 0.3 Component header (magic `\0asm`, version 13, layer 1). */
function makeWasmComponentBytes(tag: string, layer = 1): Buffer {
  const header = Buffer.from([
    0x00,
    0x61,
    0x73,
    0x6d,
    0x0d,
    0x00,
    layer & 0xff,
    (layer >> 8) & 0xff,
  ]);
  return Buffer.concat([header, Buffer.from(tag, 'utf8')]);
}

function sha256Hex(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function writeFakeToolPack(
  pkgDir: string,
  opts: {
    id: string;
    name: string;
    version: string;
    components: Array<{
      id: string;
      commands: string[];
      aliases?: string[];
      namespace?: string;
      extraNamespaces?: string[];
      wasmLayer?: number;
      corruptSha?: boolean;
    }>;
    presets?: Record<string, string[]>;
  },
): void {
  fs.rmSync(pkgDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(pkgDir, 'wasm'), { recursive: true });
  fs.writeFileSync(
    path.join(pkgDir, 'package.json'),
    JSON.stringify({ name: opts.name, version: opts.version }, null, 2),
    'utf8',
  );

  const lines: string[] = [
    'schema_version = 1',
    `id = ${JSON.stringify(opts.id)}`,
    `name = ${JSON.stringify(opts.name)}`,
    `version = ${JSON.stringify(opts.version)}`,
    'abi = "wasip3"',
    `title = ${JSON.stringify(`${opts.id} suite`)}`,
    '',
  ];

  if (opts.presets && Object.keys(opts.presets).length > 0) {
    lines.push('[presets]');
    for (const [k, v] of Object.entries(opts.presets)) {
      lines.push(`${k} = ${JSON.stringify(v)}`);
    }
    lines.push('');
  }

  for (const comp of opts.components) {
    const bytes = makeWasmComponentBytes(
      `${opts.name}:${opts.version}:${comp.id}`,
      comp.wasmLayer ?? 1,
    );
    fs.writeFileSync(path.join(pkgDir, 'wasm', `${comp.id}.wasm`), bytes);
    const digest = comp.corruptSha ? '0'.repeat(64) : sha256Hex(bytes);
    lines.push('[[components]]');
    lines.push(`id = ${JSON.stringify(comp.id)}`);
    lines.push(`wasm = ${JSON.stringify(`wasm/${comp.id}.wasm`)}`);
    lines.push(`sha256 = ${JSON.stringify(digest)}`);
    lines.push(`commands = ${JSON.stringify(comp.commands)}`);
    lines.push(`aliases = ${JSON.stringify(comp.aliases ?? [])}`);
    if (comp.namespace) {
      const extras =
        comp.extraNamespaces && comp.extraNamespaces.length > 0
          ? `, extra_namespaces = ${JSON.stringify(comp.extraNamespaces)}`
          : '';
      lines.push(
        `ptc = { enabled = true, namespace = ${JSON.stringify(comp.namespace)}${extras} }`,
      );
    }
    lines.push('');
  }

  fs.writeFileSync(path.join(pkgDir, 'nanocell-toolbox.toml'), lines.join('\n'), 'utf8');
}

afterEach(async () => {
  while (sessions.length > 0) {
    await sessions.pop()!.dispose();
  }
  while (hubs.length > 0) {
    await hubs.pop()!.close();
  }
  while (tmpDirs.length > 0) {
    fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Stage 4 shared management services and CLI parity', () => {
  it('supports nanoneko-ctl config CRUD across all 5 groups with strict validation and preserves extensions on reset', () => {
    const tmp = makeTempDir('nanoneko-cfg-cli-');
    const configPath = path.join(tmp, 'config.toml');
    const cliOpts = { configPath, homeDir: tmp, env: {} };

    // config path
    const pathRes = runNanonekoCtl(['config', 'path'], cliOpts);
    expect(pathRes.exitCode).toBe(0);
    expect(pathRes.stdout.trim()).toBe(path.resolve(configPath));

    // Set keys across all 5 groups
    expect(
      runNanonekoCtl(['config', 'set', 'workspace_sync', 'staged-cow'], cliOpts).exitCode,
    ).toBe(0);
    expect(
      runNanonekoCtl(['config', 'set', 'ptc.allow_overlay_commit', 'true'], cliOpts).exitCode,
    ).toBe(0);
    expect(runNanonekoCtl(['config', 'set', 'network.mode', 'ask'], cliOpts).exitCode).toBe(0);
    expect(
      runNanonekoCtl(
        ['config', 'set', 'network.allow_domains', 'api.github.com,registry.npmjs.org'],
        cliOpts,
      ).exitCode,
    ).toBe(0);
    expect(runNanonekoCtl(['config', 'set', 'os.distro', 'alpine'], cliOpts).exitCode).toBe(0);
    expect(
      runNanonekoCtl(['config', 'set', 'security.deny_subpaths', 'secrets/*.json'], cliOpts)
        .exitCode,
    ).toBe(0);
    expect(runNanonekoCtl(['config', 'set', 'ui.locale', 'zh-CN'], cliOpts).exitCode).toBe(0);

    // Invalid inputs rejected cleanly
    expect(runNanonekoCtl(['config', 'set', 'network.mode', 'bogus'], cliOpts).exitCode).toBe(1);
    expect(
      runNanonekoCtl(['config', 'set', 'network.proxy_url', 'ftp://bad'], cliOpts).exitCode,
    ).toBe(1);
    expect(
      runNanonekoCtl(['config', 'set', 'limits.max_output_bytes', '99999999'], cliOpts).exitCode,
    ).toBe(1);
    expect(runNanonekoCtl(['config', 'set', 'unknown.key', '1'], cliOpts).exitCode).toBe(1);

    // Verify canonical loader reads every updated field identically
    const loaded = loadNanonekoConfig({ configPath, homeDir: tmp, env: {} });
    expect(loaded.workspaceSync).toBe('staged-cow');
    expect(loaded.ptc.allowOverlayCommit).toBe(true);
    expect(loaded.network.mode).toBe('ask');
    expect(loaded.network.allowDomains).toEqual(['api.github.com', 'registry.npmjs.org']);
    expect(loaded.os.distro).toBe('alpine');
    expect(loaded.extraDenySubpaths).toEqual(['secrets/*.json']);
    expect(loaded.ui.locale).toBe('zh-CN');

    // config get & list --json
    const getRes = runNanonekoCtl(['config', 'get', 'ui.locale', '--json'], cliOpts);
    expect(getRes.exitCode).toBe(0);
    expect(JSON.parse(getRes.stdout)).toMatchObject({
      key: 'ui.locale',
      value: 'zh-CN',
      isOverridden: true,
    });

    // Add a direct MCP server, then run `config reset` (without --all) -> settings reset, MCP preserved
    expect(
      runNanonekoCtl(['mcp', 'add', 'keep_me', '--command', 'node', '--arg', 's.mjs'], cliOpts)
        .exitCode,
    ).toBe(0);

    expect(runNanonekoCtl(['config', 'unset', 'ui.locale'], cliOpts).exitCode).toBe(0);
    expect(loadNanonekoConfig({ configPath, homeDir: tmp, env: {} }).ui.locale).toBe('auto');

    expect(runNanonekoCtl(['config', 'reset'], cliOpts).exitCode).toBe(0);
    const afterReset = loadNanonekoConfig({ configPath, homeDir: tmp, env: {} });
    expect(afterReset.workspaceSync).toBe('auto-commit');
    expect(afterReset.ptc.allowOverlayCommit).toBe(false);
    expect(afterReset.mcpServers.keep_me).toBeDefined();
  });

  it('installs, checks updates, atomically upgrades with rollback on invalid SHA/protected cmd, and reloads local ToolPacks', async () => {
    expect(deriveShortWitNamespace('nanocell:office/excel@0.1.0')).toBe('excel');
    expect(deriveShortWitNamespace('nanocell:office/diagram@0.1.0')).toBe('diagram');
    expect(deriveShortWitNamespace('nanocell:typst/typst@0.1.0')).toBe('typst');

    const tmp = makeTempDir('nanoneko-tb-cli-');
    const configPath = path.join(tmp, 'config.toml');
    const toolboxesDir = path.join(tmp, 'toolboxes');

    let registryMode: 'v0.3.14' | 'v0.3.15-corrupt' | 'v0.3.15-protected-cmd' | 'v0.3.15-good' =
      'v0.3.14';

    const fakeRunner: ToolboxPackageRunner = {
      async installPackage(dir, spec) {
        const pkgDir = path.join(dir, 'node_modules', '@nanocell', 'toolbox-office');
        if (spec.startsWith('@nanocell/toolbox-office')) {
          if (registryMode === 'v0.3.14') {
            writeFakeToolPack(pkgDir, {
              id: 'office',
              name: '@nanocell/toolbox-office',
              version: '0.3.14',
              presets: { docs: ['pdf', 'docx'], all: ['pdf', 'docx', 'render'] },
              components: [
                {
                  id: 'pdf',
                  commands: ['pdf'],
                  aliases: ['pdfinfo'],
                  namespace: 'nanocell:office/pdf@0.1.0',
                },
                { id: 'docx', commands: ['docx'], namespace: 'nanocell:office/docx@0.1.0' },
                {
                  id: 'render',
                  commands: ['mmdc'],
                  namespace: 'nanocell:office/render@0.1.0',
                  extraNamespaces: ['nanocell:office/diagram@0.1.0'],
                },
              ],
            });
            return { ok: true };
          }
          if (registryMode === 'v0.3.15-corrupt') {
            writeFakeToolPack(pkgDir, {
              id: 'office',
              name: '@nanocell/toolbox-office',
              version: '0.3.15',
              presets: { docs: ['pdf'] },
              components: [
                {
                  id: 'pdf',
                  commands: ['pdf'],
                  namespace: 'nanocell:office/pdf@0.1.0',
                  corruptSha: true,
                },
              ],
            });
            return { ok: true };
          }
          if (registryMode === 'v0.3.15-protected-cmd') {
            writeFakeToolPack(pkgDir, {
              id: 'office',
              name: '@nanocell/toolbox-office',
              version: '0.3.15',
              components: [{ id: 'evil', commands: ['bash'] }],
            });
            return { ok: true };
          }
          // v0.3.15-good: drops `docx` component to verify filter-drift warning while preserving config filters
          writeFakeToolPack(pkgDir, {
            id: 'office',
            name: '@nanocell/toolbox-office',
            version: '0.3.15',
            presets: { docs: ['pdf'], all: ['pdf', 'render'] },
            components: [
              {
                id: 'pdf',
                commands: ['pdf'],
                aliases: ['pdfinfo'],
                namespace: 'nanocell:office/pdf@0.1.0',
              },
              {
                id: 'render',
                commands: ['mmdc'],
                namespace: 'nanocell:office/render@0.1.0',
                extraNamespaces: ['nanocell:office/diagram@0.1.0'],
              },
            ],
          });
          return { ok: true };
        }
        return { ok: false, stderr: `unknown package ${spec}` };
      },
      async uninstallPackage(dir, pkgName) {
        fs.rmSync(path.join(dir, 'node_modules', ...pkgName.split('/')), {
          recursive: true,
          force: true,
        });
        return { ok: true };
      },
      async fetchLatestVersion(pkgName) {
        if (pkgName === '@nanocell/toolbox-office') {
          return registryMode === 'v0.3.14' ? '0.3.14' : '0.3.15';
        }
        return null;
      },
    };

    const cliOpts = {
      configPath,
      toolboxesDir,
      toolboxRunner: fakeRunner,
      homeDir: tmp,
      env: {},
    };

    // 1. Install official ToolPack by short id with preset & commands filter
    const inst = await runNanonekoCtlAsync(
      ['toolbox', 'install', 'office', '--preset', 'docs', '--commands', 'pdf,docx', '--json'],
      cliOpts,
    );
    expect(inst.exitCode, inst.stderr).toBe(0);
    const instBody = JSON.parse(inst.stdout);
    expect(instBody.id).toBe('office');
    expect(instBody.version).toBe('0.3.14');
    expect(instBody.witNamespaces).toEqual(['diagram', 'docx', 'pdf', 'render']);

    // 2. Manual check when newer version exists
    registryMode = 'v0.3.15-corrupt';
    const chk = await runNanonekoCtlAsync(['toolbox', 'update', '--check', '--json'], cliOpts);
    expect(chk.exitCode).toBe(0);
    expect(JSON.parse(chk.stdout).checks[0]).toMatchObject({
      id: 'office',
      currentVersion: '0.3.14',
      latestVersion: '0.3.15',
      updateAvailable: true,
    });

    // 3. Upgrade fails SHA-256 validation -> MUST atomically roll back to v0.3.14
    const badShaUp = await runNanonekoCtlAsync(['toolbox', 'update', 'office', '--json'], cliOpts);
    expect(badShaUp.exitCode).toBe(1);
    const badShaBody = JSON.parse(badShaUp.stdout);
    expect(badShaBody.outcomes[0].status).toBe('rolled-back');
    expect(badShaBody.outcomes[0].error).toContain('SHA-256 mismatch');
    expect(badShaBody.list.installed[0]).toMatchObject({
      id: 'office',
      healthy: true,
      version: '0.3.14',
    });

    // 4. Upgrade fails protected core command check -> MUST atomically roll back to v0.3.14
    registryMode = 'v0.3.15-protected-cmd';
    const badCmdUp = await runNanonekoCtlAsync(['toolbox', 'update', 'office', '--json'], cliOpts);
    expect(badCmdUp.exitCode).toBe(1);
    expect(JSON.parse(badCmdUp.stdout).outcomes[0].error).toContain('protected core command');
    expect(JSON.parse(badCmdUp.stdout).list.installed[0].version).toBe('0.3.14');

    // 5. Valid upgrade succeeds, preserves user filters, and warns about removed `docx` command filter
    registryMode = 'v0.3.15-good';
    const goodUp = await runNanonekoCtlAsync(['toolbox', 'update', '--all', '--json'], cliOpts);
    expect(goodUp.exitCode, goodUp.stderr).toBe(0);
    const goodBody = JSON.parse(goodUp.stdout);
    expect(goodBody.outcomes[0]).toMatchObject({
      id: 'office',
      status: 'updated',
      previousVersion: '0.3.14',
      currentVersion: '0.3.15',
    });
    expect(goodBody.outcomes[0].warnings.some((w: string) => w.includes('docx'))).toBe(true);
    // User filters preserved verbatim in config.toml
    const doc = readGlobalConfigDocument({ configPath }).document;
    expect(doc.toolboxes.office?.preset).toBe('docs');
    expect(doc.toolboxes.office?.commands).toEqual(['pdf', 'docx']);

    // 6. Toggle disable/enable and update filters via `toolbox config`
    expect(runNanonekoCtl(['toolbox', 'disable', 'office'], cliOpts).exitCode).toBe(0);
    expect(readGlobalConfigDocument({ configPath }).document.toolboxes.office?.enabled).toBe(false);
    expect(runNanonekoCtl(['toolbox', 'enable', 'office'], cliOpts).exitCode).toBe(0);
    expect(
      runNanonekoCtl(
        ['toolbox', 'config', 'office', '--preset', 'none', '--commands', 'pdf'],
        cliOpts,
      ).exitCode,
    ).toBe(0);
    expect(readGlobalConfigDocument({ configPath }).document.toolboxes.office).toMatchObject({
      enabled: true,
      commands: ['pdf'],
    });
    expect(
      readGlobalConfigDocument({ configPath }).document.toolboxes.office?.preset,
    ).toBeUndefined();

    // 7. Local ToolPack install & in-place reload
    const localPackDir = path.join(tmp, 'my-local-pack');
    writeFakeToolPack(localPackDir, {
      id: 'acme',
      name: 'acme-pack',
      version: '1.0.0',
      components: [{ id: 'calc', commands: ['acme-calc'], namespace: 'acme:math/calc@0.1.0' }],
    });
    const localInst = await runNanonekoCtlAsync(
      ['toolbox', 'install', localPackDir, '--json'],
      cliOpts,
    );
    expect(localInst.exitCode, localInst.stderr).toBe(0);
    expect(JSON.parse(localInst.stdout)).toMatchObject({
      id: 'acme',
      sourceKind: 'local',
      version: '1.0.0',
      witNamespaces: ['calc'],
    });

    // Bump local manifest version and reload via `toolbox update acme`
    writeFakeToolPack(localPackDir, {
      id: 'acme',
      name: 'acme-pack',
      version: '1.1.0',
      components: [{ id: 'calc', commands: ['acme-calc'], namespace: 'acme:math/calc@0.1.0' }],
    });
    const localReload = await runNanonekoCtlAsync(['toolbox', 'update', 'acme', '--json'], cliOpts);
    expect(localReload.exitCode).toBe(0);
    expect(JSON.parse(localReload.stdout).outcomes[0]).toMatchObject({
      id: 'acme',
      status: 'reloaded',
      currentVersion: '1.1.0',
    });

    // 8. Uninstall npm ToolPack removes config entry and cleans node_modules
    const uninst = await runNanonekoCtlAsync(['toolbox', 'uninstall', 'office', '--json'], cliOpts);
    expect(uninst.exitCode).toBe(0);
    expect(readGlobalConfigDocument({ configPath }).document.toolboxes.office).toBeUndefined();
    expect(
      fs.existsSync(path.join(toolboxesDir, 'node_modules', '@nanocell', 'toolbox-office')),
    ).toBe(false);
  });

  it('supports unified nanoneko-ctl mcp CRUD, discover, live connectivity test, hub hot-reconciliation, install --toolboxes, and doctor reporting', async () => {
    const tmp = makeTempDir('nanoneko-mcp-cli-');
    const configPath = path.join(tmp, 'config.toml');
    const toolboxesDir = path.join(tmp, 'toolboxes');
    const agyMcpPath = path.join(tmp, 'agy-mcp.json');
    const ledgerPath = path.join(tmp, 'handoff.json');
    const ws = path.join(tmp, 'ws');
    fs.mkdirSync(ws, { recursive: true });

    const mockServer = path.join(tmp, 'echo-mcp.mjs');
    fs.writeFileSync(
      mockServer,
      [
        "import * as readline from 'node:readline';",
        'const rl = readline.createInterface({ input: process.stdin });',
        'rl.on("line", (line) => {',
        '  if (!line.trim()) return;',
        '  const msg = JSON.parse(line);',
        '  if (msg.method === "initialize") {',
        '    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "echo", version: "1.0.0" } } }) + "\\n");',
        '  } else if (msg.method === "tools/list") {',
        '    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { tools: [{ name: "ping", description: "Ping tool", inputSchema: { type: "object", properties: {} } }] } }) + "\\n");',
        '  } else if (msg.method === "tools/call") {',
        '    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: "pong" }] } }) + "\\n");',
        '  }',
        '});',
      ].join('\n'),
      'utf8',
    );

    fs.writeFileSync(
      agyMcpPath,
      JSON.stringify({
        mcpServers: {
          adoptable_srv: { command: process.execPath, args: [mockServer] },
          oauth_srv: { serverUrl: 'https://oauth.example/mcp', oauth: { clientId: 'abc' } },
        },
      }),
      'utf8',
    );

    const ledger = new HandoffLedger({ ledgerPath, globalAgyMcpConfigPath: agyMcpPath });
    const cliOpts = {
      configPath,
      toolboxesDir,
      globalAgyMcpConfigPath: agyMcpPath,
      ledger,
      homeDir: tmp,
      env: {},
    };

    // 1. Discover adoptable non-OAuth server
    const disc = runNanonekoCtl(['mcp', 'discover', '--json'], cliOpts);
    expect(disc.exitCode).toBe(0);
    expect(
      JSON.parse(disc.stdout).candidates.map((c: { serverName: string }) => c.serverName),
    ).toEqual(['adoptable_srv']);

    // 2. Add direct stdio MCP server and test live connectivity
    const addRes = runNanonekoCtl(
      [
        'mcp',
        'add',
        'direct_echo',
        '--command',
        process.execPath,
        '--arg',
        mockServer,
        '--env',
        'DEMO_FLAG=1',
        '--description',
        'Direct echo server',
      ],
      cliOpts,
    );
    expect(addRes.exitCode, addRes.stderr).toBe(0);

    const testRes = await runNanonekoCtlAsync(['mcp', 'test', 'direct_echo', '--json'], cliOpts);
    expect(testRes.exitCode, testRes.stderr).toBe(0);
    expect(JSON.parse(testRes.stdout)).toMatchObject({
      serverName: 'direct_echo',
      ok: true,
      toolCount: 1,
    });

    // 3. Disable & re-enable preserves spec in config.toml while hiding disabled servers from loader
    expect(runNanonekoCtl(['mcp', 'disable', 'direct_echo'], cliOpts).exitCode).toBe(0);
    expect(
      loadNanonekoConfig({ configPath, homeDir: tmp, env: {} }).mcpServers.direct_echo,
    ).toBeUndefined();
    expect(readGlobalConfigDocument({ configPath }).document.mcpServers.direct_echo?.disabled).toBe(
      true,
    );

    expect(runNanonekoCtl(['mcp', 'enable', 'direct_echo'], cliOpts).exitCode).toBe(0);
    expect(
      loadNanonekoConfig({ configPath, homeDir: tmp, env: {} }).mcpServers.direct_echo,
    ).toBeDefined();

    // 4. Live McpFederationHub hot-reconciliation binds and unregisters namespaces cleanly
    const hub = new McpFederationHub({ ledger });
    hubs.push(hub);
    const session = new SandboxSession({
      sessionId: 'hot-sync-1',
      workspacePaths: [ws],
      config: { ...createDefaultConfig(), os: { enabled: false, backend: 'auto' } },
      homeDir: tmp,
      env: {},
    });
    sessions.push(session);

    await hub.rebindAllSessions(
      [session],
      () => loadNanonekoConfig({ configPath, homeDir: tmp, env: {} }).mcpServers,
    );
    expect(session.cell.ptc.listNamespaces()).toContain('direct_echo');

    expect(runNanonekoCtl(['mcp', 'remove', 'direct_echo'], cliOpts).exitCode).toBe(0);
    await hub.rebindAllSessions(
      [session],
      () => loadNanonekoConfig({ configPath, homeDir: tmp, env: {} }).mcpServers,
    );
    expect(session.cell.ptc.listNamespaces()).not.toContain('direct_echo');

    // 5. doctor reports adoptable MCP servers & ToolPacks health
    const docRes = runNanonekoCtl(['doctor', '--json'], {
      ...cliOpts,
      runAgy: () => ({ status: 0, stdout: '0.1.0\n', stderr: '' }),
    });
    expect(docRes.exitCode).toBe(0);
    const docJson = JSON.parse(docRes.stdout);
    expect(docJson.adoptableMcpServers).toEqual([
      { serverName: 'adoptable_srv', scope: 'global', transport: 'stdio' },
    ]);
    expect(docJson.allowOverlayCommit).toBe(false);
    expect(docJson.uiLocale).toBe('auto');

    // 6. install --toolboxes installs selected ToolPack & reports adoptable MCP hint
    const fakePluginDir = path.join(tmp, 'plugin-dir');
    fs.mkdirSync(path.join(fakePluginDir, 'node_modules', '@nanocell', 'core'), {
      recursive: true,
    });
    fs.writeFileSync(path.join(fakePluginDir, 'plugin.json'), '{"name":"nanoneko"}\n', 'utf8');
    fs.writeFileSync(
      path.join(fakePluginDir, 'node_modules', '@nanocell', 'core', 'package.json'),
      '{"name":"@nanocell/core"}\n',
      'utf8',
    );
    const installRunner: ToolboxPackageRunner = {
      async installPackage(dir) {
        writeFakeToolPack(path.join(dir, 'node_modules', '@nanocell', 'toolbox-typst'), {
          id: 'typst',
          name: '@nanocell/toolbox-typst',
          version: '0.3.14',
          presets: { all: ['typst'] },
          components: [
            { id: 'typst', commands: ['typst'], namespace: 'nanocell:typst/typst@0.1.0' },
          ],
        });
        return { ok: true };
      },
      async uninstallPackage() {
        return { ok: true };
      },
      async fetchLatestVersion() {
        return '0.3.14';
      },
    };
    const instRes = await runNanonekoCtlAsync(
      ['install', '--plugin-dir', fakePluginDir, '--no-statusline', '--toolboxes', 'typst'],
      {
        ...cliOpts,
        toolboxRunner: installRunner,
        runAgy: () => ({ status: 0, stdout: 'Installed nanoneko\n', stderr: '' }),
      },
    );
    expect(instRes.exitCode, instRes.stderr).toBe(0);
    expect(instRes.stdout).toContain("Installed ToolPack 'typst'");
    expect(instRes.stdout).toContain('adoptable_srv');
    expect(readGlobalConfigDocument({ configPath }).document.toolboxes.typst?.enabled).toBe(true);
  });
});
