import type { NetworkConfig, NetworkPolicyMode } from '../config/schema.js';

/** JSON payload matching Rust `nanocell-engine` `NetworkPolicy` serde schema. */
export interface NanocellNetworkPolicyPayload {
  allowNetwork: boolean;
  blockPrivateNetworks: boolean;
  defaultDeny: boolean;
  denyCidrs: string[];
  allowCidrs: string[];
  denyDomains: string[];
  allowDomains: string[];
  proxyUrl?: string;
}

const BLOCKED_DOMAIN_PATTERNS: readonly RegExp[] = [
  /network request to ['"]([^'"]+)['"] blocked by network policy/gi,
  /domain ['"]([^'"]+)['"] is (?:denied|not allowlisted|blocked)/gi,
  /host ['"]([^'"]+)['"] is (?:denied|not allowlisted|blocked)/gi,
  /blocked by network policy[:\s]+(?:https?:\/\/)?([a-z0-9.-]+)/gi,
  /not allowlisted[:\s]+([a-z0-9.-]+)/gi,
];

export function normalizeDomainRule(raw: string): string {
  const cleaned =
    raw
      .trim()
      .replace(/^https?:\/\//i, '')
      .split('/')[0]
      ?.split(':')[0] ?? '';
  return cleaned.replace(/\.+$/, '').toLowerCase();
}

/**
 * Extract domain names referenced in Nanocell `NetworkPolicy` error strings so
 * `ask` mode can propose targeted per-domain MCP Elicitation approvals.
 */
export function extractBlockedDomains(text: string): string[] {
  if (!text) return [];
  const found = new Set<string>();
  for (const re of BLOCKED_DOMAIN_PATTERNS) {
    re.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = re.exec(text)) !== null) {
      const candidate = normalizeDomainRule(match[1] ?? '');
      if (candidate && candidate.includes('.')) {
        found.add(candidate);
      }
    }
  }
  return Array.from(found);
}

/**
 * Combine structured `networkBlockedTargets` emitted by Nanocell's `NetworkBlockTracker`
 * (for example `"example.com (destination 'example.com' is not in network policy allowlist)"`)
 * with regex-extracted domains from stderr/error strings so WASI CLI tools (`curl`/`wget`/`xh`)
 * and OS Sandbox denials always report blocked hostnames in `ask` mode.
 */
export function mergeBlockedDomains(text: string, structuredTargets?: readonly string[]): string[] {
  const found = new Set<string>(extractBlockedDomains(text));
  if (structuredTargets) {
    for (const rawEntry of structuredTargets) {
      const head = rawEntry.split(' (', 1)[0] ?? rawEntry;
      const candidate = normalizeDomainRule(head);
      if (candidate && candidate.includes('.')) {
        found.add(candidate);
      }
      for (const extra of extractBlockedDomains(rawEntry)) {
        found.add(extra);
      }
    }
  }
  return Array.from(found);
}

/**
 * Per-Session mutable network policy state supporting the 4 Network Policy Modes:
 * - `allow` (default): public outbound allowed with SSRF private-IP blocking.
 * - `ask`: `defaultDeny: true` plus per-session interactive domain grants.
 * - `bypass`: unrestricted outbound including loopback and private networks.
 * - `deny`: guest network disabled (host-side Federated MCP Server calls remain unaffected).
 */
export class SessionNetworkPolicy {
  private mode: NetworkPolicyMode;
  private readonly baseAllowDomains: Set<string>;
  private readonly denyDomains: Set<string>;
  private readonly allowCidrs: Set<string>;
  private readonly denyCidrs: Set<string>;
  private readonly sessionGrantedDomains = new Set<string>();
  private readonly proxyUrl?: string;

  constructor(config: NetworkConfig) {
    this.mode = config.mode;
    this.baseAllowDomains = new Set(config.allowDomains.map(normalizeDomainRule).filter(Boolean));
    this.denyDomains = new Set(config.denyDomains.map(normalizeDomainRule).filter(Boolean));
    this.allowCidrs = new Set(config.allowCidrs);
    this.denyCidrs = new Set(config.denyCidrs);
    this.proxyUrl = config.proxyUrl;
  }

  getMode(): NetworkPolicyMode {
    return this.mode;
  }

  setMode(mode: NetworkPolicyMode): void {
    this.mode = mode;
  }

  grantDomain(domain: string): string {
    const normalized = normalizeDomainRule(domain);
    if (!normalized) {
      throw new Error(`Invalid domain '${domain}'`);
    }
    if (this.isExplicitlyDenied(normalized)) {
      throw new Error(`Domain '${normalized}' is explicitly denied by network policy`);
    }
    this.sessionGrantedDomains.add(normalized);
    return normalized;
  }

  grantDomains(domains: readonly string[]): string[] {
    return domains.map((d) => this.grantDomain(d));
  }

  isExplicitlyDenied(domain: string): boolean {
    const norm = normalizeDomainRule(domain);
    for (const rule of this.denyDomains) {
      if (rule === norm) return true;
      if (rule.startsWith('*.')) {
        const suffix = rule.slice(2);
        if (norm === suffix || norm.endsWith(`.${suffix}`)) return true;
      }
    }
    return false;
  }

  isDomainAllowedInAskMode(domain: string): boolean {
    const norm = normalizeDomainRule(domain);
    if (this.isExplicitlyDenied(norm)) return false;
    const allAllowed = [...this.baseAllowDomains, ...this.sessionGrantedDomains];
    return allAllowed.some((rule) => {
      if (rule === norm) return true;
      if (rule.startsWith('*.')) {
        const suffix = rule.slice(2);
        return norm === suffix || norm.endsWith(`.${suffix}`);
      }
      return false;
    });
  }

  getSessionGrantedDomains(): string[] {
    return Array.from(this.sessionGrantedDomains).sort();
  }

  /** Build the concrete Nanocell `NetworkPolicy` payload for the current Session mode. */
  toNanocellPolicy(): NanocellNetworkPolicyPayload {
    const allowDomains = Array.from(
      new Set([...this.baseAllowDomains, ...this.sessionGrantedDomains]),
    ).sort();
    const denyDomains = Array.from(this.denyDomains).sort();
    const allowCidrs = Array.from(this.allowCidrs).sort();
    const denyCidrs = Array.from(this.denyCidrs).sort();

    switch (this.mode) {
      case 'allow':
        return {
          allowNetwork: true,
          blockPrivateNetworks: true,
          defaultDeny: false,
          denyCidrs,
          allowCidrs,
          denyDomains,
          allowDomains,
          ...(this.proxyUrl ? { proxyUrl: this.proxyUrl } : {}),
        };
      case 'ask':
        return {
          allowNetwork: true,
          blockPrivateNetworks: true,
          defaultDeny: true,
          denyCidrs,
          allowCidrs,
          denyDomains,
          allowDomains,
          ...(this.proxyUrl ? { proxyUrl: this.proxyUrl } : {}),
        };
      case 'bypass':
        return {
          allowNetwork: true,
          blockPrivateNetworks: false,
          defaultDeny: false,
          denyCidrs,
          allowCidrs,
          denyDomains,
          allowDomains,
          ...(this.proxyUrl ? { proxyUrl: this.proxyUrl } : {}),
        };
      case 'deny':
        return {
          allowNetwork: false,
          blockPrivateNetworks: true,
          defaultDeny: true,
          denyCidrs,
          allowCidrs: [],
          denyDomains,
          allowDomains: [],
          ...(this.proxyUrl ? { proxyUrl: this.proxyUrl } : {}),
        };
    }
  }

  isGuestNetworkEnabled(): boolean {
    return this.mode !== 'deny';
  }
}
