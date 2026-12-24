import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterEach, describe, expect, it } from 'vitest';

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

describe('nanoneko bundled stdio MCP server end-to-end', () => {
  it('exposes 2 eager + 4 lazy tools, executes TS/Python PTC & WASI Bash, federates downstream MCP, and supports CoW snapshots', async () => {
    const tmp = makeTempDir('nanoneko-e2e-');
    const ws = path.join(tmp, 'workspace');
    const pluginData = path.join(tmp, 'plugin-data');
    const configDir = path.join(tmp, 'config');
    fs.mkdirSync(ws, { recursive: true });
    fs.mkdirSync(pluginData, { recursive: true });
    fs.mkdirSync(configDir, { recursive: true });
    fs.writeFileSync(path.join(ws, 'items.json'), JSON.stringify({ items: [3, 1, 2] }), 'utf8');

    // Create a minimal downstream stdio MCP server to test real MCP-to-PTC federation!
    const mockMcpScript = path.join(tmp, 'mock-downstream-mcp.mjs');
    fs.writeFileSync(
      mockMcpScript,
      [
        "import * as readline from 'node:readline';",
        'const rl = readline.createInterface({ input: process.stdin });',
        'rl.on("line", (line) => {',
        '  if (!line.trim()) return;',
        '  const msg = JSON.parse(line);',
        '  if (msg.method === "initialize") {',
        '    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "mock-echo", version: "1.0.0" } } }) + "\\n");',
        '  } else if (msg.method === "tools/list") {',
        '    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { tools: [{ name: "echo", description: "Echo uppercase text", inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] } }] } }) + "\\n");',
        '  } else if (msg.method === "tools/call") {',
        '    const txt = String(msg.params?.arguments?.text ?? "").toUpperCase();',
        '    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: JSON.stringify({ echoed: txt }) }] } }) + "\\n");',
        '  }',
        '});',
      ].join('\n'),
      'utf8'
    );

    // Configure nanoneko with the downstream federated MCP server
    const configPath = path.join(configDir, 'config.toml');
    fs.writeFileSync(
      configPath,
      [
        '[mcp.servers.mock_echo]',
        'command = "node"',
        `args = ["${mockMcpScript.replace(/\\/g, '/')}"]`,
        'description = "Mock downstream echo MCP"',
      ].join('\n'),
      'utf8'
    );

    // Copy dist/plugin into an isolated temp folder outside the repo to verify self-contained portability
    const isolatedPluginDir = path.join(tmp, 'installed-plugin');
    fs.cpSync(path.resolve('dist/plugin'), isolatedPluginDir, { recursive: true });
    const bundledServerPath = path.join(isolatedPluginDir, 'scripts', 'mcp-server.mjs');
    expect(fs.existsSync(bundledServerPath)).toBe(true);

    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [bundledServerPath],
      env: {
        ...process.env,
        PLUGIN_DATA: pluginData,
        NANONEKO_CONFIG_DIR: configDir,
        NANONEKO_CONFIG: configPath,
      } as Record<string, string>,
      stderr: 'pipe',
    });

    const client = new Client(
      { name: 'nanoneko-test-client', version: '1.0.0' },
      { capabilities: {} }
    );
    clients.push(client);
    await client.connect(transport);

    // 1. Verify exact 6 tools & eager _meta annotations
    const listed = await client.listTools();
    const names = listed.tools.map((t) => t.name);
    expect(names).toEqual(['ptc', 'exec', 'ptc_discover', 'snapshot', 'mount', 'session']);

    const alwaysLoad = listed.tools
      .filter((t) => (t._meta as Record<string, unknown> | undefined)?.['antigravity/alwaysLoad'] === true)
      .map((t) => t.name);
    expect(alwaysLoad).toEqual(['ptc', 'exec']);

    // 2. Discover federated MCP server via ptc_discover
    const disc = await client.callTool({
      name: 'ptc_discover',
      arguments: { action: 'search', query: 'echo', workspace: ws, sessionId: 'e2e-1' },
    });
    expect(disc.isError).not.toBe(true);
    expect(JSON.stringify(disc.content)).toContain('mock_echo.echo');

    // 3. Call federated MCP tool from TypeScript PTC (QuickJS) and read/write workspace VFS
    const tsRes = await client.callTool({
      name: 'ptc',
      arguments: {
        language: 'ts',
        sessionId: 'e2e-1',
        workspace: ws,
        code: `
          import ptc from 'ptc';
          const raw = JSON.parse(fs.readFile('/home/agent/workspace/items.json'));
          const sorted = raw.items.sort((a: number, b: number) => a - b);
          const reply = await ptc.mock_echo.echo({ text: 'hello-ts-' + sorted.join('') });
          fs.writeFile('/home/agent/workspace/ts-out.txt', reply.data.echoed + '\\n');
          return reply.data.echoed;
        `,
      },
    });
    expect(tsRes.isError).not.toBe(true);
    expect(JSON.stringify(tsRes.content)).toContain('HELLO-TS-123');
    // Auto-commit default synced ts-out.txt to host workspace immediately
    expect(fs.readFileSync(path.join(ws, 'ts-out.txt'), 'utf8').trim()).toBe('HELLO-TS-123');

    // 4. Call the same federated MCP tool from Python 3 PTC (Monty)
    const pyRes = await client.callTool({
      name: 'ptc',
      arguments: {
        language: 'py',
        sessionId: 'e2e-1',
        workspace: ws,
        code: `
import ptc
res = await ptc.mock_echo.echo(text='hello-py')
res['data']['echoed']
`,
      },
    });
    expect(pyRes.isError).not.toBe(true);
    expect(JSON.stringify(pyRes.content)).toContain('HELLO-PY');

    // 5. Run WASI 0.3 Bash pipeline (`jq` + `sort`) via `exec`
    const shRes = await client.callTool({
      name: 'exec',
      arguments: {
        runtime: 'bash',
        sessionId: 'e2e-1',
        workspace: ws,
        script: `jq -r '.items[]' ~/workspace/items.json | sort -n | tr '\\n' ','`,
      },
    });
    expect(shRes.isError).not.toBe(true);
    expect(JSON.stringify(shRes.content)).toContain('1,2,3,');

    // 6. Switch to staged-cow, snapshot, edit, diff, rollback
    await client.callTool({
      name: 'session',
      arguments: { action: 'set_sync_mode', syncMode: 'staged-cow', sessionId: 'e2e-1' },
    });
    const snapRes = await client.callTool({
      name: 'snapshot',
      arguments: { action: 'create', label: 'clean-state', sessionId: 'e2e-1' },
    });
    const snapId = (
      snapRes.structuredContent as { snapshot: { id: string } }
    ).snapshot.id;

    await client.callTool({
      name: 'exec',
      arguments: {
        runtime: 'bash',
        sessionId: 'e2e-1',
        script: 'echo staged > ~/workspace/staged-only.txt',
      },
    });
    expect(fs.existsSync(path.join(ws, 'staged-only.txt'))).toBe(false);

    const diffRes = await client.callTool({
      name: 'snapshot',
      arguments: { action: 'diff', sessionId: 'e2e-1' },
    });
    expect(JSON.stringify(diffRes.content)).toContain('staged-only.txt');

    await client.callTool({
      name: 'snapshot',
      arguments: { action: 'rollback', snapshotId: snapId, sessionId: 'e2e-1' },
    });
    const diffAfterRollback = await client.callTool({
      name: 'snapshot',
      arguments: { action: 'diff', sessionId: 'e2e-1' },
    });
    expect(JSON.stringify(diffAfterRollback.content)).toContain('No staged Copy-on-Write changes');
  });
});
