import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  joinPath,
  normalizePath,
  type AuditSink,
  type HostMountMode,
  type Nanocell,
  type PolicyVfsOptions,
} from '@nanocell/core';
import {
  MountLayout,
  buildMirroredPolicy,
  isSubpathOrEqual,
  resolveExistingHostDir,
  toPosixHostPath,
  type ManagedMountEntry,
  type MountAccessLevel,
} from '@nanocell/harness-runtime';
import {
  STATIC_WORKSPACE_SECRET_FILES,
  isWorkspaceSecretFilename,
} from '../config/defaults.js';

const SKIP_SCAN_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'target',
  '.cache',
  '.next',
  '.venv',
  'venv',
  '__pycache__',
]);

const MAX_SECRET_SCAN_ENTRIES = 4000;
const MAX_SECRET_SCAN_DEPTH = 4;

export interface MountDirectoryResult {
  readonly canonicalHostDir: string;
  readonly guestPath: string;
  readonly canonicalMountGuestPath: string;
  readonly mode: HostMountMode;
  readonly reused: boolean;
  readonly upgraded: boolean;
  readonly shadowAliasesAttached: readonly string[];
}

interface ShadowAliasBinding {
  readonly aliasGuestPath: string;
  readonly targetGuestPath: string;
  readonly ancestorGuestPath: string;
}

/**
 * Scan a workspace directory (bounded depth and count) to locate concrete secret files
 * (`.env*` excluding templates, `*.pem`, `*.key`) so `PolicyVfs` prefix rules can deny them.
 */
export function discoverWorkspaceSecretSubpaths(hostDir: string): string[] {
  const found = new Set<string>(STATIC_WORKSPACE_SECRET_FILES);
  let visited = 0;

  const walk = (absDir: string, relPrefix: string, depth: number) => {
    if (depth > MAX_SECRET_SCAN_DEPTH || visited >= MAX_SECRET_SCAN_ENTRIES) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(absDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (visited >= MAX_SECRET_SCAN_ENTRIES) return;
      visited++;
      const name = entry.name;
      const rel = relPrefix ? `${relPrefix}/${name}` : name;
      if (entry.isDirectory()) {
        if (!SKIP_SCAN_DIRS.has(name)) {
          walk(path.join(absDir, name), rel, depth + 1);
        }
        continue;
      }
      if (isWorkspaceSecretFilename(name)) {
        found.add(rel);
      }
    }
  };

  walk(hostDir, '', 0);
  return Array.from(found).sort();
}

function canonicalizePathBestEffort(rawPath: string): string {
  const resolved = path.resolve(rawPath);
  try {
    return fs.realpathSync(resolved);
  } catch {
    return resolved;
  }
}

/**
 * Enforces the **Single-Overlay Invariant** over a Nanocell `MountLayout`:
 *
 * 1. **Descendant / duplicate requests** reuse the covering mount (upgrading `ro -> cow`
 *    in place when needed) rather than stacking a second Copy-on-Write overlay.
 * 2. **Ancestor requests** wrapping an already-mounted Workspace or Host Mount attach
 *    an **Alias Mount** (`cell.mountAlias`) at every overlapping child prefix so both
 *    paths route to the single authoritative overlay.
 * 3. **Hard-Deny projection** injects explicit `deny` rules for any hard-denied host
 *    path that lies inside a mounted ancestor (for example, `~/.ssh` if `~` is mounted).
 */
export class SingleOverlayMountManager {
  private readonly cell: Nanocell;
  readonly layout: MountLayout;
  private readonly hardDenyPosixPaths: readonly string[];
  private readonly allowWorkspaceSecrets: boolean;
  private readonly extraDenySubpaths: readonly string[];
  private readonly mirrorSymlinks: boolean;
  private readonly workspaceGuestPaths = new Set<string>();
  private readonly shadowAliases: ShadowAliasBinding[] = [];
  private readonly disposers = new Map<string, () => void>();

