import * as fs from 'node:fs';
import {
  MontyRuntime,
  QuickJsRuntime,
  createNanocell,
  detectOsSandboxDriver,
  getSharedNativeEngine,
  isNativeVfsAdapter,
  selectShellRuntime,
  type CommitResult,
  type DiffEntry,
  type HostMountMode,
  type Nanocell,
  type NanocellOsConfig,
  type OsSandboxBackend,
  type RequestedRuntime,
  type SnapshotInfo,
} from '@nanocell/core';
import {
  AccessGrantStore,
  MountLayout,
  PathMapper,
  resolveExistingHostDir,
  type HostAccessDecision,
  type HostAccessRequest,
  type WorkspaceSyncMode,
} from '@nanocell/harness-runtime';
import {
  DEFAULT_AGENT_HOME,
  DEFAULT_HOST_MOUNT_PREFIX,
  DEFAULT_TMP_MOUNT,
  DEFAULT_WORKSPACE_MOUNT,
  getDefaultHardDenyHostPaths,
  isWasmOsJspiSupported,
} from '../config/defaults.js';
import type {
  NanonekoConfig,
  NetworkPolicyMode,
  OsSandboxBackendChoice,
} from '../config/schema.js';
import { SingleOverlayMountManager, type MountDirectoryResult } from './mount-manager.js';
import { SessionNetworkPolicy, extractBlockedDomains } from './network-policy.js';

export type MountApprovalPrompt = (
  request: HostAccessRequest
) => Promise<HostAccessDecision>;

export type NetworkDomainApprovalPrompt = (params: {
  sessionId: string;
  domains: readonly string[];
  reason: string;
}) => Promise<{ approved: boolean; approvedDomains: readonly string[] }>;

export interface SandboxSessionOptions {
  readonly sessionId: string;
  readonly workspacePaths: readonly string[];
  readonly config: NanonekoConfig;
  readonly onMountApproval?: MountApprovalPrompt;
  readonly onNetworkApproval?: NetworkDomainApprovalPrompt;
}

export interface PtcExecParams {
  readonly code: string;
  readonly language?: 'ts' | 'js' | 'py';
  readonly cwd?: string;
  readonly env?: Record<string, string>;
  readonly timeoutMs?: number;
  readonly atomic?: boolean;
  readonly signal?: AbortSignal;
  readonly requestNetworkDomains?: readonly string[];
}

export interface PtcExecResult {
  readonly runtime: 'ts' | 'js' | 'py';
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly value?: unknown;
  readonly error?: string;
  readonly stdoutTruncated: boolean;
  readonly stderrTruncated: boolean;
  readonly durationMs: number;
  readonly syncCommit?: CommitResult;
  readonly blockedDomains?: readonly string[];
}

export interface ShellExecParams {
  readonly script: string;
  readonly runtime?: 'auto' | 'bash' | 'os';
  readonly cwd?: string;
  readonly stdin?: string;
  readonly env?: Record<string, string>;
  readonly timeoutMs?: number;
  readonly atomic?: boolean;
  readonly rollbackOnNonZeroExit?: boolean;
  readonly signal?: AbortSignal;
}

export interface ShellExecResult {
  readonly runtime: 'bash' | 'os';
  readonly escalatedFrom?: 'bash';
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly stdoutTruncated: boolean;
  readonly stderrTruncated: boolean;
  readonly durationMs: number;
  readonly syncCommit?: CommitResult;
  readonly blockedDomains?: readonly string[];
}

export interface SessionInfoSnapshot {
  readonly sessionId: string;
  readonly primaryWorkspaceHostDir: string;
  readonly workspaceGuestPath: string;
  readonly workspaceSync: WorkspaceSyncMode;
  readonly networkMode: NetworkPolicyMode;
  readonly grantedNetworkDomains: readonly string[];
  readonly osSandbox: {
    readonly enabled: boolean;
    readonly backend: OsSandboxBackendChoice;
    readonly available: boolean;
    readonly booted: boolean;
  };
  readonly mounts: ReadonlyArray<{
    readonly kind: string;
    readonly guestPath: string;
    readonly hostDir?: string;
    readonly mode: string;
    readonly aliases: readonly string[];
  }>;
  readonly shadowAliases: ReadonlyArray<{
    readonly aliasGuestPath: string;
    readonly targetGuestPath: string;
  }>;
  readonly ptcNamespaces: readonly string[];
  readonly warnings: readonly string[];
}

