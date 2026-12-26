import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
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

describe('Sandbox Monitor MCP Apps capability gating, UI resource, and live telemetry', () => {
  it('hides app-only monitor_poll from non-UI CLI clients while serving plain-text monitor output', async () => {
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
    expect(names).not.toContain('monitor_poll');

    const monitorRes = await client.callTool({
      name: 'monitor',
      arguments: {},
    });
    expect(monitorRes.isError).toBeFalsy();
    const text = ((monitorRes.content as Array<{ text?: string }>) ?? [])[0]?.text ?? '';
    expect(text).toContain('Nanoneko Sandbox Monitor');
  });

  it('exposes monitor_poll and default-deny CSP ui:// HTML resource to MCP Apps UI clients', async () => {
    const tmp = makeTempDir('nanoneko-monitor-app-');
    const ws = path.join(tmp, 'ws');
    const pluginData = path.join(tmp, 'data');
    const configDir = path.join(tmp, 'cfg');
    fs.mkdirSync(ws, { recursive: true });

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
    expect(names).toContain('monitor_poll');

    const monitorTool = listed.tools.find((t) => t.name === 'monitor')!;
    const monitorMeta = monitorTool._meta as Record<string, unknown>;
    expect((monitorMeta.ui as Record<string, unknown>).resourceUri).toBe(MONITOR_UI_RESOURCE_URI);
    const agyUi = monitorMeta['com.google.antigravity/ui'] as {
      entrypoints: Array<{ type: string; tabKey?: string }>;
    };
    expect(agyUi.entrypoints).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'aux_pane', tabKey: 'resourceUri' }),
        expect.objectContaining({ type: 'global' }),
      ]),
    );

    const pollTool = listed.tools.find((t) => t.name === 'monitor_poll')!;
    expect(
      ((pollTool._meta as Record<string, unknown>).ui as Record<string, unknown>).visibility,
    ).toEqual(['app']);

    // Verify ui:// resource listing and zero-external self-contained HTML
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
    expect(entry.text).toContain('ui/initialize');
    expect(entry.text).toContain('monitor_poll');
    expect(entry.text).toContain('沙箱监视器');
    expect(entry.text).toContain('Sandbox Monitor');
    expect(entry.text).not.toMatch(/<script[^>]+src=/i);
    expect(entry.text).not.toMatch(/<link[^>]+href=/i);
    expect((entry._meta?.ui as Record<string, unknown>)?.csp as Record<string, unknown>).toEqual(
      {},
    );

    // Execute a PTC call with a secret token and confirm monitor_poll redacts it cleanly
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
      telemetry: {
        totalSessions: number;
        instances: Array<{
          sessions: Array<{ sessionId: string; counters: { totalCalls: number } }>;
          recentCalls: Array<{ summary: string; ok: boolean }>;
        }>;
      };
    };
    expect(sc.focusedSessionId).toBe('app-session-1');
    expect(sc.telemetry.totalSessions).toBe(1);
    const inst = sc.telemetry.instances[0]!;
    expect(inst.sessions[0]!.counters.totalCalls).toBe(1);
    expect(inst.recentCalls[0]!.ok).toBe(true);
    expect(inst.recentCalls[0]!.summary).toContain('[REDACTED]');
    expect(inst.recentCalls[0]!.summary).not.toContain('sk-live-secret');
  });
});
