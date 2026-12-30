import * as fs from 'node:fs';
import * as path from 'node:path';
import type { AuditEvent } from '@nanocell/core';
import { loadNanonekoConfig } from '../config/loader.js';
import type { NanonekoConfig, OsSandboxBackendChoice } from '../config/schema.js';
import {
  SandboxSession,
  type MountApprovalPrompt,
  type NetworkDomainApprovalPrompt,
} from './sandbox-session.js';
import { SessionBindingRegistry } from './session-registry.js';

export interface SessionManagerOptions {
  readonly registry?: SessionBindingRegistry;
  readonly configPath?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly homeDir?: string;
  readonly onMountApproval?: MountApprovalPrompt;
  readonly onNetworkApproval?: NetworkDomainApprovalPrompt;
  readonly onSessionAudit?: (sessionId: string, event: AuditEvent) => void;
  readonly onSessionStateChange?: (sessionId: string) => void;
  readonly onSessionCreated?: (session: SandboxSession) => Promise<void> | void;
  readonly onSessionDisposed?: (sessionId: string) => void;
}

export interface ResolveSessionRequest {
  readonly sessionId?: string;
  readonly workspace?: string;
}

/**
 * Manages live {@link SandboxSession} instances keyed by Antigravity `rootConversationId`
 * (or fallback session ID) with automatic binding lookup from `SessionStart` hook records.
 */
export class SessionManager {
  private readonly registry: SessionBindingRegistry;
  private readonly opts: SessionManagerOptions;
  private readonly sessions = new Map<string, SandboxSession>();
  private readonly pendingCreations = new Map<string, Promise<SandboxSession>>();
  private disposed = false;

  constructor(opts: SessionManagerOptions = {}) {
    this.opts = opts;
    this.registry = opts.registry ?? new SessionBindingRegistry();
  }

  listSessions(): readonly SandboxSession[] {
    return Array.from(this.sessions.values()).filter((s) => !s.isDisposed);
  }

  async getOrCreate(req: ResolveSessionRequest = {}): Promise<SandboxSession> {
    if (this.disposed) {
      throw new Error('SessionManager has been disposed');
    }

    const binding = req.sessionId
      ? this.registry.readBinding(req.sessionId)
      : this.registry.readLatestBinding();

    const sessionId =
      req.sessionId?.trim() ||
      binding?.sessionId ||
      (req.workspace ? `ws:${path.resolve(req.workspace)}` : 'default');

    const existing = this.sessions.get(sessionId);
    if (existing && !existing.isDisposed) {
      return existing;
    }

    const inflight = this.pendingCreations.get(sessionId);
    if (inflight) {
      return inflight;
    }

    const creation = (async () => {
      const workspacePaths = this.resolveWorkspacePaths(
        req.workspace,
        binding?.workspacePaths,
        binding?.cwd,
      );
      const config = loadNanonekoConfig({
        configPath: this.opts.configPath,
        workspaceDir: workspacePaths[0],
        env: this.opts.env,
        homeDir: this.opts.homeDir,
      });

      const session = new SandboxSession({
        sessionId,
        workspacePaths,
        config,
        env: this.opts.env,
        homeDir: this.opts.homeDir,
        onMountApproval: this.opts.onMountApproval,
        onNetworkApproval: this.opts.onNetworkApproval,
        onAudit: this.opts.onSessionAudit
          ? (ev) => this.opts.onSessionAudit?.(sessionId, ev)
          : undefined,
        onStateChange: this.opts.onSessionStateChange
          ? () => this.opts.onSessionStateChange?.(sessionId)
          : undefined,
      });

      try {
        if (this.opts.onSessionCreated) {
          await this.opts.onSessionCreated(session);
        }
      } catch (err) {
        await session.dispose();
        throw err;
      }

      if (this.disposed) {
        await session.dispose();
        throw new Error('SessionManager has been disposed');
      }

      this.sessions.set(sessionId, session);
      return session;
    })();

    this.pendingCreations.set(sessionId, creation);
    try {
      return await creation;
    } finally {
      if (this.pendingCreations.get(sessionId) === creation) {
        this.pendingCreations.delete(sessionId);
      }
    }
  }

  /**
   * Recreate a Session with fresh VFS state (or an updated OS Sandbox backend selection).
   */
  async resetSession(
    req: ResolveSessionRequest & { osBackend?: OsSandboxBackendChoice } = {},
  ): Promise<SandboxSession> {
    const current = await this.getOrCreate(req);
    const sid = current.sessionId;
    const workspaces = current.mounts
      .listHostMounts()
      .filter((m) => current.mounts.isWorkspaceMount(m.canonicalGuestPath) && m.hostDir)
      .map((m) => m.hostDir!);
    const syncMode = current.getWorkspaceSyncMode();
    const netMode = current.network.getMode();
    const grantedDomains = current.network.getSessionGrantedDomains();
    const nextConfig: NanonekoConfig = req.osBackend
      ? {
          ...current.config,
          os:
            req.osBackend === 'off'
              ? { ...current.config.os, enabled: false }
              : { ...current.config.os, enabled: true, backend: req.osBackend },
        }
      : current.config;

    await current.dispose();
    this.sessions.delete(sid);
    this.opts.onSessionDisposed?.(sid);

    const rebuilt = new SandboxSession({
      sessionId: sid,
      workspacePaths: workspaces.length > 0 ? workspaces : [current.primaryWorkspaceHostDir],
      config: nextConfig,
      env: this.opts.env,
      homeDir: this.opts.homeDir,
      onMountApproval: this.opts.onMountApproval,
      onNetworkApproval: this.opts.onNetworkApproval,
      onAudit: this.opts.onSessionAudit ? (ev) => this.opts.onSessionAudit?.(sid, ev) : undefined,
      onStateChange: this.opts.onSessionStateChange
        ? () => this.opts.onSessionStateChange?.(sid)
        : undefined,
    });
    rebuilt.setWorkspaceSyncMode(syncMode);
    rebuilt.network.setMode(netMode);
    if (grantedDomains.length > 0) {
      rebuilt.network.grantDomains(grantedDomains);
    }

    try {
      if (this.opts.onSessionCreated) {
        await this.opts.onSessionCreated(rebuilt);
      }
    } catch (err) {
      await rebuilt.dispose();
      throw err;
    }

    this.sessions.set(sid, rebuilt);
    return rebuilt;
  }

