import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runNanonekoCtl } from '../src/cli/nanoneko-ctl.js';
import { HandoffLedger, parseJsonc } from '../src/federation/handoff-ledger.js';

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

describe('HandoffLedger and nanoneko-ctl restore flow', () => {
  it('parses JSONC with comments and trailing commas', () => {
    const parsed = parseJsonc(`{
      // single-line comment
      "mcpServers": {
        /* block comment */
        "demo": { "command": "node", "args": ["a.js",], },
      },
    }`) as { mcpServers: { demo: { command: string; args: string[] } } };

    expect(parsed.mcpServers.demo.command).toBe('node');
    expect(parsed.mcpServers.demo.args).toEqual(['a.js']);
  });

  it('adopts an Antigravity MCP server, disables it reversibly, and restores original fields on release/restoreAll', () => {
    const tmp = makeTempDir('nanoneko-handoff-');
    const agyCfgPath = path.join(tmp, 'mcp_config.json');
    const ledgerPath = path.join(tmp, 'handoff.json');

    fs.writeFileSync(
      agyCfgPath,
      JSON.stringify(
        {
          mcpServers: {
            sqlite: {
              command: 'node',
              args: ['sqlite-server.mjs'],
              timeoutSeconds: 300,
              tools: { query: { eager: true } },
            },
            remote_api: {
              serverUrl: 'https://mcp.example.com/mcp',
              headers: { Authorization: 'Bearer test-token' },
              disabled: false,
            },
            oauth_only: {
              serverUrl: 'https://oauth.example.com/mcp',
              oauth: { clientId: 'cid' },
            },
          },
        },
        null,
        2
      ),
      'utf8'
    );

    const ledger = new HandoffLedger({
      ledgerPath,
      globalAgyMcpConfigPath: agyCfgPath,
    });

    // Reject OAuth-managed and self servers
    expect(() => ledger.adopt({ serverName: 'oauth_only', disableInAgy: true })).toThrow(/OAuth/i);
    expect(() => ledger.adopt({ serverName: 'nanoneko_sandbox' })).toThrow(/own MCP server/i);

    // Adopt sqlite with --disable-agy
    const res1 = ledger.adopt({ serverName: 'sqlite', disableInAgy: true });
    expect(res1.entry.previousDisabledValue).toBeNull();
    expect(res1.entry.disabledInAgy).toBe(true);

    // Idempotent re-adopt preserves previousDisabledValue === null
    const res1Again = ledger.adopt({ serverName: 'sqlite', disableInAgy: true });
    expect(res1Again.alreadyAdopted).toBe(true);
    expect(res1Again.entry.previousDisabledValue).toBeNull();

    // Verify Antigravity mcp_config.json has disabled: true AND preserves timeoutSeconds & tools.query.eager
    const afterAdopt = JSON.parse(fs.readFileSync(agyCfgPath, 'utf8'));
    expect(afterAdopt.mcpServers.sqlite.disabled).toBe(true);
    expect(afterAdopt.mcpServers.sqlite.timeoutSeconds).toBe(300);
    expect(afterAdopt.mcpServers.sqlite.tools.query.eager).toBe(true);

    // Adopt remote_api which had explicit disabled: false
    const res2 = ledger.adopt({ serverName: 'remote_api', disableInAgy: true });
    expect(res2.entry.previousDisabledValue).toBe(false);

    // Release sqlite -> `disabled` key removed because previousDisabledValue was null
    const rel = ledger.release('sqlite');
    expect(rel.status).toBe('restored');
    const afterRelease = JSON.parse(fs.readFileSync(agyCfgPath, 'utf8'));
    expect('disabled' in afterRelease.mcpServers.sqlite).toBe(false);
    expect(afterRelease.mcpServers.remote_api.disabled).toBe(true);

    // `nanoneko-ctl uninstall` restores remaining remote_api BEFORE calling `agy plugin uninstall nanoneko`
    const agyCalls: string[][] = [];
    const cliRes = runNanonekoCtl(['uninstall'], {
      ledger,
      runAgy: (args) => {
        agyCalls.push(args);
        // At the moment `agy plugin uninstall` executes, remote_api must ALREADY be restored
        const liveCfg = JSON.parse(fs.readFileSync(agyCfgPath, 'utf8'));
        expect(liveCfg.mcpServers.remote_api.disabled).toBe(false);
        return { status: 0, stdout: 'Uninstalled nanoneko\n', stderr: '' };
      },
    });
    expect(cliRes.exitCode).toBe(0);
    expect(agyCalls).toEqual([['plugin', 'uninstall', 'nanoneko']]);
    expect(ledger.listEntries()).toHaveLength(0);
  });
});
