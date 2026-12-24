import { describe, expect, it } from 'vitest';
import {
  SessionNetworkPolicy,
  extractBlockedDomains,
  normalizeDomainRule,
} from '../src/session/network-policy.js';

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

  it('normalizes domain strings and extracts blocked domains from Nanocell diagnostics', () => {
    expect(normalizeDomainRule('HTTPS://API.Example.COM./v1')).toBe('api.example.com');
    const extracted = extractBlockedDomains(
      `Error: domain 'registry.npmjs.org' is not allowlisted; host "api.github.com" is denied by network policy`
    );
    expect(extracted).toEqual(['registry.npmjs.org', 'api.github.com']);
  });
});
