import * as fs from 'node:fs';
import * as path from 'node:path';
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
  readonly onSessionCreated?: (session: SandboxSession) => Promise<void> | void;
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
  private disposed = false;

  constructor(opts: SessionManagerOptions = {}) {
    this.opts = opts;
    this.registry = opts.registry ?? new SessionBindingRegistry();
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
      if (req.workspace) {
        const resolved = path.resolve(req.workspace);
        if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
          // Ensure explicitly passed workspace is attached if not already covered
          existing.mounts.mountHostDirectory(resolved, 'cow', { isWorkspace: true });
        }
      }
      return existing;
    }

    const workspacePaths = this.resolveWorkspacePaths(req.workspace, binding?.workspacePaths, binding?.cwd);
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
      onMountApproval: this.opts.onMountApproval,
      onNetworkApproval: this.opts.onNetworkApproval,
    });

    this.sessions.set(sessionId, session);
    if (this.opts.onSessionCreated) {
      await this.opts.onSessionCreated(session);
    }
    return session;
  }

  /**
   * Recreate a Session with fresh VFS state (or an updated OS Sandbox backend selection).
   */
  async resetSession(
    req: ResolveSessionRequest & { osBackend?: OsSandboxBackendChoice } = {}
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

    const rebuilt = new SandboxSession({
      sessionId: sid,
      workspacePaths: workspaces.length > 0 ? workspaces : [current.primaryWorkspaceHostDir],
      config: nextConfig,
      onMountApproval: this.opts.onMountApproval,
      onNetworkApproval: this.opts.onNetworkApproval,
    });
    rebuilt.setWorkspaceSyncMode(syncMode);
    rebuilt.network.setMode(netMode);
    if (grantedDomains.length > 0) {
      rebuilt.network.grantDomains(grantedDomains);
    }

    this.sessions.set(sid, rebuilt);
    if (this.opts.onSessionCreated) {
      await this.opts.onSessionCreated(rebuilt);
    }
    return rebuilt;
  }

  listSessions(): SandboxSession[] {
    return Array.from(this.sessions.values()).filter((s) => !s.isDisposed);
  }

  async disposeAll(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    const all = Array.from(this.sessions.values()).reverse();
    this.sessions.clear();
    for (const s of all) {
      await s.dispose();
    }
  }

  private resolveWorkspacePaths(
    explicitWorkspace?: string,
    bindingWorkspaces?: readonly string[],
    bindingCwd?: string
  ): string[] {
    const candidates: string[] = [];
    if (explicitWorkspace?.trim()) {
      candidates.push(path.resolve(explicitWorkspace.trim()));
    }
    if (bindingWorkspaces) {
      for (const p of bindingWorkspaces) {
        if (p.trim()) candidates.push(path.resolve(p.trim()));
      }
    }
    if (candidates.length === 0 && bindingCwd?.trim()) {
      candidates.push(path.resolve(bindingCwd.trim()));
    }
    if (candidates.length === 0) {
      candidates.push(process.cwd());
    }

    const existing = candidates.filter((dir) => {
      try {
        return fs.existsSync(dir) && fs.statSync(dir).isDirectory();
      } catch {
        return false;
      }
    });

    if (existing.length === 0) {
      throw new Error(
        `No valid workspace directory found (tried: ${candidates.join(', ')}). Pass an explicit 'workspace' path.`
      );
    }
    return existing;
  }
}