function buildOsConfig(
  cfg: NanonekoConfig['os'],
  backendOverride?: OsSandboxBackendChoice
): NanocellOsConfig {
  if (backendOverride === 'off' || (!backendOverride && !cfg.enabled)) {
    return false;
  }
  const backend: OsSandboxBackend =
    backendOverride && backendOverride !== 'auto'
      ? backendOverride
      : backendOverride === 'auto'
        ? 'auto'
        : cfg.backend;

  // On Node builds without WebAssembly JSPI, avoid letting `'auto'` claim `'wasm-os'` is bootable.
  if (backend === 'auto' && detectOsSandboxDriver('auto') === null && !isWasmOsJspiSupported()) {
    return false;
  }
  if (backend === 'wasm-os' && !isWasmOsJspiSupported()) {
    return false;
  }

  return {
    enabled: true,
    backend,
    ...(cfg.distro ? { distro: cfg.distro } : {}),
    ...(cfg.network !== undefined ? { network: cfg.network } : {}),
    ...(cfg.persist !== undefined ? { persist: cfg.persist } : {}),
    ...(cfg.memoryMiB !== undefined ? { memoryMiB: cfg.memoryMiB } : {}),
  };
}

function truncateUtf8(text: string, maxBytes: number): { text: string; truncated: boolean } {
  const buf = Buffer.from(text, 'utf8');
  if (buf.byteLength <= maxBytes) {
    return { text, truncated: false };
  }
  // Slice safely on UTF-8 codepoint boundary
  let end = maxBytes;
  while (end > 0 && (buf[end]! & 0xc0) === 0x80) {
    end--;
  }
  return {
    text: `${buf.subarray(0, end).toString('utf8')}\n[truncated at ${maxBytes} bytes]`,
    truncated: true,
  };
}

/**
 * Isolated nanoneko **Session** directly composing `createNanocell({ ..., os })` with
 * `@nanocell/harness-runtime` primitives (`MountLayout`, `PathMapper`, `buildMirroredPolicy`,
 * `AccessGrantStore`) while preserving optional **OS Sandbox** support.
 */
export class SandboxSession {
  readonly sessionId: string;
  readonly config: NanonekoConfig;
  readonly cell: Nanocell;
  readonly layout: MountLayout;
  readonly mounts: SingleOverlayMountManager;
  readonly paths: PathMapper;
  readonly grants: AccessGrantStore;
  readonly network: SessionNetworkPolicy;
  readonly primaryWorkspaceHostDir: string;

  private workspaceSync: WorkspaceSyncMode;
  private osBackendChoice: OsSandboxBackendChoice;
  private readonly onMountApproval?: MountApprovalPrompt;
  private readonly onNetworkApproval?: NetworkDomainApprovalPrompt;
  private disposed = false;