  constructor(opts: {
    cell: Nanocell;
    layout: MountLayout;
    hardDenyHostPaths: readonly string[];
    allowWorkspaceSecrets: boolean;
    extraDenySubpaths: readonly string[];
    mirrorSymlinks?: boolean;
  }) {
    this.cell = opts.cell;
    this.layout = opts.layout;
    this.hardDenyPosixPaths = opts.hardDenyHostPaths.map((p) =>
      toPosixHostPath(canonicalizePathBestEffort(p))
    );
    this.allowWorkspaceSecrets = opts.allowWorkspaceSecrets;
    this.extraDenySubpaths = opts.extraDenySubpaths;
    this.mirrorSymlinks = opts.mirrorSymlinks !== false;
  }

  /**
   * Mount the initial primary Workspace (and any multi-root secondary Workspaces) while
   * deduplicating nested paths so every host subtree has at most one Overlay.
   */
  mountWorkspaces(workspaceDirs: readonly string[]): MountDirectoryResult[] {
    if (workspaceDirs.length === 0) {
      throw new Error('At least one workspace directory is required');
    }

    const resolved = workspaceDirs.map((dir) => resolveExistingHostDir(dir));
    const results: MountDirectoryResult[] = [];

    // Always mount the primary workspace at `~/workspace` first.
    const primary = resolved[0]!;
    const primaryDenySubpaths = this.computeDenySubpaths(primary.canonical, true);
    const primaryMounted = this.layout.mountHostLayer({
      kind: 'workspace',
      hostDir: primary.canonical,
      canonicalGuestPath: joinPath(this.layout.agentHome, 'workspace'),
      mode: 'cow',
      denySubpaths: primaryDenySubpaths,
      mirrorSymlinks: this.mirrorSymlinks,
    });
    this.disposers.set(primaryMounted.entry.canonicalGuestPath, primaryMounted.dispose);
    this.workspaceGuestPaths.add(primaryMounted.entry.canonicalGuestPath);

    results.push({
      canonicalHostDir: primary.canonical,
      guestPath: primaryMounted.entry.canonicalGuestPath,
      canonicalMountGuestPath: primaryMounted.entry.canonicalGuestPath,
      mode: 'cow',
      reused: false,
      upgraded: false,
      shadowAliasesAttached: [],
    });

    // Deduplicate/alias any additional multi-root workspace paths deterministically.
    for (const secondary of resolved.slice(1)) {
      results.push(
        this.mountHostDirectory(secondary.canonical, 'cow', {
          isWorkspace: true,
        })
      );
    }

    return results;
  }

