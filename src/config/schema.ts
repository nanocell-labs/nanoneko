import type { HostMountMode, OsSandboxBackend } from '@nanocell/core';
import type { WorkspaceSyncMode } from '@nanocell/harness-runtime';

export type NetworkPolicyMode = 'allow' | 'ask' | 'bypass' | 'deny';
export type OsSandboxBackendChoice = OsSandboxBackend | 'off';
export type OsDistroChoice = 'debian' | 'alpine' | 'busybox';
export type UiLocaleChoice = 'auto' | 'en-US' | 'zh-CN';

export interface StdioMcpServerSpec {
  readonly type: 'stdio';
  readonly command: string;
  readonly args?: readonly string[];
  readonly env?: Readonly<Record<string, string>>;
  readonly cwd?: string;
  readonly description?: string;
  readonly enabledTools?: readonly string[];
  readonly disabledTools?: readonly string[];
  readonly timeoutSeconds?: number;
}

export interface HttpMcpServerSpec {
  readonly type: 'http';
  readonly url: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly description?: string;
  readonly enabledTools?: readonly string[];
  readonly disabledTools?: readonly string[];
  readonly timeoutSeconds?: number;
}

export type FederatedMcpServerSpec = StdioMcpServerSpec | HttpMcpServerSpec;

export type StoredMcpServerSpec = FederatedMcpServerSpec & {
  readonly disabled?: boolean;
};

export interface PreApprovedMountConfig {
  readonly hostDir: string;
  readonly mode: HostMountMode;
  readonly denySubpaths?: readonly string[];
}

export interface ToolboxConfigEntry {
  readonly enabled: boolean;
  readonly source: string;
  readonly preset?: string;
  readonly commands?: readonly string[];
  readonly include?: readonly string[];
  readonly exclude?: readonly string[];
}

export interface NetworkConfig {
  readonly mode: NetworkPolicyMode;
  readonly allowDomains: readonly string[];
  readonly denyDomains: readonly string[];
  readonly allowCidrs: readonly string[];
  readonly denyCidrs: readonly string[];
  readonly proxyUrl?: string;
}

export interface OsSandboxConfig {
  readonly enabled: boolean;
  readonly backend: OsSandboxBackend;
  readonly distro?: OsDistroChoice;
  readonly network?: boolean;
  readonly persist?: boolean;
  readonly memoryMiB?: number;
}

export interface PtcConfig {
  readonly allowOverlayCommit: boolean;
}

export interface UiConfig {
  readonly locale: UiLocaleChoice;
}

export interface ResourceLimitsConfig {
  readonly perToolMemoryBytes: number;
  readonly quickJsMemoryBytes: number;
  readonly maxOutputBytes: number;
  readonly defaultTimeoutMs: number;
  readonly maxTimeoutMs: number;
  readonly tmpMaxBytes: number;
  readonly tmpMaxNodes: number;
}

export interface NanonekoConfig {
  readonly configPath?: string;
  readonly workspaceSync: WorkspaceSyncMode;
  readonly ptc: PtcConfig;
  readonly ui: UiConfig;
  readonly os: OsSandboxConfig;
  readonly network: NetworkConfig;
  readonly limits: ResourceLimitsConfig;
  readonly allowWorkspaceSecrets: boolean;
  readonly extraDenySubpaths: readonly string[];
  readonly extraHardDenyHostPaths: readonly string[];
  readonly preApprovedMounts: readonly PreApprovedMountConfig[];
  readonly skills: readonly string[];
  readonly toolboxes: Readonly<Record<string, ToolboxConfigEntry>>;
  readonly mcpServers: Readonly<Record<string, FederatedMcpServerSpec>>;
  readonly trustedProjects: readonly string[];
  readonly warnings: readonly string[];
}