  constructor(opts: SandboxSessionOptions) {
    this.sessionId = opts.sessionId;
    this.config = opts.config;
    this.workspaceSync = opts.config.workspaceSync;
    this.osBackendChoice = opts.config.os.enabled ? opts.config.os.backend : 'off';
    this.onMountApproval = opts.onMountApproval;
    this.onNetworkApproval = opts.onNetworkApproval;

    const { canonical: primaryWorkspace } = resolveExistingHostDir(opts.workspacePaths[0]!);
    this.primaryWorkspaceHostDir = primaryWorkspace;

    this.network = new SessionNetworkPolicy(opts.config.network);

    const hardDenyPaths = Array.from(
      new Set([
        ...getDefaultHardDenyHostPaths(),
        ...opts.config.extraHardDenyHostPaths,
      ])
    );

    this.cell = createNanocell({
      workDir: DEFAULT_WORKSPACE_MOUNT,
      homeDir: DEFAULT_AGENT_HOME,
      os: buildOsConfig(opts.config.os),
      maxOutputBytes: opts.config.limits.maxOutputBytes,
      registerMountCommand: true,
      registerMountPtc: true,
      onMountRequest: async (req) => {
        const outcome = await this.requestHostMount({
          hostDir: req.hostDir,
          mode: req.mode,
          reason: req.reason ?? `Sandbox requested ${req.mode} mount of ${req.hostDir}`,
        });
        if (!outcome.granted) {
          return { decision: 'deny', reason: outcome.reason ?? 'Denied by user or policy' };
        }
        return {
          decision: outcome.mode === 'cow' ? 'cow' : 'ro',
          guestPath: outcome.guestPath,
        };
      },
    });

    this.layout = new MountLayout(this.cell, {
      agentHome: DEFAULT_AGENT_HOME,
      hostPrefix: DEFAULT_HOST_MOUNT_PREFIX,
      tmpPath: DEFAULT_TMP_MOUNT,
    });

    this.mounts = new SingleOverlayMountManager({
      cell: this.cell,
      layout: this.layout,
      hardDenyHostPaths: hardDenyPaths,
      allowWorkspaceSecrets: opts.config.allowWorkspaceSecrets,
      extraDenySubpaths: opts.config.extraDenySubpaths,
      mirrorSymlinks: true,
    });

    try {
      // Layer 3: Ephemeral memory `/tmp`
      this.layout.mountTmp({
        maxTotalSize: opts.config.limits.tmpMaxBytes,
        maxNodes: opts.config.limits.tmpMaxNodes,
      });

      // Layers 1 & 2: Primary and multi-root Workspaces (Single-Overlay deduplicated)
      this.mounts.mountWorkspaces(opts.workspacePaths);

      // Layer 4 (pre-approved): User-configured mounts and opt-in read-only skills directories
      for (const extra of opts.config.preApprovedMounts) {
        if (fs.existsSync(extra.hostDir) && fs.statSync(extra.hostDir).isDirectory()) {
          this.mounts.mountHostDirectory(extra.hostDir, extra.mode, {
            extraDenySubpaths: extra.denySubpaths,
          });
        }
      }
      for (const skillDir of opts.config.skills) {
        if (fs.existsSync(skillDir) && fs.statSync(skillDir).isDirectory()) {
          this.mounts.mountHostDirectory(skillDir, 'ro');
        }
      }

      // Optional WASI 0.3 toolboxes enabled in user config
      for (const [name, tb] of Object.entries(opts.config.toolboxes)) {
        if (!tb.enabled) continue;
        try {
          this.cell.loadToolbox(tb.source, {
            preset: tb.preset,
            include: tb.include ? [...tb.include] : undefined,
            exclude: tb.exclude ? [...tb.exclude] : undefined,
          });
        } catch (err) {
          process.stderr.write(
            `[nanoneko] optional toolbox '${name}' unavailable: ${
              err instanceof Error ? err.message : String(err)
            }\n`
          );
        }
      }
    } catch (err) {
      this.mounts.disposeAll();
      this.layout.disposeAll();
      void this.cell.close();
      throw err;
    }

    this.paths = new PathMapper(this.layout, DEFAULT_WORKSPACE_MOUNT);

    this.grants = new AccessGrantStore({
      hardDenyPaths,
      onRequest: async (request) => {
        if (!this.onMountApproval) return 'deny';
        return this.onMountApproval(request);
      },
    });
  }

  get isDisposed(): boolean {
    return this.disposed;
  }

  getWorkspaceSyncMode(): WorkspaceSyncMode {
    return this.workspaceSync;
  }

  setWorkspaceSyncMode(mode: WorkspaceSyncMode): void {
    this.assertActive();
    this.workspaceSync = mode;
  }