  /**
   * Attach a host directory (`ro` or `cow`) while strictly preserving the Single-Overlay Invariant.
   */
  mountHostDirectory(
    hostDir: string,
    mode: HostMountMode,
    opts: {
      isWorkspace?: boolean;
      guestPath?: string;
      extraDenySubpaths?: readonly string[];
    } = {}
  ): MountDirectoryResult {
    const { canonical } = resolveExistingHostDir(hostDir);
    const reqPosix = toPosixHostPath(canonical);

    const existingHostMounts = this.listHostMounts();

    // Case A: Exact match or descendant of an already-mounted host directory -> reuse!
    const covering = existingHostMounts
      .filter((entry) => entry.hostDir && isSubpathOrEqual(reqPosix, toPosixHostPath(entry.hostDir)))
      .sort((a, b) => toPosixHostPath(b.hostDir!).length - toPosixHostPath(a.hostDir!).length)[0];

    if (covering && covering.hostDir) {
      let upgraded = false;
      if (mode === 'cow' && covering.mountMode === 'ro') {
        this.upgradeMountToCowInPlace(covering);
        upgraded = true;
      }
      const coverPosix = toPosixHostPath(covering.hostDir);
      const rel = reqPosix === coverPosix ? '' : reqPosix.slice(coverPosix.length + 1);
      const guestPath = rel
        ? joinPath(covering.canonicalGuestPath, rel)
        : covering.canonicalGuestPath;
      return {
        canonicalHostDir: canonical,
        guestPath,
        canonicalMountGuestPath: covering.canonicalGuestPath,
        mode: covering.mountMode === 'cow' ? 'cow' : 'ro',
        reused: true,
        upgraded,
        shadowAliasesAttached: [],
      };
    }

    // Case B & C: Mount the new directory and shadow any strict descendant mounts via `mountAlias`.
    const denySubpaths = [
      ...this.computeDenySubpaths(canonical, opts.isWorkspace === true),
      ...(opts.extraDenySubpaths ?? []),
    ];

    const mounted = this.layout.mountHostLayer({
      kind: 'extra-host',
      hostDir: canonical,
      canonicalGuestPath: opts.guestPath,
      mode,
      denySubpaths,
      mirrorSymlinks: this.mirrorSymlinks,
    });
    const ancestorEntry = mounted.entry;
    this.disposers.set(ancestorEntry.canonicalGuestPath, mounted.dispose);
    if (opts.isWorkspace) {
      this.workspaceGuestPaths.add(ancestorEntry.canonicalGuestPath);
    }

    // Find all existing host mounts strictly nested inside `canonical` (shallowest first)
    const nestedChildren = existingHostMounts
      .filter((entry) => {
        if (!entry.hostDir) return false;
        const childPosix = toPosixHostPath(entry.hostDir);
        return childPosix !== reqPosix && isSubpathOrEqual(childPosix, reqPosix);
      })
      .sort((a, b) => toPosixHostPath(a.hostDir!).length - toPosixHostPath(b.hostDir!).length);

    const attachedAliases: string[] = [];
    for (const child of nestedChildren) {
      const childPosix = toPosixHostPath(child.hostDir!);
      const rel = childPosix.slice(reqPosix.length + 1);
      const overlapGuestPath = normalizePath(joinPath(ancestorEntry.canonicalGuestPath, rel));
      if (this.hasShadowAlias(overlapGuestPath)) continue;
      // Longest-prefix MountVfs lookup routes `overlapGuestPath` to the single authoritative child mount.
      this.cell.mountAlias(overlapGuestPath, child.canonicalGuestPath);
      this.shadowAliases.push({
        aliasGuestPath: overlapGuestPath,
        targetGuestPath: child.canonicalGuestPath,
        ancestorGuestPath: ancestorEntry.canonicalGuestPath,
      });
      attachedAliases.push(overlapGuestPath);
    }

    return {
      canonicalHostDir: canonical,
      guestPath: ancestorEntry.canonicalGuestPath,
      canonicalMountGuestPath: ancestorEntry.canonicalGuestPath,
      mode,
      reused: false,
      upgraded: false,
      shadowAliasesAttached: attachedAliases,
    };
  }

  /**
   * Unmount an extra host mount (never unmounts primary/secondary Workspaces or `/tmp`).
   * Cleans up any ancestor shadow `mountAlias` bindings before unmounting the ancestor itself.
   */
  unmountHostDirectory(hostDirOrGuestPath: string): boolean {
    const entry =
      this.layout.getByGuestPath(hostDirOrGuestPath) ?? this.layout.findByHostDir(hostDirOrGuestPath);
    if (!entry) return false;
    if (entry.kind !== 'extra-host' || this.workspaceGuestPaths.has(entry.canonicalGuestPath)) {
      return false;
    }

    // Remove shadow aliases anchored inside this ancestor first
    for (let i = this.shadowAliases.length - 1; i >= 0; i--) {
      const binding = this.shadowAliases[i]!;
      if (binding.ancestorGuestPath === entry.canonicalGuestPath) {
        try {
          this.cell.unmount(binding.aliasGuestPath);
        } catch {
          // ignore if already unmounted
        }
        this.shadowAliases.splice(i, 1);
      }
    }

    const dispose = this.disposers.get(entry.canonicalGuestPath);
    this.disposers.delete(entry.canonicalGuestPath);
    if (dispose) {
      dispose();
    } else {
      this.layout.unmountByGuestPath(entry.canonicalGuestPath);
    }
    return true;
  }

  listShadowAliases(): readonly ShadowAliasBinding[] {
    return this.shadowAliases;
  }

  listHostMounts(): ManagedMountEntry[] {
    return this.layout.list().filter((entry) => entry.hostDir !== undefined);
  }

  isWorkspaceMount(canonicalGuestPath: string): boolean {
    return this.workspaceGuestPaths.has(normalizePath(canonicalGuestPath));
  }