  /**
   * Reload updated global/workspace configuration (including ToolPacks and `ptc.allow_overlay_commit`)
   * across live Sessions ONLY when each Session is idle and has no uncommitted CoW overlay edits.
   * Busy or dirty sessions are left untouched and reported clearly so callers can retry when idle.
   */
  async reloadIdleSessions(): Promise<
    ReadonlyArray<{
      readonly sessionId: string;
      readonly status: 'reloaded' | 'busy' | 'dirty-overlay';
      readonly inFlightCount?: number;
      readonly dirtyCount?: number;
      readonly reason?: string;
    }>
  > {
    const outcomes: Array<{
      readonly sessionId: string;
      readonly status: 'reloaded' | 'busy' | 'dirty-overlay';
      readonly inFlightCount?: number;
      readonly dirtyCount?: number;
      readonly reason?: string;
    }> = [];

    for (const current of this.listSessions()) {
      const sid = current.sessionId;
      if (!current.isIdle()) {
        outcomes.push({
          sessionId: sid,
          status: 'busy',
          inFlightCount: current.inFlightExecutionCount,
          reason: `Session '${sid}' has ${current.inFlightExecutionCount} call(s) in flight; changes will apply after it becomes idle.`,
        });
        continue;
      }

      const dirty = current.measureOverlayDirty();
      if (dirty.total > 0) {
        outcomes.push({
          sessionId: sid,
          status: 'dirty-overlay',
          dirtyCount: dirty.total,
          reason: `Session '${sid}' has ${dirty.total} staged CoW overlay change(s); commit or discard before reloading.`,
        });
        continue;
      }

      const workspaces = current.mounts
        .listHostMounts()
        .filter((m) => current.mounts.isWorkspaceMount(m.canonicalGuestPath) && m.hostDir)
        .map((m) => m.hostDir!);
      const wsList = workspaces.length > 0 ? workspaces : [current.primaryWorkspaceHostDir];
      const syncMode = current.getWorkspaceSyncMode();
      const netMode = current.network.getMode();
      const grantedDomains = current.network.getSessionGrantedDomains();

      const freshConfig = loadNanonekoConfig({
        configPath: this.opts.configPath,
        workspaceDir: wsList[0],
        env: this.opts.env,
        homeDir: this.opts.homeDir,
      });

      await current.dispose();
      this.sessions.delete(sid);
      this.opts.onSessionDisposed?.(sid);

      const rebuilt = new SandboxSession({
        sessionId: sid,
        workspacePaths: wsList,
        config: freshConfig,
        env: this.opts.env,
        homeDir: this.opts.homeDir,
        onMountApproval: this.opts.onMountApproval,
        onNetworkApproval: this.opts.onNetworkApproval,
        onAudit: this.opts.onSessionAudit ? (ev) => this.opts.onSessionAudit?.(sid, ev) : undefined,
        onStateChange: this.opts.onSessionStateChange
          ? () => this.opts.onSessionStateChange?.(sid)
          : undefined,
      });
      rebuilt.setWorkspaceSyncMode(syncMode);
      rebuilt.network.setMode(netMode);
      if (grantedDomains.length > 0) {
        rebuilt.network.grantDomains(grantedDomains);
      }

      if (this.opts.onSessionCreated) {
        await this.opts.onSessionCreated(rebuilt);
      }
      this.sessions.set(sid, rebuilt);
      outcomes.push({ sessionId: sid, status: 'reloaded' });
    }

    return outcomes;
  }

  async disposeAll(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    const all = Array.from(this.sessions.values()).reverse();
    this.sessions.clear();
    for (const s of all) {
      await s.dispose();
      this.opts.onSessionDisposed?.(s.sessionId);
    }
  }

  private resolveWorkspacePaths(
    explicitWorkspace?: string,
    bindingWorkspaces?: readonly string[],
    bindingCwd?: string,
  ): string[] {
    const filterExisting = (dirs: readonly string[]) =>
      dirs.filter((dir) => {
        try {
          return fs.existsSync(dir) && fs.statSync(dir).isDirectory();
        } catch {
          return false;
        }
      });

    // Authoritative SessionStart workspace bindings take precedence over tool-supplied overrides
    // so an agent turn cannot silently attach unrelated host directories without approval.
    if (bindingWorkspaces && bindingWorkspaces.length > 0) {
      const bound = filterExisting(
        bindingWorkspaces.filter((p) => p.trim().length > 0).map((p) => path.resolve(p.trim())),
      );
      if (bound.length > 0) return bound;
    }

    const candidates: string[] = [];
    if (explicitWorkspace?.trim()) {
      candidates.push(path.resolve(explicitWorkspace.trim()));
    }
    if (candidates.length === 0 && bindingCwd?.trim()) {
      candidates.push(path.resolve(bindingCwd.trim()));
    }
    if (candidates.length === 0) {
      candidates.push(process.cwd());
    }

    const existing = filterExisting(candidates);
    if (existing.length === 0) {
      throw new Error(
        `No valid workspace directory found (tried: ${candidates.join(', ')}). Pass an explicit 'workspace' path.`,
      );
    }
    return existing;
  }
}
