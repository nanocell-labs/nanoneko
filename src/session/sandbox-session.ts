import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  NativeWasmEngine,
  PtcReply,
  WasiHost,
  createNanocell,
  getSharedNativeEngine,
  isNativeVfsAdapter,
  joinPath,
  loadOsSandboxRuntime,
  normalizePath,
  resolveOsSandboxBackend,
  selectShellRuntime,
  type AuditEvent,
  type CommitResult,
  type DiffEntry,
  type HostMountMode,
  type Nanocell,
  type NanocellOsConfig,
  type PolicyVfsOptions,
  type RequestedRuntime,
  type SnapshotInfo,
  type Vfs,
} from '@nanocell/core';
import {
  AccessGrantStore,
  MountLayout,
  PathMapper,
  isSubpathOrEqual,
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
} from '../config/defaults.js';
import type {
  NanonekoConfig,
  NetworkPolicyMode,
  OsSandboxBackendChoice,
} from '../config/schema.js';
import { SingleOverlayMountManager, type MountDirectoryResult } from './mount-manager.js';
import { SessionNetworkPolicy, extractBlockedDomains } from './network-policy.js';
import type { OverlayDirtyMetrics, TmpUsageMetrics } from '../telemetry/types.js';

export type MountApprovalPrompt = (request: HostAccessRequest) => Promise<HostAccessDecision>;

export type NetworkDomainApprovalPrompt = (params: {
  sessionId: string;
  domains: readonly string[];
  reason: string;
}) => Promise<{ approved: boolean; approvedDomains: readonly string[] }>;

export interface SandboxSessionOptions {
  readonly sessionId: string;
  readonly workspacePaths: readonly string[];
  readonly config: NanonekoConfig;
  readonly env?: NodeJS.ProcessEnv;
  readonly homeDir?: string;
  readonly onMountApproval?: MountApprovalPrompt;
  readonly onNetworkApproval?: NetworkDomainApprovalPrompt;
  readonly onAudit?: (event: AuditEvent) => void;
  readonly onStateChange?: () => void;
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
  readonly onEscalate?: (from: 'bash', to: 'os') => void;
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
  readonly rolledBack?: boolean;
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
  readonly requestNetworkDomains?: readonly string[];
  readonly onEscalate?: (from: 'bash', to: 'os') => void;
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
  readonly rolledBack?: boolean;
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

function isOsBackendUsable(cfg: NanonekoConfig['os']): boolean {
  if (!cfg.enabled) return false;
  return resolveOsSandboxBackend(cfg.backend) !== null;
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

const WINDOWS_ABS_OR_DRIVE_RE = /^[A-Za-z]:(?:[\\/]|$)/;

/**
 * Mirror `OverlayVfs::validate_commit_symlink_target` depth rules for relative targets
 * so escaping symlinks (including `../workspace/...`) are detected identically.
 */
function doesRelativeSymlinkEscapeMount(relLinkPathInMount: string, rawTarget: string): boolean {
  if (!rawTarget) return false;
  if (WINDOWS_ABS_OR_DRIVE_RE.test(rawTarget) || rawTarget.startsWith('\\\\')) {
    return true;
  }
  const normRel = normalizePath(relLinkPathInMount);
  const parent = path.posix.dirname(normRel);
  let depth = parent === '/' ? 0 : parent.slice(1).split('/').filter(Boolean).length;
  for (const part of rawTarget.replace(/\\/g, '/').split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      depth -= 1;
      if (depth < 0) return true;
    } else {
      depth += 1;
    }
  }
  return false;
}

/**
 * Isolated nanoneko **Session** directly composing `createNanocell({ ..., os })` with
 * `@nanocell/harness-runtime` primitives (`MountLayout`, `PathMapper`, `buildMirroredPolicy`,
 * `AccessGrantStore`) while preserving optional **OS Sandbox** support.
 */
export class SandboxSession {
  readonly sessionId: string;
  readonly createdAt = Date.now();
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
  private readonly nativeEngine: NativeWasmEngine;
  private readonly loadedToolboxes: string[] = [];
  private livePolicy: PolicyVfsOptions = { rules: [], defaultAccess: 'ro' };
  private livePolicyVfs!: Vfs;
  private osHost: WasiHost | null = null;
  private readonly onMountApproval?: MountApprovalPrompt;
  private readonly onNetworkApproval?: NetworkDomainApprovalPrompt;
  private readonly onAudit?: (event: AuditEvent) => void;
  private readonly onStateChange?: () => void;
  private disposed = false;