  getOsBackendChoice(): OsSandboxBackendChoice {
    return this.osBackendChoice;
  }

  /**
   * Request session-scoped access to a host directory outside the Workspace.
   * Reuses existing mounts via the Single-Overlay Invariant and prompts via MCP Elicitation
   * when the path is not yet mounted.
   */
  async requestHostMount(params: {
    hostDir: string;
    mode: HostMountMode;
    reason?: string;
    signal?: AbortSignal;
  }): Promise<{
    granted: boolean;
    mode: HostMountMode | 'deny';
    hostDir: string;
    guestPath?: string;
    reused?: boolean;
    upgraded?: boolean;
    shadowAliasesAttached?: readonly string[];
    reason?: string;
  }> {
    this.assertActive();
    if (this.grants.isHardDenied(params.hostDir)) {
      return {
        granted: false,
        mode: 'deny',
        hostDir: params.hostDir,
        reason: `Host path '${params.hostDir}' is permanently hard-denied by nanoneko security policy.`,
      };
    }

    // Check if already covered by an existing mount with sufficient access
    let canonicalTarget: string;
    try {
      canonicalTarget = resolveExistingHostDir(params.hostDir).canonical;
    } catch (err) {
      return {
        granted: false,
        mode: 'deny',
        hostDir: params.hostDir,
        reason: err instanceof Error ? err.message : String(err),
      };
    }

    const existing = this.layout.findByHostDir(canonicalTarget);
    if (existing && (existing.mountMode === 'cow' || params.mode === 'ro')) {
      const reused = this.mounts.mountHostDirectory(canonicalTarget, params.mode);
      return {
        granted: true,
        mode: reused.mode,
        hostDir: reused.canonicalHostDir,
        guestPath: reused.guestPath,
        reused: true,
        upgraded: reused.upgraded,
        shadowAliasesAttached: reused.shadowAliasesAttached,
      };
    }

    // Otherwise run interactive approval through AccessGrantStore (which auto-promotes files -> parent dir)
    const accessKind = params.mode === 'cow' ? 'write' : 'read';
    const decision = await this.grants.requestAccess({
      sessionId: this.sessionId,
      hostPath: canonicalTarget,
      access: accessKind,
      reason: params.reason?.trim() || `Request ${params.mode} access to ${canonicalTarget}`,
      source: 'tool',
      signal: params.signal,
    });

    if (!decision.granted) {
      return {
        granted: false,
        mode: 'deny',
        hostDir: decision.grantDir,
        reason: 'Host mount request was denied or no interactive approval channel is available.',
      };
    }

    const grantedMode: HostMountMode = decision.grantedAccess === 'write' ? 'cow' : 'ro';
    const mountRes: MountDirectoryResult = this.mounts.mountHostDirectory(
      decision.grantDir,
      grantedMode
    );

    return {
      granted: true,
      mode: mountRes.mode,
      hostDir: mountRes.canonicalHostDir,
      guestPath: mountRes.guestPath,
      reused: mountRes.reused,
      upgraded: mountRes.upgraded,
      shadowAliasesAttached: mountRes.shadowAliasesAttached,
    };
  }

  unmountHostDir(hostDirOrGuestPath: string): boolean {
    this.assertActive();
    const removed = this.mounts.unmountHostDirectory(hostDirOrGuestPath);
    if (removed) {
      this.grants.revoke(this.sessionId, hostDirOrGuestPath);
    }
    return removed;
  }

  async ensureNetworkDomainsApproved(
    domains: readonly string[],
    reason: string
  ): Promise<{ approved: boolean; approvedDomains: readonly string[] }> {
    this.assertActive();
    if (domains.length === 0) return { approved: true, approvedDomains: [] };
    if (this.network.getMode() === 'deny') {
      return { approved: false, approvedDomains: [] };
    }
    if (this.network.getMode() !== 'ask') {
      return { approved: true, approvedDomains: domains };
    }

    const missing = domains.filter((d) => !this.network.isDomainAllowedInAskMode(d));
    if (missing.length === 0) {
      return { approved: true, approvedDomains: domains };
    }
    if (!this.onNetworkApproval) {
      return { approved: false, approvedDomains: [] };
    }
    const res = await this.onNetworkApproval({
      sessionId: this.sessionId,
      domains: missing,
      reason,
    });
    if (res.approved && res.approvedDomains.length > 0) {
      this.network.grantDomains(res.approvedDomains);
    }
    return res;
  }

