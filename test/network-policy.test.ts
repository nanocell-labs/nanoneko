import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import { createDefaultConfig } from '../src/config/loader.js';
import {
  SessionNetworkPolicy,
  extractBlockedDomains,
  mergeBlockedDomains,
  normalizeDomainRule,
} from '../src/session/network-policy.js';
import { SandboxSession } from '../src/session/sandbox-session.js';

const tmpDirs: string[] = [];
const sessions: SandboxSession[] = [];

afterEach(async () => {
  while (sessions.length > 0) {
    await sessions.pop()!.dispose();
  }
  while (tmpDirs.length > 0) {
    fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
  }
});

describe('SessionNetworkPolicy', () => {
  it('defaults to allow mode with SSRF private-network blocking enabled', () => {
    const policy = new SessionNetworkPolicy({
      mode: 'allow',
      allowDomains: [],
      denyDomains: ['blocked.example'],
      allowCidrs: [],
      denyCidrs: [],
    });

    expect(policy.getMode()).toBe('allow');
    expect(policy.isGuestNetworkEnabled()).toBe(true);
    expect(policy.toNanocellPolicy()).toEqual({
      allowNetwork: true,
      blockPrivateNetworks: true,
      defaultDeny: false,
      allowDomains: [],
      denyDomains: ['blocked.example'],
      allowCidrs: [],
      denyCidrs: [],
    });
  });

  it('supports ask mode with defaultDeny and per-session domain grants', () => {
    const policy = new SessionNetworkPolicy({
      mode: 'ask',
      allowDomains: ['api.github.com'],
      denyDomains: ['*.evil.test'],
      allowCidrs: [],
      denyCidrs: [],
    });

    expect(policy.isDomainAllowedInAskMode('api.github.com')).toBe(true);
    expect(policy.isDomainAllowedInAskMode('docs.example.com')).toBe(false);

    policy.grantDomain('https://docs.example.com:443/path');
    expect(policy.isDomainAllowedInAskMode('docs.example.com')).toBe(true);
    expect(policy.toNanocellPolicy()).toMatchObject({
      allowNetwork: true,
      blockPrivateNetworks: true,
      defaultDeny: true,
      allowDomains: ['api.github.com', 'docs.example.com'],
    });

    expect(() => policy.grantDomain('sub.evil.test')).toThrow(/explicitly denied/i);
  });

  it('supports bypass and deny modes cleanly', () => {
    const policy = new SessionNetworkPolicy({
      mode: 'bypass',
      allowDomains: [],
      denyDomains: [],
      allowCidrs: [],
      denyCidrs: [],
      proxyUrl: 'http://127.0.0.1:7890',
    });

    expect(policy.toNanocellPolicy()).toMatchObject({
      allowNetwork: true,
      blockPrivateNetworks: false,
      defaultDeny: false,
      proxyUrl: 'http://127.0.0.1:7890',
    });

    policy.setMode('deny');
    expect(policy.isGuestNetworkEnabled()).toBe(false);
    expect(policy.toNanocellPolicy()).toMatchObject({
      allowNetwork: false,
      defaultDeny: true,
      allowDomains: [],
    });
  });

  it('normalizes domain strings and extracts blocked domains from real and legacy Nanocell diagnostics', () => {
    expect(normalizeDomainRule('HTTPS://API.Example.COM./v1')).toBe('api.example.com');
    const realDiag = extractBlockedDomains(
      `TypeError: Network request to 'https://api.github.com/repos' blocked by network policy`,
    );
    expect(realDiag).toEqual(['api.github.com']);

    const extracted = extractBlockedDomains(
      `Error: domain 'registry.npmjs.org' is not allowlisted; host "api.github.com" is denied by network policy`,
    );
    expect(extracted).toEqual(['registry.npmjs.org', 'api.github.com']);

    const merged = mergeBlockedDomains('curl: (55) Send failure: ErrorCode::HttpRequestDenied', [
      "example.com (destination 'example.com' is not in network policy allowlist)",
      'api.github.com',
    ]);
    expect(merged).toEqual(['example.com', 'api.github.com']);
  });

  it('triggers ask-mode onNetworkApproval on real QuickJS blocked errors and refuses to prompt for explicitly denied domains', async () => {
    const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'nanoneko-net-ask-'));
    tmpDirs.push(ws);

    const prompted: string[][] = [];
    const baseCfg = createDefaultConfig();
    const session = new SandboxSession({
      sessionId: 'test-ask-live',
      workspacePaths: [ws],
      config: {
        ...baseCfg,
        network: {
          ...baseCfg.network,
          mode: 'ask',
          denyDomains: ['*.blocked.test'],
        },
      },
      onNetworkApproval: async ({ domains }) => {
        prompted.push([...domains]);
        // Decline so the test never performs real external network I/O
        return { approved: false, approvedDomains: [] };
      },
    });
    sessions.push(session);

    // Use an RFC 5737 TEST-NET-1 IPv4 literal so the test requires zero external DNS
    // (real DNS runners return NXDOMAIN on `.invalid` before defaultDeny fires).
    const res = await session.execPtc({
      language: 'js',
      code: `await fetch('https://192.0.2.1/ping');`,
    });
    expect(res.exitCode).not.toBe(0);
    expect(res.blockedDomains).toEqual(['192.0.2.1']);
    expect(prompted).toEqual([['192.0.2.1']]);

    // Explicitly denied domains must fail cleanly without prompting or throwing
    const deniedApproval = await session.ensureNetworkDomainsApproved(
      ['api.blocked.test'],
      'should stay denied',
    );
    expect(deniedApproval.approved).toBe(false);
    expect(prompted).toHaveLength(1);
  });
});