  constructor(opts: SandboxSessionOptions) {
    this.sessionId = opts.sessionId;
    this.config = opts.config;
    this.workspaceSync = opts.config.workspaceSync;
    this.osBackendChoice = opts.config.os.enabled ? opts.config.os.backend : 'off';
    this.onMountApproval = opts.onMountApproval;
    this.onNetworkApproval = opts.onNetworkApproval;
    this.onAudit = opts.onAudit;
    this.onStateChange = opts.onStateChange;

    const { canonical: primaryWorkspace } = resolveExistingHostDir(opts.workspacePaths[0]!);
    this.primaryWorkspaceHostDir = primaryWorkspace;

    this.network = new SessionNetworkPolicy(opts.config.network);

    const hardDenyPaths = Array.from(
      new Set([
        ...getDefaultHardDenyHostPaths(opts.env, opts.homeDir),
        ...opts.config.extraHardDenyHostPaths,
      ]),
    );

    // Use a dedicated NativeWasmEngine when optional WASI toolboxes are enabled so
    // `cell.loadToolbox` and `execShell` execute against the exact same engine instance.
    const hasEnabledToolboxes = Object.values(opts.config.toolboxes).some((tb) => tb.enabled);
    this.nativeEngine = hasEnabledToolboxes
      ? new NativeWasmEngine({
          defaultMemoryLimitBytes: opts.config.limits.perToolMemoryBytes,
        })
      : getSharedNativeEngine();

    const osConfig: NanocellOsConfig = isOsBackendUsable(opts.config.os)
      ? {
          enabled: true,
          backend: opts.config.os.backend,
          ...(opts.config.os.distro ? { distro: opts.config.os.distro } : {}),
          ...(opts.config.os.persist !== undefined ? { persist: opts.config.os.persist } : {}),
          ...(opts.config.os.memoryMiB !== undefined
            ? { memoryMiB: opts.config.os.memoryMiB }
            : {}),
          factory: async (_host, runtimeOpts) => {
            this.syncLivePolicy();
            const osHost = new WasiHost({
              vfs: this.cell.vfs,
              policyVfs: this.livePolicyVfs,
              policy: this.livePolicy,
              commandBus: this.cell.commandBus,
              ptcBus: this.cell.ptcBus,
              devices: this.cell.devices,
              onAudit: (ev) => this.recordAudit(ev),
              maxOutputBytes: this.config.limits.maxOutputBytes,
            });
            this.osHost = osHost;
            const netPolicy = this.network.toNanocellPolicy();
            const effectiveNetwork = netPolicy.allowNetwork && (this.config.os.network ?? true);
            return loadOsSandboxRuntime(osHost, {
              ...runtimeOpts,
              network: effectiveNetwork,
              networkPolicy: netPolicy as unknown as Record<string, unknown>,
            });
          },
        }
      : false;

    const nanocellRootDir = opts.env?.NANOCELL_ROOT_DIR?.trim() || undefined;

    this.cell = createNanocell({
      workDir: DEFAULT_WORKSPACE_MOUNT,
      homeDir: DEFAULT_AGENT_HOME,
      os: osConfig,
      ...(nanocellRootDir ? { storage: { rootDir: nanocellRootDir } } : {}),
      limits: {
        maxOutputBytes: opts.config.limits.maxOutputBytes,
      },
      runtime: {
        nativeEngine: this.nativeEngine,
        // Disable Nanocell's built-in mount helpers so all mount requests route strictly
        // through SingleOverlayMountManager without double-mounting via executeMountRequest.
        mountCommand: false,
        onAudit: (ev) => this.onAudit?.(ev),
      },
    });

    this.registerSingleOverlayMountBridges();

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
            commands: tb.commands ? [...tb.commands] : undefined,
            include: tb.include ? [...tb.include] : undefined,
            exclude: tb.exclude ? [...tb.exclude] : undefined,
          });
          this.loadedToolboxes.push(name);
        } catch (err) {
          process.stderr.write(
            `[nanoneko] optional toolbox '${name}' unavailable: ${
              err instanceof Error ? err.message : String(err)
            }\n`,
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
    this.syncLivePolicy();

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

  getLoadedToolboxNames(): readonly string[] {
    return [...this.loadedToolboxes];
  }

  /**
   * Compute exact dirty file counts across all active Copy-on-Write mounts.
   */
  measureOverlayDirty(): OverlayDirtyMetrics {
    if (this.disposed) {
      return { added: 0, modified: 0, deleted: 0, total: 0 };
    }
    let added = 0;
    let modified = 0;
    let deleted = 0;
    try {
      for (const group of this.diffOverlay()) {
        for (const d of group.diffs) {
          if (d.kind === 'added') added++;
          else if (d.kind === 'modified') modified++;
          else if (d.kind === 'deleted') deleted++;
        }
      }
    } catch {
      // Ignore transient diff errors during disposal
    }
    return { added, modified, deleted, total: added + modified + deleted };
  }

  /**
   * Perform a bounded recursive walk of ephemeral `/tmp` to report logical bytes and inode counts
   * against the configured quota limits without scanning unbounded trees.
   */
  measureTmpUsage(): TmpUsageMetrics {
    const maxBytes = this.config.limits.tmpMaxBytes;
    const maxNodes = this.config.limits.tmpMaxNodes;
    if (this.disposed) {
      return { usedBytes: 0, maxBytes, usedNodes: 0, maxNodes };
    }
    const maxVisit = maxNodes + 256;
    let usedBytes = 0;
    let usedNodes = 0;
    let truncatedScan = false;
    const queue: string[] = [DEFAULT_TMP_MOUNT];

    try {
      while (queue.length > 0) {
        const dir = queue.pop()!;
        let entries;
        try {
          entries = this.cell.vfs.readdir(dir);
        } catch {
          continue;
        }
        for (const entry of entries) {
          if (usedNodes >= maxVisit) {
            truncatedScan = true;
            break;
          }
          const child = joinPath(dir, entry.name);
          usedNodes++;
          try {
            const st = this.cell.vfs.lstat(child);
            if (st.type === 'dir') {
              queue.push(child);
            } else if (st.type === 'file') {
              usedBytes += st.size;
            }
          } catch {
            // ignore concurrent removals
          }
        }
        if (truncatedScan) break;
      }
    } catch {
      // best-effort tmp scan
    }

    return {
      usedBytes,
      maxBytes,
      usedNodes,
      maxNodes,
      ...(truncatedScan ? { truncatedScan: true } : {}),
    };
  }

  getWorkspaceSyncMode(): WorkspaceSyncMode {
    return this.workspaceSync;
  }

  setWorkspaceSyncMode(mode: WorkspaceSyncMode): void {
    this.assertActive();
    this.workspaceSync = mode;
    this.onStateChange?.();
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

    const covering = this.mounts.findCoveringHostMount(canonicalTarget);
    if (covering && (covering.effectiveAccess === 'rw' || params.mode === 'ro')) {
      const reused = this.mounts.mountHostDirectory(canonicalTarget, params.mode);
      this.syncLivePolicy();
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
      grantedMode,
    );
    this.syncLivePolicy();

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
    const targetHostDir = this.mounts.resolveTargetHostDir(hostDirOrGuestPath);
    const removed = this.mounts.unmountHostDirectory(hostDirOrGuestPath);
    if (removed) {
      this.grants.revoke(this.sessionId, targetHostDir ?? hostDirOrGuestPath);
      this.syncLivePolicy();
    }
    return removed;
  }

  async ensureNetworkDomainsApproved(
    domains: readonly string[],
    reason: string,
  ): Promise<{ approved: boolean; approvedDomains: readonly string[] }> {
    this.assertActive();
    if (domains.length === 0) return { approved: true, approvedDomains: [] };
    if (this.network.getMode() === 'deny') {
      return { approved: false, approvedDomains: [] };
    }
    if (this.network.getMode() !== 'ask') {
      return { approved: true, approvedDomains: domains };
    }

    const grantable = domains.filter((d) => !this.network.isExplicitlyDenied(d));
    if (grantable.length === 0) {
      return { approved: false, approvedDomains: [] };
    }
    const missing = grantable.filter((d) => !this.network.isDomainAllowedInAskMode(d));
    if (missing.length === 0) {
      return { approved: true, approvedDomains: grantable };
    }
    if (!this.onNetworkApproval) {
      return { approved: false, approvedDomains: [] };
    }
    const res = await this.onNetworkApproval({
      sessionId: this.sessionId,
      domains: missing,
      reason,
    });
    const safeApproved = res.approvedDomains.filter((d) => !this.network.isExplicitlyDenied(d));
    if (res.approved && safeApproved.length > 0) {
      this.network.grantDomains(safeApproved);
      await this.syncOsNetworkPolicy();
    }
    return { approved: res.approved && safeApproved.length > 0, approvedDomains: safeApproved };
  }

  /**
   * Push the current session `NetworkPolicy` into an already-booted pure-Rust OS Sandbox
   * without restarting the VM.
   */
  async syncOsNetworkPolicy(): Promise<void> {
    if (this.disposed || !this.cell.os.booted) return;
    try {
      const rt = await this.cell.os.runtime();
      const netPolicy = this.network.toNanocellPolicy();
      const effectiveNetwork = netPolicy.allowNetwork && (this.config.os.network ?? true);
      rt.setNetworkPolicy?.(netPolicy as unknown as Record<string, unknown>, effectiveNetwork);
    } catch {
      // Ignore if OS Sandbox is not booted or does not support live policy updates
    }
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
        `PTC script requested outbound network access to: ${params.requestNetworkDomains.join(', ')}`,
      );
    }

    const scopedView = this.syncLivePolicy();
    const nativeVfs = isNativeVfsAdapter(scopedView.vfs) ? scopedView.vfs : undefined;
    const netPolicy = this.network.toNanocellPolicy();

    const env: Record<string, string> = {
      HOME: DEFAULT_AGENT_HOME,
      TMPDIR: DEFAULT_TMP_MOUNT,
      ...params.env,
    };

    const autoSnap =
      this.workspaceSync === 'auto-commit' ? this.cell.snapshot('__nanoneko_auto_commit') : null;

    // Route both Monty and QuickJS through `this.nativeEngine` so Rust `CoreExecutor`
    // supplies the sandboxed `subprocess` runner (sharing `PolicyVfs` and loaded toolboxes).
    const runOnce = async () => {
      if (language === 'py') {
        return this.nativeEngine.execPy(this.cell.host, params.code, {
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
          nativeVfs,
          onAudit: (ev) => this.recordAudit(ev),
        });
      }
      return this.nativeEngine.execJs(this.cell.host, params.code, {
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
        nativeVfs,
        onAudit: (ev) => this.recordAudit(ev),
      });
    };

    try {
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
          `PTC script attempted outbound access to blocked domain(s): ${blockedDomains.join(', ')}`,
        );
        if (approval.approved && approval.approvedDomains.length > 0) {
          const refreshedNet = this.network.toNanocellPolicy();
          Object.assign(netPolicy, refreshedNet);
          res = await runOnce();
          blockedDomains = extractBlockedDomains(`${res.error ?? ''}\n${res.stderr}`);
        }
      }

      let syncCommit: CommitResult | undefined;
      let exitCode = res.exitCode;
      let error = res.error;
      let rolledBack = params.atomic === true && res.exitCode !== 0;
      if (res.exitCode === 0) {
        const syncOutcome = this.syncAutoCommitOrRollback(autoSnap?.id);
        syncCommit = syncOutcome.commit;
        if (syncOutcome.syncError) {
          exitCode = 1;
          rolledBack = true;
          error = error ? `${error}\n${syncOutcome.syncError}` : syncOutcome.syncError;
        }
      } else if (this.workspaceSync === 'auto-commit') {
        this.pruneEscapingSymlinks();
      }

      const outTrunc = truncateUtf8(res.stdout, this.config.limits.maxOutputBytes);
      const errTrunc = truncateUtf8(res.stderr, this.config.limits.maxOutputBytes);

      return {
        runtime: language,
        exitCode,
        stdout: outTrunc.text,
        stderr: errTrunc.text,
        ...(res.value !== undefined ? { value: res.value } : {}),
        ...(error !== undefined ? { error } : {}),
        stdoutTruncated: res.stdoutTruncated || outTrunc.truncated,
        stderrTruncated: res.stderrTruncated || errTrunc.truncated,
        durationMs: res.durationMs,
        ...(rolledBack ? { rolledBack: true } : {}),
        ...(syncCommit ? { syncCommit } : {}),
        ...(blockedDomains.length > 0 ? { blockedDomains } : {}),
      };
    } finally {
      if (autoSnap) {
        try {
          this.cell.deleteSnapshot(autoSnap.id);
        } catch {
          // ignore
        }
      }
    }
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

    if (params.requestNetworkDomains && params.requestNetworkDomains.length > 0) {
      await this.ensureNetworkDomainsApproved(
        params.requestNetworkDomains,
        `Shell script requested outbound network access to: ${params.requestNetworkDomains.join(', ')}`,
      );
    }

    const osAllowed = this.osBackendChoice !== 'off' && this.cell.os.available;

    const env: Record<string, string> = {
      HOME: DEFAULT_AGENT_HOME,
      TMPDIR: DEFAULT_TMP_MOUNT,
      PATH: '/bin:/usr/bin',
      ...params.env,
    };

    const selected = selectShellRuntime(params.script, requested, {
      osAvailable: osAllowed,
    });

    const scopedView = this.syncLivePolicy();
    const autoSnap =
      this.workspaceSync === 'auto-commit' ? this.cell.snapshot('__nanoneko_auto_commit') : null;

    try {
      if (selected === 'os') {
        const netPolicy = this.network.toNanocellPolicy();
        const effectiveOsNetwork = netPolicy.allowNetwork && (this.config.os.network ?? true);
        const osRes = await this.cell.os.exec(params.script, {
          cwd,
          env,
          stdin: params.stdin,
          timeoutMs,
          signal: params.signal,
          maxOutputBytes: this.config.limits.maxOutputBytes,
          atomic: params.atomic,
          rollbackOnNonZeroExit: params.rollbackOnNonZeroExit,
          policyOverride: this.livePolicy,
          allowNetwork: effectiveOsNetwork,
          networkPolicy: netPolicy as unknown as Record<string, unknown>,
        });
        let syncCommit: CommitResult | undefined;
        let exitCode = osRes.exitCode;
        let stderr = osRes.stderr;
        let rolledBack =
          params.atomic === true && params.rollbackOnNonZeroExit === true && osRes.exitCode !== 0;
        if (osRes.exitCode === 0) {
          const syncOutcome = this.syncAutoCommitOrRollback(autoSnap?.id);
          syncCommit = syncOutcome.commit;
          if (syncOutcome.syncError) {
            exitCode = 1;
            rolledBack = true;
            stderr = stderr
              ? `${stderr.trimEnd()}\n${syncOutcome.syncError}\n`
              : `${syncOutcome.syncError}\n`;
          }
        } else if (this.workspaceSync === 'auto-commit') {
          this.pruneEscapingSymlinks();
        }
        const outTrunc = truncateUtf8(osRes.stdout, this.config.limits.maxOutputBytes);
        const errTrunc = truncateUtf8(stderr, this.config.limits.maxOutputBytes);
        return {
          runtime: 'os',
          exitCode,
          stdout: outTrunc.text,
          stderr: errTrunc.text,
          stdoutTruncated: Boolean(osRes.stdoutTruncated) || outTrunc.truncated,
          stderrTruncated: Boolean(osRes.stderrTruncated) || errTrunc.truncated,
          durationMs: osRes.durationMs,
          ...(rolledBack ? { rolledBack: true } : {}),
          ...(syncCommit ? { syncCommit } : {}),
        };
      }

      let netPolicy = this.network.toNanocellPolicy();

      const preSnap =
        requested === 'auto' && osAllowed ? this.cell.snapshot('__nanoneko_auto_os') : null;

      const runBashOnce = async () => {
        if (isNativeVfsAdapter(scopedView.vfs)) {
          const res = await this.nativeEngine.execBash(scopedView.vfs, params.script, {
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
          return {
            exitCode: res.exitCode,
            stdout: res.stdout,
            stderr: res.stderr,
            stdoutTruncated: res.stdoutTruncated,
            stderrTruncated: res.stderrTruncated,
            durationMs: res.stats.durationMs,
            escalationHint: res.escalationHint,
          };
        }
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
        return {
          exitCode: res.exitCode,
          stdout: res.stdout,
          stderr: res.stderr,
          stdoutTruncated: Boolean(res.stdoutTruncated),
          stderrTruncated: Boolean(res.stderrTruncated),
          durationMs: res.durationMs,
          escalationHint: res.escalationHint,
        };
      };

      try {
        let bashRes = await runBashOnce();

        const shouldEscalate =
          requested === 'auto' &&
          osAllowed &&
          (bashRes.escalationHint === 'command-not-found' ||
            bashRes.escalationHint === 'interpreter-unsupported' ||
            bashRes.escalationHint === 'tool-unsupported' ||
            (bashRes.exitCode === 127 && /command not found/i.test(bashRes.stderr)));

        if (shouldEscalate) {
          params.onEscalate?.('bash', 'os');
          if (preSnap) {
            this.cell.rollback(preSnap.id);
          }
          this.syncLivePolicy();
          const osNetPolicy = this.network.toNanocellPolicy();
          const effectiveOsNetwork = osNetPolicy.allowNetwork && (this.config.os.network ?? true);
          const osRes = await this.cell.os.exec(params.script, {
            cwd,
            env,
            stdin: params.stdin,
            timeoutMs,
            signal: params.signal,
            maxOutputBytes: this.config.limits.maxOutputBytes,
            atomic: params.atomic,
            rollbackOnNonZeroExit: params.rollbackOnNonZeroExit,
            policyOverride: this.livePolicy,
            allowNetwork: effectiveOsNetwork,
            networkPolicy: osNetPolicy as unknown as Record<string, unknown>,
          });
          let syncCommit: CommitResult | undefined;
          let exitCode = osRes.exitCode;
          let stderr = osRes.stderr;
          let rolledBack =
            params.atomic === true && params.rollbackOnNonZeroExit === true && osRes.exitCode !== 0;
          if (osRes.exitCode === 0) {
            const syncOutcome = this.syncAutoCommitOrRollback(autoSnap?.id);
            syncCommit = syncOutcome.commit;
            if (syncOutcome.syncError) {
              exitCode = 1;
              rolledBack = true;
              stderr = stderr
                ? `${stderr.trimEnd()}\n${syncOutcome.syncError}\n`
                : `${syncOutcome.syncError}\n`;
            }
          } else if (this.workspaceSync === 'auto-commit') {
            this.pruneEscapingSymlinks();
          }
          const outTrunc = truncateUtf8(osRes.stdout, this.config.limits.maxOutputBytes);
          const errTrunc = truncateUtf8(stderr, this.config.limits.maxOutputBytes);
          return {
            runtime: 'os',
            escalatedFrom: 'bash',
            exitCode,
            stdout: outTrunc.text,
            stderr: errTrunc.text,
            stdoutTruncated: Boolean(osRes.stdoutTruncated) || outTrunc.truncated,
            stderrTruncated: Boolean(osRes.stderrTruncated) || errTrunc.truncated,
            durationMs: osRes.durationMs,
            ...(rolledBack ? { rolledBack: true } : {}),
            ...(syncCommit ? { syncCommit } : {}),
          };
        }

        let blockedDomains = extractBlockedDomains(bashRes.stderr);
        if (
          bashRes.exitCode !== 0 &&
          this.network.getMode() === 'ask' &&
          blockedDomains.length > 0 &&
          this.onNetworkApproval
        ) {
          const approval = await this.ensureNetworkDomainsApproved(
            blockedDomains,
            `Shell script attempted outbound access to blocked domain(s): ${blockedDomains.join(', ')}`,
          );
          if (approval.approved && approval.approvedDomains.length > 0) {
            netPolicy = this.network.toNanocellPolicy();
            bashRes = await runBashOnce();
            blockedDomains = extractBlockedDomains(bashRes.stderr);
          }
        }

        let syncCommit: CommitResult | undefined;
        let exitCode = bashRes.exitCode;
        let stderr = bashRes.stderr;
        let rolledBack =
          params.atomic === true && params.rollbackOnNonZeroExit === true && bashRes.exitCode !== 0;
        if (bashRes.exitCode === 0) {
          const syncOutcome = this.syncAutoCommitOrRollback(autoSnap?.id);
          syncCommit = syncOutcome.commit;
          if (syncOutcome.syncError) {
            exitCode = 1;
            rolledBack = true;
            stderr = stderr
              ? `${stderr.trimEnd()}\n${syncOutcome.syncError}\n`
              : `${syncOutcome.syncError}\n`;
          }
        } else if (this.workspaceSync === 'auto-commit') {
          this.pruneEscapingSymlinks();
        }
        const outTrunc = truncateUtf8(bashRes.stdout, this.config.limits.maxOutputBytes);
        const errTrunc = truncateUtf8(stderr, this.config.limits.maxOutputBytes);

        return {
          runtime: 'bash',
          exitCode,
          stdout: outTrunc.text,
          stderr: errTrunc.text,
          stdoutTruncated: bashRes.stdoutTruncated || outTrunc.truncated,
          stderrTruncated: bashRes.stderrTruncated || errTrunc.truncated,
          durationMs: bashRes.durationMs,
          ...(rolledBack ? { rolledBack: true } : {}),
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
    } finally {
      if (autoSnap) {
        try {
          this.cell.deleteSnapshot(autoSnap.id);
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
      this.normalizeIntraMountSymlinks(gp, diffs);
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

  /**
   * Commit dirty CoW overlays in `auto-commit` mode, rolling back to `preExecSnapshotId`
   * (and pruning any leftover uncommittable escaping symlinks) if `commitToHost` fails so
   * a single rejected write can never permanently poison subsequent Session commands.
   */
  private syncAutoCommitOrRollback(preExecSnapshotId?: string): {
    commit?: CommitResult;
    syncError?: string;
  } {
    if (this.disposed || this.workspaceSync !== 'auto-commit') return {};
    try {
      return { commit: this.commitOverlay() };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (preExecSnapshotId) {
        try {
          this.cell.rollback(preExecSnapshotId);
        } catch {
          // Proceed with escaping-symlink cleanup below even if snapshot rollback fails.
        }
      }
      const pruned = this.pruneEscapingSymlinks();
      const suffix =
        pruned.length > 0
          ? ` (overlay rolled back and pruned uncommittable symlink(s): ${pruned.join(', ')})`
          : preExecSnapshotId
            ? ' (overlay rolled back to keep session healthy)'
            : '';
      return {
        syncError: `Auto-commit failed: ${message}${suffix}`,
      };
    }
  }

  /**
   * Rewrite intra-mount absolute guest symlinks (for example `/home/agent/workspace/a.txt`
   * or a mirror alias pointing inside the same CoW mount) into portable relative targets
   * before `commitToHost`, because `OverlayVfs::validate_commit_symlink_target` rejects
   * absolute guest paths that do not match the host `lowerDir` prefix.
   */
  private normalizeIntraMountSymlinks(mountGuestPath: string, diffs: readonly DiffEntry[]): void {
    const mountEntry = this.layout.getByGuestPath(mountGuestPath);
    if (!mountEntry) return;

    const prefixes = Array.from(
      new Set(
        [mountEntry.canonicalGuestPath, ...mountEntry.aliases, ...mountEntry.mountAliases].map(
          (p) => normalizePath(p),
        ),
      ),
    ).sort((a, b) => b.length - a.length);

    for (const diff of diffs) {
      if (diff.kind === 'deleted') continue;
      const fullGuestPath = joinPath(mountGuestPath, diff.path);
      let st;
      try {
        st = this.cell.vfs.lstat(fullGuestPath);
      } catch {
        continue;
      }
      if (st.type !== 'symlink') continue;

      let rawTarget: string;
      try {
        rawTarget = this.cell.vfs.readlink(fullGuestPath);
      } catch {
        continue;
      }
      if (!rawTarget.startsWith('/')) continue;

      const normTarget = normalizePath(rawTarget);
      const matchedPrefix = prefixes.find((p) => isSubpathOrEqual(normTarget, p));
      if (!matchedPrefix) continue;

      const relInsideMount =
        normTarget === matchedPrefix ? '' : normTarget.slice(matchedPrefix.length + 1);
      const canonicalTarget = relInsideMount
        ? joinPath(mountGuestPath, relInsideMount)
        : mountGuestPath;
      if (!isSubpathOrEqual(canonicalTarget, mountGuestPath)) continue;

      const parentDir = path.posix.dirname(fullGuestPath);
      const relTarget = path.posix.relative(parentDir, canonicalTarget) || '.';
      if (doesRelativeSymlinkEscapeMount(diff.path, relTarget)) continue;

      this.cell.vfs.rm(fullGuestPath);
      this.cell.vfs.symlink(relTarget, fullGuestPath);
    }
  }

  /**
   * Remove symlinks in CoW overlays whose target escapes the mount's `lowerDir` boundary
   * so they cannot survive a failed command and poison future `auto-commit` operations.
   */
  private pruneEscapingSymlinks(): string[] {
    const removed: string[] = [];
    const cowMounts = this.mounts
      .listHostMounts()
      .filter((e) => e.mountMode === 'cow')
      .map((e) => e.canonicalGuestPath);

    for (const gp of cowMounts) {
      let diffs: DiffEntry[];
      try {
        diffs = this.cell.diffFromHost(gp);
      } catch {
        continue;
      }
      if (diffs.length === 0) continue;
      this.normalizeIntraMountSymlinks(gp, diffs);

      for (const diff of diffs) {
        if (diff.kind === 'deleted') continue;
        const fullGuestPath = joinPath(gp, diff.path);
        let st;
        try {
          st = this.cell.vfs.lstat(fullGuestPath);
        } catch {
          continue;
        }
        if (st.type !== 'symlink') continue;

        let rawTarget: string;
        try {
          rawTarget = this.cell.vfs.readlink(fullGuestPath);
        } catch {
          continue;
        }
        const escapes =
          rawTarget.startsWith('/') || doesRelativeSymlinkEscapeMount(diff.path, rawTarget);
        if (!escapes) continue;

        try {
          this.cell.vfs.rm(fullGuestPath);
          removed.push(fullGuestPath);
        } catch {
          // best-effort cleanup
        }
      }
    }
    return removed;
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
        available: this.osBackendChoice !== 'off' && this.cell.os.available,
        booted: this.cell.os.booted,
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
    if (
      this.livePolicyVfs &&
      isNativeVfsAdapter(this.livePolicyVfs) &&
      this.livePolicyVfs !== this.cell.vfs
    ) {
      this.livePolicyVfs.close();
    }
    this.mounts.disposeAll();
    this.layout.disposeAll();
    await this.cell.close();
  }

  private syncLivePolicy() {
    this.livePolicy = this.mounts.buildPolicy();
    const scopedView = this.cell.withPolicy(this.livePolicy);
    this.livePolicyVfs = scopedView.vfs;
    const cellHost = this.cell.host as { policyOptions?: PolicyVfsOptions; vfs: Vfs };
    cellHost.policyOptions = this.livePolicy;
    cellHost.vfs = this.livePolicyVfs;
    if (this.osHost) {
      (this.osHost as { policyOptions?: PolicyVfsOptions }).policyOptions = this.livePolicy;
    }
    return scopedView;
  }

  private registerSingleOverlayMountBridges(): void {
    this.cell.ptc.registerPreset({
      name: 'requestMount',
      description:
        'Request session-scoped host approval to mount a host directory while enforcing the Single-Overlay Invariant.',
      parameters: {
        type: 'object',
        properties: {
          hostDir: { type: 'string', description: 'Absolute host directory path to mount' },
          mode: { type: 'string', enum: ['ro', 'cow'], description: 'Mount mode (ro or cow)' },
          ro: { type: 'boolean', description: 'Shorthand for read-only mode' },
          reason: { type: 'string', description: 'Human-readable justification for approval' },
        },
        required: ['hostDir'],
      },
      execute: async (rawArgs) => {
        const args = (rawArgs ?? {}) as Record<string, unknown>;
        const hostDir = typeof args.hostDir === 'string' ? args.hostDir.trim() : '';
        if (!hostDir) {
          return PtcReply.error('Missing required field "hostDir"');
        }
        const mode: HostMountMode = args.ro === true ? 'ro' : args.mode === 'cow' ? 'cow' : 'ro';
        const outcome = await this.requestHostMount({
          hostDir,
          mode,
          reason: typeof args.reason === 'string' ? args.reason : undefined,
        });
        return PtcReply.json(outcome);
      },
    });

    this.cell.registerTool('nanocell-mount', async (req) => {
      const args = req.args;
      if (args.length === 0) {
        return {
          exitCode: 2,
          stderr:
            'usage: nanocell-mount list | nanocell-mount <hostDir> [--ro|--cow] [--reason <text>]\n',
        };
      }
      if (args[0] === 'list' || args[0] === '--list') {
        const mounts = this.info().mounts;
        if (args.includes('--json')) {
          return { exitCode: 0, stdout: `${JSON.stringify(mounts)}\n` };
        }
        const lines = mounts.map((m) => `${m.guestPath}\t${m.mode}\t${m.hostDir ?? ''}`);
        return { exitCode: 0, stdout: lines.length > 0 ? `${lines.join('\n')}\n` : '' };
      }

      let mode: HostMountMode = 'ro';
      let reason: string | undefined;
      let json = false;
      let hostDir = '';
      for (let i = 0; i < args.length; i++) {
        const a = args[i]!;
        if (a === '--cow') mode = 'cow';
        else if (a === '--ro') mode = 'ro';
        else if (a === '--json') json = true;
        else if (a === '--reason' && i + 1 < args.length) reason = args[++i];
        else if (!hostDir && !a.startsWith('-')) hostDir = a;
      }
      if (!hostDir) {
        return { exitCode: 2, stderr: 'missing <hostDir> argument\n' };
      }
      const outcome = await this.requestHostMount({ hostDir, mode, reason });
      if (json) {
        return {
          exitCode: outcome.granted ? 0 : 1,
          stdout: `${JSON.stringify(outcome)}\n`,
          stderr: outcome.granted ? '' : `mount denied: ${outcome.reason ?? 'denied'}\n`,
        };
      }
      if (!outcome.granted) {
        return { exitCode: 1, stderr: `mount denied: ${outcome.reason ?? 'denied'}\n` };
      }
      return {
        exitCode: 0,
        stdout: `mounted ${outcome.hostDir} at ${outcome.guestPath} (${outcome.mode})\n`,
      };
    });
  }

  private recordAudit(event: AuditEvent): void {
    this.cell.audit.sink(event);
    this.onAudit?.(event);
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