  /**
   * Execute a TypeScript, JavaScript, or Python 3 PTC program under the Session's live
   * mirrored `PolicyVfs` and active `NetworkPolicyMode`.
   */
  async execPtc(params: PtcExecParams): Promise<PtcExecResult> {
    this.assertActive();
    const language = params.language ?? 'ts';
    const timeoutMs = this.clampTimeout(params.timeoutMs);
    const cwd = params.cwd ? this.paths.toGuestPath(params.cwd) : DEFAULT_WORKSPACE_MOUNT;

    if (params.requestNetworkDomains && params.requestNetworkDomains.length > 0) {
      await this.ensureNetworkDomainsApproved(
        params.requestNetworkDomains,
        `PTC script requested outbound network access to: ${params.requestNetworkDomains.join(', ')}`
      );
    }

    const policy = this.mounts.buildPolicy();
    const scopedView = this.cell.withPolicy(policy);
    const nativeVfs = isNativeVfsAdapter(scopedView.vfs) ? scopedView.vfs : undefined;
    const netPolicy = this.network.toNanocellPolicy();

    const env: Record<string, string> = {
      HOME: DEFAULT_AGENT_HOME,
      TMPDIR: DEFAULT_TMP_MOUNT,
      ...(params.env ?? {}),
    };

    const runOnce = async () => {
      if (language === 'py') {
        const monty = new MontyRuntime(this.cell.host, { nativeVfs });
        return monty.exec(params.code, {
          cwd,
          env,
          timeoutMs,
          signal: params.signal,
          maxOutputBytes: this.config.limits.maxOutputBytes,
          atomic: params.atomic,
          rollbackOnError: true,
          allowNetwork: netPolicy.allowNetwork,
          networkPolicy: netPolicy as unknown as Record<string, unknown>,
          ptcBus: this.cell.ptcBus,
        });
      }
      const qjs = new QuickJsRuntime(this.cell.host, { nativeVfs });
      return qjs.exec(params.code, {
        language,
        cwd,
        env,
        timeoutMs,
        signal: params.signal,
        memoryLimitBytes: this.config.limits.quickJsMemoryBytes,
        maxOutputBytes: this.config.limits.maxOutputBytes,
        atomic: params.atomic,
        rollbackOnError: true,
        allowNetwork: netPolicy.allowNetwork,
        networkPolicy: netPolicy as unknown as Record<string, unknown>,
        ptcBus: this.cell.ptcBus,
      });
    };

    let res = await runOnce();
    let blockedDomains = extractBlockedDomains(`${res.error ?? ''}\n${res.stderr}`);

    // In `ask` mode, if a domain was blocked and interactive approval is available, prompt once and retry
    if (
      res.exitCode !== 0 &&
      this.network.getMode() === 'ask' &&
      blockedDomains.length > 0 &&
      this.onNetworkApproval
    ) {
      const approval = await this.ensureNetworkDomainsApproved(
        blockedDomains,
        `PTC script attempted outbound access to blocked domain(s): ${blockedDomains.join(', ')}`
      );
      if (approval.approved && approval.approvedDomains.length > 0) {
        const refreshedNet = this.network.toNanocellPolicy();
        Object.assign(netPolicy, refreshedNet);
        res = await runOnce();
        blockedDomains = extractBlockedDomains(`${res.error ?? ''}\n${res.stderr}`);
      }
    }

    const syncCommit = res.exitCode === 0 ? this.syncWritableMountsIfAuto() : undefined;
    const outTrunc = truncateUtf8(res.stdout, this.config.limits.maxOutputBytes);
    const errTrunc = truncateUtf8(res.stderr, this.config.limits.maxOutputBytes);

    return {
      runtime: language,
      exitCode: res.exitCode,
      stdout: outTrunc.text,
      stderr: errTrunc.text,
      ...(res.value !== undefined ? { value: res.value } : {}),
      ...(res.error !== undefined ? { error: res.error } : {}),
      stdoutTruncated: res.stdoutTruncated || outTrunc.truncated,
      stderrTruncated: res.stderrTruncated || errTrunc.truncated,
      durationMs: res.durationMs,
      ...(syncCommit ? { syncCommit } : {}),
      ...(blockedDomains.length > 0 ? { blockedDomains } : {}),
    };
  }

