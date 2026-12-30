import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import { HandoffLedger } from '../src/federation/handoff-ledger.js';
import { McpFederationHub } from '../src/federation/ptc-hub.js';
import {
  createMcpMountApprovalPrompt,
  createMcpNetworkApprovalPrompt,
} from '../src/server/elicitation.js';
import { SessionManager } from '../src/session/session-manager.js';
import { SessionBindingRegistry } from '../src/session/session-registry.js';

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
  it('exposes 2 eager + 5 lazy tools, executes TS/Python PTC & WASI Bash, federates downstream MCP, and supports CoW snapshots', async () => {
    const tmp = makeTempDir('nanoneko-e2e-');
    const ws = path.join(tmp, 'workspace');
    const pluginData = path.join(tmp, 'plugin-data');
    const configDir = path.join(tmp, 'config');
    fs.mkdirSync(ws, { recursive: true });
    fs.mkdirSync(pluginData, { recursive: true });
    fs.mkdirSync(configDir, { recursive: true });
    fs.writeFileSync(path.join(ws, 'items.json'), JSON.stringify({ items: [3, 1, 2] }), 'utf8');

    // Create a minimal downstream stdio MCP server to test real MCP-to-PTC federation,
    // including dotted tool names and >128 KiB stderr output (pipe backpressure safety).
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
        '    process.stderr.write("x".repeat(131072) + "\\n");',
        '    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "mock-echo", version: "1.0.0" } } }) + "\\n");',
        '  } else if (msg.method === "tools/list") {',
        '    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { tools: [{ name: "echo", description: "Echo uppercase text", inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] } }, { name: "v1.echo", description: "Dotted tool name echo", inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] } }] } }) + "\\n");',
        '  } else if (msg.method === "tools/call") {',
        '    const name = String(msg.params?.name ?? "");',
        '    const txt = String(msg.params?.arguments?.text ?? "").toUpperCase();',
        '    if (name !== "echo" && name !== "v1.echo") {',
        '      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { isError: true, content: [{ type: "text", text: "unknown tool: " + name }] } }) + "\\n");',
        '      return;',
        '    }',
        '    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: JSON.stringify({ tool: name, echoed: txt }) }] } }) + "\\n");',
        '  }',
        '});',
      ].join('\n'),
      'utf8',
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
      'utf8',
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
    let serverStderr = '';
    transport.stderr?.on('data', (chunk: Buffer | string) => {
      serverStderr += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    });

    let childExit = 'running';
    const origStart = transport.start.bind(transport);
    transport.start = async () => {
      await origStart();
      const child = (
        transport as unknown as {
          _process?: {
            once(
              event: string,
              listener: (code: number | null, signal: NodeJS.Signals | null) => void,
            ): void;
          };
        }
      )._process;
      child?.once('exit', (code, signal) => {
        childExit = `code=${code ?? 'null'},signal=${signal ?? 'null'}`;
      });
    };

    const client = new Client(
      { name: 'nanoneko-test-client', version: '1.0.0' },
      { capabilities: {} },
    );
    clients.push(client);
    let step = 'connect';
    try {
      await client.connect(transport);

      // 1. Verify exact 7 tools (2 eager + 5 lazy) & eager _meta annotations on non-UI clients
      step = 'listTools';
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

      const alwaysLoad = listed.tools
        .filter(
          (t) =>
            (t._meta as Record<string, unknown> | undefined)?.['antigravity/alwaysLoad'] === true,
        )
        .map((t) => t.name);
      expect(alwaysLoad).toEqual(['ptc', 'exec']);

      // 2. Discover federated MCP server via ptc_discover (Rust BM25 search)
      step = 'ptc_discover';
      const disc = await client.callTool({
        name: 'ptc_discover',
        arguments: { action: 'search', query: 'echo', workspace: ws, sessionId: 'e2e-1' },
      });
      expect(disc.isError).not.toBe(true);
      expect(JSON.stringify(disc.content)).toContain('mock_echo.echo');
      const discStructured = disc.structuredContent as {
        matches?: Array<{ namespace: string; name: string; ptcCall: string; score: number }>;
      };
      expect(discStructured.matches?.length).toBeGreaterThan(0);
      expect(discStructured.matches?.[0]?.ptcCall).toContain('ptc.mock_echo.');
      expect(discStructured.matches?.[0]?.score).toBeGreaterThan(0);

      // 3. Call federated MCP tool from TypeScript PTC (QuickJS) and read/write workspace VFS
      step = 'ptc_ts';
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
            const dotted = await ptc.call('mock_echo.v1.echo', { text: 'dot-ok' });
            if (!dotted.ok || dotted.data.tool !== 'v1.echo') {
              throw new Error('Dotted tool dispatch failed: ' + JSON.stringify(dotted));
            }
            fs.writeFile('/home/agent/workspace/ts-out.txt', reply.data.echoed + '\\n');
            return reply.data.echoed;
          `,
        },
      });
      expect(tsRes.isError).not.toBe(true);
      expect(JSON.stringify(tsRes.content)).toContain('HELLO-TS-123');
      // Auto-commit default synced ts-out.txt to host workspace immediately
      expect(fs.readFileSync(path.join(ws, 'ts-out.txt'), 'utf8').trim()).toBe('HELLO-TS-123');

      // 4. Call the same federated MCP tool AND sandboxed subprocess from Python 3 PTC (Monty)
      step = 'ptc_py';
      fs.writeFileSync(path.join(ws, '.env'), 'PY_SUBPROC_SECRET=topsecret\n', 'utf8');
      const pyRes = await client.callTool({
        name: 'ptc',
        arguments: {
          language: 'py',
          sessionId: 'e2e-1',
          workspace: ws,
          code: `
import os, subprocess, ptc

res = await ptc.mock_echo.echo(text='hello-py')

# 1. subprocess.run with cwd, env, capture_output
os.makedirs('/home/agent/workspace/py-sub', exist_ok=True)
r1 = subprocess.run(
    ['sh', '-c', 'printf "%s|%s" "$PWD" "$TAG"'],
    cwd='/home/agent/workspace/py-sub',
    env={'TAG': 'monty-ok'},
    capture_output=True,
    text=True,
    check=True,
)
assert r1.stdout == '/home/agent/workspace/py-sub|monty-ok', r1.stdout

# 2. shell=True + stdin + stderr=STDOUT
r2 = subprocess.run(
    'tr a-z A-Z; echo warn >&2',
    input='hello\\n',
    shell=True,
    stdout=subprocess.PIPE,
    stderr=subprocess.STDOUT,
    text=True,
)
assert 'HELLO' in r2.stdout and 'warn' in r2.stdout, r2.stdout

# 3. Popen binary communicate
with subprocess.Popen(['cat'], stdin=subprocess.PIPE, stdout=subprocess.PIPE) as p:
    out, _ = p.communicate(b'\\x00abc\\xff')
    assert p.returncode == 0 and out == b'\\x00abc\\xff'

# 4. Nested python3 shares VFS
r3 = subprocess.check_output(
    ['python3', '-c', "open('/home/agent/workspace/py-sub/child.txt','w').write('nested-ok'); print('ok')"],
    text=True,
)
assert r3.strip() == 'ok' and open('/home/agent/workspace/py-sub/child.txt').read() == 'nested-ok'

# 5. Missing command -> FileNotFoundError; timeout -> TimeoutExpired
missing = False
try:
    subprocess.run(['no_such_sandbox_cmd_999'])
except FileNotFoundError:
    missing = True
assert missing

timed = False
try:
    subprocess.run(['sleep', '5'], timeout=0.1)
except subprocess.TimeoutExpired:
    timed = True
assert timed

# 6. PolicyVfs still denies reading workspace secrets from inside Python subprocess
sec = subprocess.run(['cat', '/home/agent/workspace/.env'], capture_output=True, text=True)
assert sec.returncode != 0 and 'topsecret' not in sec.stdout, (sec.returncode, sec.stdout)

res['data']['echoed']
`,
        },
      });
      expect(pyRes.isError, JSON.stringify(pyRes.content)).not.toBe(true);
      expect(JSON.stringify(pyRes.content)).toContain('HELLO-PY');
      expect(fs.readFileSync(path.join(ws, 'py-sub', 'child.txt'), 'utf8')).toBe('nested-ok');

      // 5. Run WASI 0.3 Bash pipeline (`jq` + `sort`) via `exec`
      step = 'exec_bash_pipeline';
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
      step = 'session_set_sync_mode';
      await client.callTool({
        name: 'session',
        arguments: { action: 'set_sync_mode', syncMode: 'staged-cow', sessionId: 'e2e-1' },
      });
      step = 'snapshot_create';
      const snapRes = await client.callTool({
        name: 'snapshot',
        arguments: { action: 'create', label: 'clean-state', sessionId: 'e2e-1' },
      });
      const snapId = (snapRes.structuredContent as { snapshot: { id: string } }).snapshot.id;

      step = 'exec_bash_staged';
      await client.callTool({
        name: 'exec',
        arguments: {
          runtime: 'bash',
          sessionId: 'e2e-1',
          script: 'echo staged > ~/workspace/staged-only.txt',
        },
      });
      expect(fs.existsSync(path.join(ws, 'staged-only.txt'))).toBe(false);

      step = 'snapshot_diff';
      const diffRes = await client.callTool({
        name: 'snapshot',
        arguments: { action: 'diff', sessionId: 'e2e-1' },
      });
      expect(JSON.stringify(diffRes.content)).toContain('staged-only.txt');

      step = 'snapshot_rollback';
      await client.callTool({
        name: 'snapshot',
        arguments: { action: 'rollback', snapshotId: snapId, sessionId: 'e2e-1' },
      });
      const diffAfterRollback = await client.callTool({
        name: 'snapshot',
        arguments: { action: 'diff', sessionId: 'e2e-1' },
      });
      expect(JSON.stringify(diffAfterRollback.content)).toContain(
        'No staged Copy-on-Write changes',
      );

      // 7. Atomic rollback notifications in both exec (`rollbackOnNonZeroExit`) and ptc (`atomic: true`)
      step = 'atomic_rollback_notice';
      const atomicBashRollback = await client.callTool({
        name: 'exec',
        arguments: {
          runtime: 'bash',
          sessionId: 'e2e-1',
          atomic: true,
          rollbackOnNonZeroExit: true,
          script: 'echo temp > ~/workspace/rolled-back.txt && exit 7',
        },
      });
      expect(atomicBashRollback.isError).toBe(true);
      expect(JSON.stringify(atomicBashRollback.content)).toContain(
        'VFS rollback: atomic rollback applied.',
      );
      expect((atomicBashRollback.structuredContent as { rolledBack?: boolean }).rolledBack).toBe(
        true,
      );

      const atomicBashKeep = await client.callTool({
        name: 'exec',
        arguments: {
          runtime: 'bash',
          sessionId: 'e2e-1',
          atomic: true,
          rollbackOnNonZeroExit: false,
          script: 'echo kept > ~/workspace/kept-on-nonzero.txt && exit 7',
        },
      });
      expect(atomicBashKeep.isError).toBe(true);
      expect(JSON.stringify(atomicBashKeep.content)).not.toContain('VFS rollback:');
      expect(
        (atomicBashKeep.structuredContent as { rolledBack?: boolean }).rolledBack,
      ).toBeUndefined();

      const atomicPtcRollback = await client.callTool({
        name: 'ptc',
        arguments: {
          language: 'ts',
          sessionId: 'e2e-1',
          atomic: true,
          code: `fs.writeFile('/home/agent/workspace/ptc-rolled-back.txt', 'dirty'); throw new Error('boom');`,
        },
      });
      expect(atomicPtcRollback.isError).toBe(true);
      expect(JSON.stringify(atomicPtcRollback.content)).toContain(
        'VFS rollback: atomic rollback applied.',
      );
      expect((atomicPtcRollback.structuredContent as { rolledBack?: boolean }).rolledBack).toBe(
        true,
      );

      const verifyRollbackFiles = await client.callTool({
        name: 'exec',
        arguments: {
          runtime: 'bash',
          sessionId: 'e2e-1',
          script:
            'test ! -e ~/workspace/rolled-back.txt && test -e ~/workspace/kept-on-nonzero.txt && test ! -e ~/workspace/ptc-rolled-back.txt && echo ROLLBACK_STATE_OK',
        },
      });
      expect(verifyRollbackFiles.isError).not.toBe(true);
      expect(JSON.stringify(verifyRollbackFiles.content)).toContain('ROLLBACK_STATE_OK');
    } catch (err) {
      if (childExit === 'running') {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      const msg = err instanceof Error ? err.message : String(err);
      const trimmedStderr = serverStderr.trim();
      const stderrHead = trimmedStderr
        ? trimmedStderr.replace(/\s+/g, ' ').slice(0, 240)
        : '<empty>';
      throw new Error(
        `${msg} [step=${step}, child=${childExit}, stderr=${stderrHead}]` +
          (trimmedStderr ? `\n--- mcp-server stderr ---\n${trimmedStderr}` : ''),
      );
    }
  });

  it('prevents unapproved workspace overrides on existing sessions, serializes parallel initialization, isolates multi-session MCP servers, and tests elicitation handlers', async () => {
    const tmp = makeTempDir('nanoneko-isolation-');
    const wsA = path.join(tmp, 'ws-a');
    const wsB = path.join(tmp, 'ws-b');
    const outside = path.join(tmp, 'outside-secret');
    fs.mkdirSync(path.join(wsA, '.agents'), { recursive: true });
    fs.mkdirSync(wsB, { recursive: true });
    fs.mkdirSync(outside, { recursive: true });

    const mockServer = path.join(tmp, 'mock-a.mjs');
    fs.writeFileSync(
      mockServer,
      [
        "import * as readline from 'node:readline';",
        'const rl = readline.createInterface({ input: process.stdin });',
        'rl.on("line", (line) => {',
        '  if (!line.trim()) return;',
        '  const msg = JSON.parse(line);',
        '  if (msg.method === "initialize") {',
        '    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "only-a", version: "1.0.0" } } }) + "\\n");',
        '  } else if (msg.method === "tools/list") {',
        '    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { tools: [{ name: "ping", description: "Ping A", inputSchema: { type: "object", properties: {} } }] } }) + "\\n");',
        '  } else if (msg.method === "tools/call") {',
        '    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: "pong-a" }] } }) + "\\n");',
        '  }',
        '});',
      ].join('\n'),
      'utf8',
    );

    const userCfg = path.join(tmp, 'config.toml');
    fs.writeFileSync(userCfg, `trusted_projects = ["${wsA.replace(/\\/g, '/')}"]\n`, 'utf8');
    fs.writeFileSync(
      path.join(wsA, '.agents', 'nanoneko.toml'),
      [
        '[mcp.servers.only_a]',
        'command = "node"',
        `args = ["${mockServer.replace(/\\/g, '/')}"]`,
      ].join('\n'),
      'utf8',
    );

    const registry = new SessionBindingRegistry(path.join(tmp, 'sessions'));
    registry.writeBinding({
      sessionId: 'sess-a',
      rootConversationId: 'sess-a',
      conversationId: 'sess-a',
      workspacePaths: [wsA],
      cwd: wsA,
      updatedAt: Date.now(),
    });

    const hub = new McpFederationHub({
      ledger: new HandoffLedger({
        ledgerPath: path.join(tmp, 'handoff.json'),
        globalAgyMcpConfigPath: path.join(tmp, 'agy-missing.json'),
      }),
    });

    let initCount = 0;
    const manager = new SessionManager({
      registry,
      configPath: userCfg,
      env: {},
      homeDir: tmp,
      onSessionCreated: async (session) => {
        initCount++;
        await hub.bindSession(session);
      },
      onSessionDisposed: (sid) => {
        void hub.unbindSession(sid);
      },
    });

    try {
      // Parallel first-turn calls must share one initialization and see federated tools ready
      const [s1, s2] = await Promise.all([
        manager.getOrCreate({ sessionId: 'sess-a', workspace: outside }),
        manager.getOrCreate({ sessionId: 'sess-a' }),
      ]);
      expect(s1).toBe(s2);
      expect(initCount).toBe(1);
      expect(s1.cell.ptc.listNamespaces()).toContain('only_a');

      // Passing an unrelated `workspace` on an existing session must NOT mount it without approval
      await manager.getOrCreate({ sessionId: 'sess-a', workspace: outside });
      expect(s1.mounts.findCoveringHostMount(outside)).toBeUndefined();

      // Starting Session B must NOT disconnect Session A's `only_a` or leak it into Session B
      const sB = await manager.getOrCreate({ sessionId: 'sess-b', workspace: wsB });
      expect(sB.cell.ptc.listNamespaces()).not.toContain('only_a');

      const pingRes = await s1.execPtc({
        language: 'ts',
        code: `import ptc from 'ptc'; return await ptc.only_a.ping({});`,
      });
      expect(pingRes.exitCode).toBe(0);
      expect(JSON.stringify(pingRes.value)).toContain('pong-a');
    } finally {
      await manager.disposeAll();
      await hub.close();
    }

    // Elicitation handlers: fail closed without capability, honor accept/decline with capability
    const noCapServer = {
      getClientCapabilities: () => ({}),
    } as unknown as Server;
    const mountNoCap = createMcpMountApprovalPrompt(noCapServer);
    const netNoCap = createMcpNetworkApprovalPrompt(noCapServer);
    expect(
      await mountNoCap({
        id: '1',
        sessionId: 's',
        requestedPath: outside,
        grantDir: outside,
        access: 'write',
        reason: 'test',
        source: 'tool',
        createdAt: Date.now(),
        status: 'pending',
      }),
    ).toBe('deny');
    expect(await netNoCap({ sessionId: 's', domains: ['example.com'], reason: 'test' })).toEqual({
      approved: false,
      approvedDomains: [],
    });

    const formCapServer = {
      getClientCapabilities: () => ({ elicitation: { form: {} } }),
      elicitInput: async (req: { requestedSchema: { properties: Record<string, unknown> } }) =>
        'decision' in req.requestedSchema.properties
          ? { action: 'accept', content: { decision: 'allow-read' } }
          : { action: 'accept', content: { approve: true } },
    } as unknown as Server;
    expect(
      await createMcpMountApprovalPrompt(formCapServer)({
        id: '2',
        sessionId: 's',
        requestedPath: outside,
        grantDir: outside,
        access: 'read',
        reason: 'test',
        source: 'tool',
        createdAt: Date.now(),
        status: 'pending',
      }),
    ).toBe('allow-read');
    expect(
      await createMcpNetworkApprovalPrompt(formCapServer)({
        sessionId: 's',
        domains: ['api.github.com'],
        reason: 'test',
      }),
    ).toEqual({ approved: true, approvedDomains: ['api.github.com'] });
  });
});
