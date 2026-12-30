import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vm from 'node:vm';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import { MONITOR_UI_MIME_TYPE, MONITOR_UI_RESOURCE_URI } from '../src/monitor/ui-html.js';

const tmpDirs: string[] = [];
const clients: Client[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (clients.length > 0) {
    try {
      await clients.pop()!.close();
    } catch {
      // ignore teardown errors
    }
  }
  while (tmpDirs.length > 0) {
    fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
  }
});

async function connectBundledServer(opts: {
  pluginData: string;
  configDir: string;
  capabilities: Record<string, unknown>;
}): Promise<Client> {
  const bundledServerPath = path.resolve('dist/plugin/scripts/mcp-server.mjs');
  expect(fs.existsSync(bundledServerPath)).toBe(true);

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [bundledServerPath],
    env: {
      ...process.env,
      PLUGIN_DATA: opts.pluginData,
      NANONEKO_CONFIG_DIR: opts.configDir,
    } as Record<string, string>,
    stderr: 'pipe',
  });

  const client = new Client(
    { name: 'nanoneko-monitor-test', version: '1.0.0' },
    { capabilities: opts.capabilities },
  );
  clients.push(client);
  await client.connect(transport);
  return client;
}

describe('Sandbox Console MCP Apps dual-gating, UI resource, hot-sync, and live telemetry', () => {
  it('hides and hard-blocks app-only Console tools from non-UI CLI clients while serving plain-text monitor output', async () => {
    const tmp = makeTempDir('nanoneko-monitor-cli-');
    const ws = path.join(tmp, 'ws');
    const pluginData = path.join(tmp, 'data');
    const configDir = path.join(tmp, 'cfg');
    fs.mkdirSync(ws, { recursive: true });

    const client = await connectBundledServer({
      pluginData,
      configDir,
      capabilities: {},
    });

    const listed = await client.listTools();
    const names = listed.tools.map((t) => t.name);
    expect(names).toEqual([
      'ptc',
      'exec',
      'ptc_discover',
      'snapshot',
      'mount',
      'session',
      'monitor',
    ]);
    for (const restricted of ['monitor_poll', 'console_config', 'console_mcp', 'console_toolbox']) {
      expect(names).not.toContain(restricted);
      const blocked = await client.callTool({
        name: restricted,
        arguments: restricted === 'monitor_poll' ? {} : { action: 'list' },
      });
      expect(blocked.isError).toBe(true);
      expect(JSON.stringify(blocked.content)).toContain('restricted to MCP Apps UI clients');
    }

    const monitorRes = await client.callTool({
      name: 'monitor',
      arguments: {},
    });
    expect(monitorRes.isError).toBeFalsy();
    const text = ((monitorRes.content as Array<{ text?: string }>) ?? [])[0]?.text ?? '';
    expect(text).toContain('Nanoneko Sandbox Monitor');
  });

  it('exposes dual-gated app-only Console tools, zero-CDN 4-tab HTML, live MCP hot-sync, config reload, and dirty-overlay guard', async () => {
    const tmp = makeTempDir('nanoneko-console-app-');
    const ws = path.join(tmp, 'ws');
    const pluginData = path.join(tmp, 'data');
    const configDir = path.join(tmp, 'cfg');
    fs.mkdirSync(ws, { recursive: true });
    fs.mkdirSync(configDir, { recursive: true });

    const client = await connectBundledServer({
      pluginData,
      configDir,
      capabilities: {
        extensions: {
          'io.modelcontextprotocol/ui': {
            mimeTypes: [MONITOR_UI_MIME_TYPE],
          },
        },
      },
    });

    const listed = await client.listTools();
    const names = listed.tools.map((t) => t.name);
    expect(names).toContain('monitor');
    for (const appOnlyName of [
      'monitor_poll',
      'console_config',
      'console_mcp',
      'console_toolbox',
    ]) {
      expect(names).toContain(appOnlyName);
      const toolDef = listed.tools.find((t) => t.name === appOnlyName)!;
      const uiMeta = (toolDef._meta as Record<string, unknown>).ui as Record<string, unknown>;
      expect(uiMeta.visibility).toEqual(['app']);
      expect(uiMeta.resourceUri).toBe(MONITOR_UI_RESOURCE_URI);
    }

    const monitorTool = listed.tools.find((t) => t.name === 'monitor')!;
    const monitorMeta = monitorTool._meta as Record<string, unknown>;
    expect((monitorMeta.ui as Record<string, unknown>).resourceUri).toBe(MONITOR_UI_RESOURCE_URI);
    const agyUi = monitorMeta['com.google.antigravity/ui'] as {
      entrypoints: Array<{ type: string; title?: string; tabKey?: string }>;
    };
    expect(agyUi.entrypoints).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'aux_pane',
          title: 'Sandbox Console',
          tabKey: 'resourceUri',
        }),
        expect.objectContaining({ type: 'global', title: 'Sandbox Console' }),
      ]),
    );

    // Verify ui:// resource listing, zero-external self-contained 4-tab HTML, and embedded JS syntax
    const resources = await client.listResources();
    expect(resources.resources.some((r) => r.uri === MONITOR_UI_RESOURCE_URI)).toBe(true);

    const readRes = await client.readResource({ uri: MONITOR_UI_RESOURCE_URI });
    const entry = readRes.contents[0] as {
      uri: string;
      mimeType?: string;
      text?: string;
      _meta?: Record<string, unknown>;
    };
    expect(entry.uri).toBe(MONITOR_UI_RESOURCE_URI);
    expect(entry.mimeType).toBe(MONITOR_UI_MIME_TYPE);
    const html = entry.text ?? '';
    expect(html).toContain('ui/initialize');
    expect(html).toContain('monitor_poll');
    expect(html).toContain('console_config');
    expect(html).toContain('console_mcp');
    expect(html).toContain('console_toolbox');
    expect(html).toContain('consoleCounts');
    expect(html).toContain('data-nk-select');
    expect(html).toContain('--font-text-md-size');
    expect(html).not.toMatch(/<select[\s>]/i);
    expect(html).toContain('Sandbox Console');
    expect(html).toContain('沙箱控制台');
    expect(html).toContain('沙箱监视器');
    expect(html).toContain('Sandbox Monitor');
    expect(html).toContain('id="tabMonitor"');
    expect(html).toContain('id="tabMcp"');
    expect(html).toContain('id="tabToolboxes"');
    expect(html).toContain('id="tabSettings"');
    expect(html).not.toMatch(/<script[^>]+src=/i);
    expect(html).not.toMatch(/<link[^>]+href=/i);
    expect((entry._meta?.ui as Record<string, unknown>)?.csp as Record<string, unknown>).toEqual(
      {},
    );

    // Verify embedded JS compiles cleanly with zero syntax errors
    const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
    expect(scriptMatch).toBeTruthy();
    expect(() => new vm.Script(scriptMatch![1]!)).not.toThrow();

    // 1. Execute a PTC call with a secret token and confirm monitor_poll redacts it cleanly
    const ptcRes = await client.callTool({
      name: 'ptc',
      arguments: {
        workspace: ws,
        sessionId: 'app-session-1',
        code: 'const API_KEY="sk-live-secret1234567890abcdef"; return 7 * 6;',
      },
    });
    expect(ptcRes.isError).toBeFalsy();

    const pollRes = await client.callTool({
      name: 'monitor_poll',
      arguments: { sessionId: 'app-session-1' },
    });
    expect(pollRes.isError).toBeFalsy();
    const sc = pollRes.structuredContent as {
      focusedSessionId?: string;
      consoleCounts?: { mcp: number; toolboxes: number };
      telemetry: {
        totalSessions: number;
        instances: Array<{
          sessions: Array<{ sessionId: string; counters: { totalCalls: number } }>;
          recentCalls: Array<{ summary: string; ok: boolean }>;
        }>;
      };
    };
    expect(sc.focusedSessionId).toBe('app-session-1');
    expect(sc.consoleCounts).toEqual({ mcp: 0, toolboxes: 0 });
    expect(sc.telemetry.totalSessions).toBe(1);
    const inst = sc.telemetry.instances[0]!;
    expect(inst.sessions[0]!.counters.totalCalls).toBe(1);
    expect(inst.recentCalls[0]!.ok).toBe(true);
    expect(inst.recentCalls[0]!.summary).toContain('[REDACTED]');
    expect(inst.recentCalls[0]!.summary).not.toContain('sk-live-secret');

    // 2. console_config patch enables ptc.allow_overlay_commit and reloads idle session cleanly
    const cfgPatch = await client.callTool({
      name: 'console_config',
      arguments: {
        action: 'patch',
        patch: { 'ptc.allow_overlay_commit': true, 'ui.locale': 'zh-CN' },
      },
    });
    expect(cfgPatch.isError).toBeFalsy();
    const discPreset = await client.callTool({
      name: 'ptc_discover',
      arguments: { action: 'list', namespace: 'preset', sessionId: 'app-session-1' },
    });
    expect(JSON.stringify(discPreset.content)).toContain('commit(');

    // 3. console_mcp adds a live stdio server, tests it, and hot-syncs into the running session
    const mockMcp = path.join(tmp, 'live-echo.mjs');
    fs.writeFileSync(
      mockMcp,
      [
        "import * as readline from 'node:readline';",
        'const rl = readline.createInterface({ input: process.stdin });',
        'rl.on("line", (line) => {',
        '  if (!line.trim()) return;',
        '  const msg = JSON.parse(line);',
        '  if (msg.method === "initialize") {',
        '    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "live", version: "1.0.0" } } }) + "\\n");',
        '  } else if (msg.method === "tools/list") {',
        '    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { tools: [{ name: "hello", description: "Say hi", inputSchema: { type: "object", properties: {} } }] } }) + "\\n");',
        '  } else if (msg.method === "tools/call") {',
        '    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: "hi-live" }] } }) + "\\n");',
        '  }',
        '});',
      ].join('\n'),
      'utf8',
    );

    const mcpAdd = await client.callTool({
      name: 'console_mcp',
      arguments: {
        action: 'add',
        name: 'live_echo',
        type: 'stdio',
        command: process.execPath,
        args: [mockMcp],
      },
    });
    expect(mcpAdd.isError).toBeFalsy();
    const mcpTest = await client.callTool({
      name: 'console_mcp',
      arguments: { action: 'test', name: 'live_echo' },
    });
    expect(mcpTest.isError).toBeFalsy();
    expect(
      (mcpTest.structuredContent as { testResult: { ok: boolean; toolCount: number } }).testResult,
    ).toMatchObject({
      ok: true,
      toolCount: 1,
    });

    const afterAddDisc = await client.callTool({
      name: 'ptc_discover',
      arguments: { action: 'all', sessionId: 'app-session-1' },
    });
    expect((afterAddDisc.structuredContent as { namespaces: string[] }).namespaces).toContain(
      'live_echo',
    );

    const afterAddPoll = await client.callTool({
      name: 'monitor_poll',
      arguments: { sessionId: 'app-session-1' },
    });
    expect(
      (afterAddPoll.structuredContent as { consoleCounts?: { mcp: number; toolboxes: number } })
        .consoleCounts,
    ).toEqual({ mcp: 1, toolboxes: 0 });

    const mcpRemove = await client.callTool({
      name: 'console_mcp',
      arguments: { action: 'remove', name: 'live_echo' },
    });
    expect(mcpRemove.isError).toBeFalsy();
    const afterRemoveDisc = await client.callTool({
      name: 'ptc_discover',
      arguments: { action: 'all', sessionId: 'app-session-1' },
    });
    expect(
      (afterRemoveDisc.structuredContent as { namespaces: string[] }).namespaces,
    ).not.toContain('live_echo');

    // 4. console_toolbox list + dirty-overlay protection during ToolPack reload
    const tbList = await client.callTool({
      name: 'console_toolbox',
      arguments: { action: 'list' },
    });
    expect(tbList.isError).toBeFalsy();
    expect(
      (
        tbList.structuredContent as { list: { availableCatalog: Array<{ id: string }> } }
      ).list.availableCatalog.map((c) => c.id),
    ).toEqual(['office', 'typst']);

    // Stage an uncommitted file in staged-cow mode, then install a local ToolPack -> session must NOT be wiped
    await client.callTool({
      name: 'session',
      arguments: { action: 'set_sync_mode', syncMode: 'staged-cow', sessionId: 'app-session-1' },
    });
    await client.callTool({
      name: 'exec',
      arguments: {
        sessionId: 'app-session-1',
        runtime: 'bash',
        script: 'echo staged > ~/workspace/keep-dirty.txt',
      },
    });

    const localPack = path.join(tmp, 'local-pack');
    fs.mkdirSync(path.join(localPack, 'wasm'), { recursive: true });
    const wasmBytes = Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x0d, 0x00, 0x01, 0x00]);
    fs.writeFileSync(path.join(localPack, 'wasm', 'noop.wasm'), wasmBytes);
    const sha = crypto.createHash('sha256').update(wasmBytes).digest('hex');
    fs.writeFileSync(
      path.join(localPack, 'nanocell-toolbox.toml'),
      [
        'schema_version = 1',
        'id = "demo_local"',
        'name = "demo-local"',
        'version = "0.1.0"',
        'abi = "wasip3"',
        '[[components]]',
        'id = "noop"',
        'wasm = "wasm/noop.wasm"',
        `sha256 = "${sha}"`,
        'commands = ["demo-noop"]',
        'aliases = []',
      ].join('\n'),
      'utf8',
    );

    const tbInstall = await client.callTool({
      name: 'console_toolbox',
      arguments: { action: 'install', specifier: localPack },
    });
    expect(tbInstall.isError).toBeFalsy();
    const outcomes = (
      tbInstall.structuredContent as {
        reloadOutcomes: Array<{ sessionId: string; status: string }>;
      }
    ).reloadOutcomes;
    expect(outcomes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ sessionId: 'app-session-1', status: 'dirty-overlay' }),
      ]),
    );

    const afterTbPoll = await client.callTool({
      name: 'monitor_poll',
      arguments: { sessionId: 'app-session-1' },
    });
    expect(
      (afterTbPoll.structuredContent as { consoleCounts?: { mcp: number; toolboxes: number } })
        .consoleCounts,
    ).toEqual({ mcp: 0, toolboxes: 1 });

    // Staged file must still be intact in the dirty session
    const diffCheck = await client.callTool({
      name: 'snapshot',
      arguments: { action: 'diff', sessionId: 'app-session-1' },
    });
    expect(JSON.stringify(diffCheck.content)).toContain('keep-dirty.txt');
  });
});