  /**
   * Execute a Bash 5 / WASI 0.3 shell pipeline (or lazy-escalate to OS Sandbox) under the
   * Session's live mirrored `PolicyVfs` and active `NetworkPolicyMode`.
   */
  async execShell(params: ShellExecParams): Promise<ShellExecResult> {
    this.assertActive();
    const requested: RequestedRuntime = params.runtime ?? 'auto';
    const timeoutMs = this.clampTimeout(params.timeoutMs);
    const cwd = params.cwd ? this.paths.toGuestPath(params.cwd) : DEFAULT_WORKSPACE_MOUNT;
    const osAllowed = this.osBackendChoice !== 'off' && this.cell.osAvailable;

    const env: Record<string, string> = {
      HOME: DEFAULT_AGENT_HOME,
      TMPDIR: DEFAULT_TMP_MOUNT,
      PATH: '/bin:/usr/bin',
      ...(params.env ?? {}),
    };

    const selected = selectShellRuntime(params.script, requested, {
      osAvailable: osAllowed,
    });

    if (selected === 'os') {
      const osRes = await this.cell.execLinux(params.script, {
        cwd,
        env,
        stdin: params.stdin,
        timeoutMs,
        signal: params.signal,
        maxOutputBytes: this.config.limits.maxOutputBytes,
        atomic: params.atomic,
        rollbackOnNonZeroExit: params.rollbackOnNonZeroExit,
      });
      const syncCommit = osRes.exitCode === 0 ? this.syncWritableMountsIfAuto() : undefined;
      const outTrunc = truncateUtf8(osRes.stdout, this.config.limits.maxOutputBytes);
      const errTrunc = truncateUtf8(osRes.stderr, this.config.limits.maxOutputBytes);
      return {
        runtime: 'os',
        exitCode: osRes.exitCode,
        stdout: outTrunc.text,
        stderr: errTrunc.text,
        stdoutTruncated: Boolean(osRes.stdoutTruncated) || outTrunc.truncated,
        stderrTruncated: Boolean(osRes.stderrTruncated) || errTrunc.truncated,
        durationMs: osRes.durationMs,
        ...(syncCommit ? { syncCommit } : {}),
      };
    }

    const policy = this.mounts.buildPolicy();
    const scopedView = this.cell.withPolicy(policy);
    const netPolicy = this.network.toNanocellPolicy();

    const preSnap =
      requested === 'auto' && osAllowed ? this.cell.snapshot('__nanoneko_auto_os') : null;

    try {
      let exitCode: number;
      let stdout: string;
      let stderr: string;
      let stdoutTruncated = false;
      let stderrTruncated = false;
      let durationMs = 0;
      let escalationHint: string | undefined;

      if (isNativeVfsAdapter(scopedView.vfs)) {
        const res = await getSharedNativeEngine().execBash(scopedView.vfs, params.script, {
          cwd,
          env,
          stdin: params.stdin,
          timeoutMs,
          signal: params.signal,
          maxOutputBytes: this.config.limits.maxOutputBytes,
          memoryLimitBytes: this.config.limits.perToolMemoryBytes,
          atomic: params.atomic,
          rollbackOnNonZeroExit: params.rollbackOnNonZeroExit,
          allowNetwork: netPolicy.allowNetwork,
          networkPolicyJson: JSON.stringify(netPolicy),
          commandBus: this.cell.commandBus,
          ptcBus: this.cell.ptcBus,
          ptcToolsDisplayDir: this.cell.ptcToolsDir,
        });
        exitCode = res.exitCode;
        stdout = res.stdout;
        stderr = res.stderr;
        stdoutTruncated = res.stdoutTruncated;
        stderrTruncated = res.stderrTruncated;
        durationMs = res.stats.durationMs;
        escalationHint = res.escalationHint;
      } else {
        const res = await scopedView.exec(params.script, {
          cwd,
          env,
          stdin: params.stdin,
          timeoutMs,
          signal: params.signal,
          maxOutputBytes: this.config.limits.maxOutputBytes,
          atomic: params.atomic,
          rollbackOnNonZeroExit: params.rollbackOnNonZeroExit,
          allowNetwork: netPolicy.allowNetwork,
        });
        exitCode = res.exitCode;
        stdout = res.stdout;
        stderr = res.stderr;
        stdoutTruncated = Boolean(res.stdoutTruncated);
        stderrTruncated = Boolean(res.stderrTruncated);
        durationMs = res.durationMs;
        escalationHint = res.escalationHint;
      }

      const shouldEscalate =
        requested === 'auto' &&
        osAllowed &&
        (escalationHint === 'command-not-found' ||
          escalationHint === 'interpreter-unsupported' ||
          escalationHint === 'tool-unsupported' ||
          (exitCode === 127 && /command not found/i.test(stderr)));

      if (shouldEscalate) {
        if (preSnap) {
          this.cell.rollback(preSnap.id);
        }
        const osRes = await this.cell.execLinux(params.script, {
          cwd,
          env,
          stdin: params.stdin,
          timeoutMs,
          signal: params.signal,
          maxOutputBytes: this.config.limits.maxOutputBytes,
          atomic: params.atomic,
          rollbackOnNonZeroExit: params.rollbackOnNonZeroExit,
        });
        const syncCommit = osRes.exitCode === 0 ? this.syncWritableMountsIfAuto() : undefined;
        const outTrunc = truncateUtf8(osRes.stdout, this.config.limits.maxOutputBytes);
        const errTrunc = truncateUtf8(osRes.stderr, this.config.limits.maxOutputBytes);
        return {
          runtime: 'os',
          escalatedFrom: 'bash',
          exitCode: osRes.exitCode,
          stdout: outTrunc.text,
          stderr: errTrunc.text,
          stdoutTruncated: Boolean(osRes.stdoutTruncated) || outTrunc.truncated,
          stderrTruncated: Boolean(osRes.stderrTruncated) || errTrunc.truncated,
          durationMs: osRes.durationMs,
          ...(syncCommit ? { syncCommit } : {}),
        };
      }

      const syncCommit = exitCode === 0 ? this.syncWritableMountsIfAuto() : undefined;
      const blockedDomains = extractBlockedDomains(stderr);
      const outTrunc = truncateUtf8(stdout, this.config.limits.maxOutputBytes);
      const errTrunc = truncateUtf8(stderr, this.config.limits.maxOutputBytes);

      return {
        runtime: 'bash',
        exitCode,
        stdout: outTrunc.text,
        stderr: errTrunc.text,
        stdoutTruncated: stdoutTruncated || outTrunc.truncated,
        stderrTruncated: stderrTruncated || errTrunc.truncated,
        durationMs,
        ...(syncCommit ? { syncCommit } : {}),
        ...(blockedDomains.length > 0 ? { blockedDomains } : {}),
      };
    } finally {
      if (preSnap) {
        try {
          this.cell.deleteSnapshot(preSnap.id);
        } catch {
          // ignore
        }
      }
    }
  }

