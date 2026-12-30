import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import { HandoffLedger } from '../src/federation/handoff-ledger.js';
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
  it('binds rootConversationId and workspacePaths and emits compact 4-line systemMessage without user_markdown when no adoptable MCP servers exist', () => {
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
      {
        homeDir: tmp,
        env: {},
        configPath: path.join(tmp, 'missing-config.toml'),
        globalAgyMcpConfigPath: path.join(tmp, 'missing-mcp.json'),
      },
    );

    expect(output.injectSteps).toHaveLength(1);
    const step = output.injectSteps![0]!.systemMessage;
    expect(step.metadata).toBeUndefined();

    const lines = step.systemMessage.split('\n');
    expect(lines.length).toBeGreaterThanOrEqual(3);
    expect(lines.length).toBeLessThanOrEqual(5);
    expect(step.systemMessage).toContain('root-conv-1');
    expect(step.systemMessage).toContain('~/workspace');
    expect(step.systemMessage).toContain(
      'preset (exec, grep, glob, diff, requestMount, sessionInfo, listMounts)',
    );
    expect(step.systemMessage).not.toContain('commit, discard');
    expect(step.systemMessage).toContain('mcp_nanoneko_sandbox_ptc');
    expect(step.systemMessage).toContain('mcp_nanoneko_sandbox_exec');
    expect(step.systemMessage).toContain('run_command');

    const stored = registry.readBinding('root-conv-1');
    expect(stored).toBeDefined();
    expect(stored!.workspacePaths).toEqual([path.resolve(ws1), path.resolve(ws2)]);
    expect(registry.readLatestBinding()?.sessionId).toBe('root-conv-1');
  });

  it('surfaces active toolboxes, federated MCPs, opt-in commit preset, and zero-model-token user_markdown for adoptable non-OAuth MCP servers', () => {
    const tmp = makeTempDir('nanoneko-hook-dual-');
    const ws = path.join(tmp, 'ws');
    fs.mkdirSync(path.join(ws, '.agents'), { recursive: true });

    const configPath = path.join(tmp, 'config.toml');
    fs.writeFileSync(
      configPath,
      [
        'workspace_sync = "staged-cow"',
        '[ptc]',
        'allow_overlay_commit = true',
        '[toolboxes.office]',
        'enabled = true',
        'source = "@nanocell/toolbox-office"',
        '[mcp.servers.already_federated]',
        'command = "node"',
        'args = ["fed.mjs"]',
      ].join('\n'),
      'utf8',
    );

    const globalAgyMcp = path.join(tmp, 'global-mcp.json');
    fs.writeFileSync(
      globalAgyMcp,
      JSON.stringify({
        mcpServers: {
          nanoneko_sandbox: { command: 'node', args: ['mcp-server.mjs'] },
          already_federated: { command: 'node', args: ['fed.mjs'] },
          oauth_github: { serverUrl: 'https://oauth.example/mcp', oauth: { clientId: 'x' } },
          google_managed: {
            serverUrl: 'https://google.example/mcp',
            authProviderType: 'google_credentials',
          },
          disabled_srv: { command: 'node', args: ['d.mjs'], disabled: true },
          sqlite_local: { command: 'node', args: ['sqlite.mjs'] },
        },
      }),
      'utf8',
    );

    // Workspace-scoped adoptable server
    fs.writeFileSync(
      path.join(ws, '.agents', 'mcp_config.json'),
      JSON.stringify({
        mcpServers: {
          ws_postgres: { command: 'npx', args: ['-y', '@acme/pg-mcp'] },
        },
      }),
      'utf8',
    );

    const ledger = new HandoffLedger({
      ledgerPath: path.join(tmp, 'handoff.json'),
      globalAgyMcpConfigPath: globalAgyMcp,
    });
    const registry = new SessionBindingRegistry(path.join(tmp, 'sessions'));

    const output = handleSessionStartPayload(
      {
        conversationId: 'conv-dual',
        rootConversationId: 'conv-dual',
        workspacePaths: [ws],
        cwd: ws,
      },
      registry,
      {
        configPath,
        ledger,
        globalAgyMcpConfigPath: globalAgyMcp,
        homeDir: tmp,
        env: {},
      },
    );

    expect(output.injectSteps).toHaveLength(1);
    const step = output.injectSteps![0]!.systemMessage;

    expect(step.systemMessage).toContain('sync=staged-cow');
    expect(step.systemMessage).toContain('commit, discard');
    expect(step.systemMessage).toContain('toolboxes: office');
    expect(step.systemMessage).toContain('federated MCP: already_federated');
    // Model-visible systemMessage must NOT leak adoptable-server user banner
    expect(step.systemMessage).not.toContain('nanoneko-ctl mcp adopt');

    // User-facing zero-model-token channel lists ONLY non-OAuth, enabled, unadopted candidates
    const md = step.metadata?.user_markdown ?? '';
    expect(md).toContain('2 adoptable MCP server(s)');
    expect(md).toContain('`sqlite_local`');
    expect(md).toContain('`ws_postgres`');
    expect(md).not.toContain('oauth_github');
    expect(md).not.toContain('google_managed');
    expect(md).not.toContain('disabled_srv');
    expect(md).not.toContain('already_federated');
    expect(md).not.toContain('nanoneko_sandbox');

    // Once adopted into the ledger, sqlite_local is no longer flagged
    ledger.adopt({ serverName: 'sqlite_local', disableInAgy: true });
    const afterAdopt = handleSessionStartPayload(
      {
        conversationId: 'conv-dual-2',
        rootConversationId: 'conv-dual-2',
        workspacePaths: [ws],
        cwd: ws,
      },
      registry,
      {
        configPath,
        ledger,
        globalAgyMcpConfigPath: globalAgyMcp,
        homeDir: tmp,
        env: {},
      },
    );
    const step2 = afterAdopt.injectSteps![0]!.systemMessage;
    expect(step2.systemMessage).toContain('federated MCP: already_federated, sqlite_local');
    expect(step2.metadata?.user_markdown).toContain('1 adoptable MCP server(s)');
    expect(step2.metadata?.user_markdown).not.toContain('sqlite_local');
    expect(step2.metadata?.user_markdown).toContain('`ws_postgres`');
  });

  it('returns empty protojson object when payload lacks conversation and workspace info', () => {
    const tmp = makeTempDir('nanoneko-hook-empty-');
    const registry = new SessionBindingRegistry(path.join(tmp, 'sessions'));
    expect(
      handleSessionStartPayload({}, registry, {
        homeDir: tmp,
        env: {},
        configPath: path.join(tmp, 'missing-config.toml'),
        globalAgyMcpConfigPath: path.join(tmp, 'missing-mcp.json'),
      }),
    ).toEqual({});
  });
});