  /**
   * Build mirrored `PolicyVfsOptions` covering every canonical mount, symlink alias,
   * shadow `mountAlias`, workspace secret denial, and projected hard-denied host subtree.
   */
  buildPolicy(onAudit?: AuditSink): PolicyVfsOptions {
    const mountAccess = new Map<string, MountAccessLevel>();
    for (const entry of this.layout.list()) {
      if (entry.mountMode === 'memory' || entry.mountMode === 'cow') {
        mountAccess.set(entry.canonicalGuestPath, 'rw');
      } else {
        mountAccess.set(entry.canonicalGuestPath, 'ro');
      }
    }

    const extraRules: Array<{ prefix: string; access: MountAccessLevel }> = [];

    // Mirror access & deny subpaths onto ancestor shadow `mountAlias` prefixes
    for (const shadow of this.shadowAliases) {
      const target = this.layout.getByGuestPath(shadow.targetGuestPath);
      if (!target) continue;
      const access = mountAccess.get(target.canonicalGuestPath) ?? 'ro';
      extraRules.push({ prefix: shadow.aliasGuestPath, access });
      for (const relDeny of target.denySubpaths) {
        const cleanRel = relDeny.replace(/^\/+/, '');
        if (cleanRel) {
          extraRules.push({ prefix: joinPath(shadow.aliasGuestPath, cleanRel), access: 'deny' });
        }
      }
    }

    // Project every hard-denied host path into explicit `deny` rules wherever an ancestor is mounted
    for (const entry of this.listHostMounts()) {
      if (!entry.hostDir) continue;
      const mountPosix = toPosixHostPath(entry.hostDir);
      const roots = [entry.canonicalGuestPath, ...entry.aliases, ...entry.mountAliases];
      for (const denyPosix of this.hardDenyPosixPaths) {
        if (!isSubpathOrEqual(denyPosix, mountPosix)) continue;
        const rel = denyPosix === mountPosix ? '' : denyPosix.slice(mountPosix.length + 1);
        for (const root of roots) {
          extraRules.push({
            prefix: rel ? joinPath(root, rel) : root,
            access: 'deny',
          });
        }
      }
    }

    return buildMirroredPolicy(this.layout, {
      defaultAccess: 'ro',
      mountAccess,
      extraRules,
      onAudit,
    });
  }

  disposeAll(): void {
    for (let i = this.shadowAliases.length - 1; i >= 0; i--) {
      try {
        this.cell.unmount(this.shadowAliases[i]!.aliasGuestPath);
      } catch {
        // best-effort teardown
      }
    }
    this.shadowAliases.length = 0;
    const disposeFns = Array.from(this.disposers.values()).reverse();
    this.disposers.clear();
    for (const fn of disposeFns) {
      try {
        fn();
      } catch {
        // best-effort teardown
      }
    }
  }

  private computeDenySubpaths(hostDir: string, isWorkspace: boolean): string[] {
    const out = new Set<string>(this.extraDenySubpaths);
    if (isWorkspace && !this.allowWorkspaceSecrets) {
      for (const rel of discoverWorkspaceSecretSubpaths(hostDir)) {
        out.add(rel);
      }
    }
    return Array.from(out);
  }

  private hasShadowAlias(aliasGuestPath: string): boolean {
    const norm = normalizePath(aliasGuestPath);
    return this.shadowAliases.some((b) => b.aliasGuestPath === norm);
  }

  private upgradeMountToCowInPlace(entry: ManagedMountEntry): void {
    if (!entry.hostDir) return;
    const guestPath = entry.canonicalGuestPath;

    // Detach any shadow aliases anchored inside or targeting this mount before re-mounting
    const impactedShadows = this.shadowAliases.filter(
      (b) => b.ancestorGuestPath === guestPath || b.targetGuestPath === guestPath
    );
    for (const shadow of impactedShadows) {
      try {
        this.cell.unmount(shadow.aliasGuestPath);
      } catch {
        // ignore
      }
    }
    for (const ma of entry.mountAliases) {
      try {
        this.cell.unmount(ma);
      } catch {
        // ignore
      }
    }

    this.cell.unmount(guestPath);
    this.cell.mount({
      hostDir: entry.hostDir,
      guestPath,
      mode: 'cow',
    });

    for (const ma of entry.mountAliases) {
      try {
        this.cell.mountAlias(ma, guestPath);
      } catch {
        // ignore
      }
    }
    for (const shadow of impactedShadows) {
      this.cell.mountAlias(shadow.aliasGuestPath, shadow.targetGuestPath);
    }

    (entry as { mountMode: HostMountMode | 'memory' }).mountMode = 'cow';
  }
}