  // --- Snapshots & Overlay Sync ---

  createSnapshot(label?: string): SnapshotInfo {
    this.assertActive();
    return this.cell.snapshot(label);
  }

  listSnapshots(): SnapshotInfo[] {
    this.assertActive();
    return this.cell.listSnapshots();
  }

  rollbackSnapshot(snapshotId: string): void {
    this.assertActive();
    this.cell.rollback(snapshotId);
    this.syncWritableMountsIfAuto();
  }

  diffOverlay(guestPath?: string): Array<{ guestPath: string; diffs: DiffEntry[] }> {
    this.assertActive();
    const targets = guestPath
      ? [this.paths.toGuestPath(guestPath)]
      : this.mounts
          .listHostMounts()
          .filter((e) => e.mountMode === 'cow')
          .map((e) => e.canonicalGuestPath);

    return targets.map((gp) => ({
      guestPath: gp,
      diffs: this.cell.diffFromHost(gp),
    }));
  }

  commitOverlay(guestPath?: string): CommitResult {
    this.assertActive();
    const targets = guestPath
      ? [this.paths.toGuestPath(guestPath)]
      : this.mounts
          .listHostMounts()
          .filter((e) => e.mountMode === 'cow')
          .map((e) => e.canonicalGuestPath);

    let added = 0;
    let modified = 0;
    let deleted = 0;
    for (const gp of targets) {
      const diffs = this.cell.diffFromHost(gp);
      if (diffs.length === 0) continue;
      const res = this.cell.commitToHost({ guestPath: gp });
      added += res.added;
      modified += res.modified;
      deleted += res.deleted;
    }
    return { added, modified, deleted };
  }

  discardOverlay(guestPath?: string): void {
    this.assertActive();
    const targets = guestPath
      ? [this.paths.toGuestPath(guestPath)]
      : this.mounts
          .listHostMounts()
          .filter((e) => e.mountMode === 'cow')
          .map((e) => e.canonicalGuestPath);

    for (const gp of targets) {
      this.cell.discardOverlay(gp);
    }
  }

  syncWritableMountsIfAuto(): CommitResult | undefined {
    if (this.disposed || this.workspaceSync !== 'auto-commit') return undefined;
    return this.commitOverlay();
  }

  info(): SessionInfoSnapshot {
    this.assertActive();
    return {
      sessionId: this.sessionId,
      primaryWorkspaceHostDir: this.primaryWorkspaceHostDir,
      workspaceGuestPath: DEFAULT_WORKSPACE_MOUNT,
      workspaceSync: this.workspaceSync,
      networkMode: this.network.getMode(),
      grantedNetworkDomains: this.network.getSessionGrantedDomains(),
      osSandbox: {
        enabled: this.osBackendChoice !== 'off',
        backend: this.osBackendChoice,
        available: this.osBackendChoice !== 'off' && this.cell.osAvailable,
        booted: this.cell.osBooted,
      },
      mounts: this.layout.list().map((entry) => ({
        kind: entry.kind,
        guestPath: entry.canonicalGuestPath,
        ...(entry.hostDir ? { hostDir: entry.hostDir } : {}),
        mode: entry.mountMode,
        aliases: [...entry.aliases, ...entry.mountAliases],
      })),
      shadowAliases: this.mounts.listShadowAliases().map((b) => ({
        aliasGuestPath: b.aliasGuestPath,
        targetGuestPath: b.targetGuestPath,
      })),
      ptcNamespaces: this.cell.ptc.listNamespaces(),
      warnings: this.config.warnings,
    };
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    this.grants.dispose();
    this.mounts.disposeAll();
    this.layout.disposeAll();
    await this.cell.close();
  }

  private clampTimeout(requested?: number): number {
    if (requested === undefined || !Number.isFinite(requested) || requested <= 0) {
      return this.config.limits.defaultTimeoutMs;
    }
    return Math.min(Math.floor(requested), this.config.limits.maxTimeoutMs);
  }

  private assertActive(): void {
    if (this.disposed) {
      throw new Error(`SandboxSession '${this.sessionId}' has been disposed`);
    }
  }
}
