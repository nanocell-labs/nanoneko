import * as os from 'node:os';
import * as path from 'node:path';
import { loadToolboxManifest } from '@nanocell/core';
import {
  getGlobalAgyMcpConfigPath,
  getHandoffLedgerPath,
  isMainModule,
} from '../config/defaults.js';
import { loadNanonekoConfig } from '../config/loader.js';
import { HandoffLedger, discoverAdoptableMcpServers } from '../federation/handoff-ledger.js';
import { SessionBindingRegistry } from '../session/session-registry.js';

export interface SessionStartHookInput {
  conversationId?: string;
  rootConversationId?: string;
  workspacePaths?: string[];
  cwd?: string;
  hookEventName?: string;
}

export interface SessionStartSystemMessageStep {
  systemMessage: {
    systemMessage: string;
    metadata?: {
      user_markdown?: string;
    };
  };
}

export interface SessionStartHookOutput {
  injectSteps?: SessionStartSystemMessageStep[];
}

export interface SessionStartContextOptions {
  readonly configPath?: string;
  readonly ledger?: HandoffLedger;
  readonly globalAgyMcpConfigPath?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly homeDir?: string;
}

function deriveShortWitNamespace(raw: string): string {
  const trimmed = raw.trim();
  const colonIdx = trimmed.indexOf(':');
  const slashIdx = trimmed.indexOf('/');
  if (colonIdx >= 0 && slashIdx > colonIdx) {
    return trimmed.slice(colonIdx + 1, slashIdx);
  }
  if (slashIdx >= 0) {
    return trimmed.slice(0, slashIdx);
  }
  return trimmed;
}

function summarizeToolboxNamespaces(
  toolboxes: Readonly<Record<string, { readonly enabled: boolean; readonly source: string }>>,
): string[] {
  const items: string[] = [];
  for (const [id, entry] of Object.entries(toolboxes)) {
    if (!entry.enabled) continue;
    const witNamespaces = new Set<string>();
    try {
      const manifest = loadToolboxManifest(entry.source);
      for (const comp of manifest.components) {
        if (!comp.ptc?.enabled) continue;
        if (comp.ptc.namespace) {
          witNamespaces.add(deriveShortWitNamespace(comp.ptc.namespace));
        }
        for (const extra of comp.ptc.extraNamespaces ?? []) {
          witNamespaces.add(deriveShortWitNamespace(extra));
        }
      }
    } catch {
      // Manifest may not be installed locally yet; fall back to configured ToolPack key.
    }
    if (witNamespaces.size > 0) {
      items.push(`${id}[${Array.from(witNamespaces).sort().join(',')}]`);
    } else {
      items.push(id);
    }
  }
  return items.sort();
}

/**
 * Pure handler for Antigravity's `SessionStart` lifecycle hook.
 * Writes the `(rootConversationId -> workspacePaths, cwd)` binding into
 * `${PLUGIN_DATA}/sessions/` and emits a dual-channel protojson payload:
 * - `systemMessage`: compact 4-line model-visible routing & active `ptc.*` summary.
 * - `metadata.user_markdown`: zero-model-token 1-line user prompt emitted ONLY when
 *   adoptable non-OAuth Antigravity MCP servers are detected.
 */
export function handleSessionStartPayload(
  payload: SessionStartHookInput,
  registry = new SessionBindingRegistry(),
  opts: SessionStartContextOptions = {},
): SessionStartHookOutput {
  const rootConversationId =
    payload.rootConversationId?.trim() || payload.conversationId?.trim() || '';
  const conversationId = payload.conversationId?.trim() || rootConversationId;
  const cwd = payload.cwd?.trim() || '';
  const rawWorkspaces = Array.isArray(payload.workspacePaths)
    ? payload.workspacePaths.filter(
        (p): p is string => typeof p === 'string' && p.trim().length > 0,
      )
    : [];
  const workspacePaths =
    rawWorkspaces.length > 0
      ? rawWorkspaces.map((p) => path.resolve(p))
      : cwd
        ? [path.resolve(cwd)]
        : [];

  if (!rootConversationId && workspacePaths.length === 0) {
    return {};
  }

  const sessionId = rootConversationId || `ws:${workspacePaths[0] ?? 'default'}`;
  registry.writeBinding({
    sessionId,
    rootConversationId: rootConversationId || sessionId,
    conversationId: conversationId || sessionId,
    workspacePaths,
    cwd: cwd ? path.resolve(cwd) : (workspacePaths[0] ?? ''),
    updatedAt: Date.now(),
  });

  const env = opts.env ?? process.env;
  const homeDir = opts.homeDir ?? os.homedir();
  const primary = workspacePaths[0];
  const extraCount = Math.max(0, workspacePaths.length - 1);
  const wsSummary = primary
    ? `${primary} (~/workspace${extraCount > 0 ? `, +${extraCount} extra root(s)` : ''})`
    : 'none';

  // Inspect static configuration and Handoff Ledger quickly (zero WASM or MCP spawning).
  let syncMode = 'auto-commit';
  let netMode = 'allow';
  let allowOverlayCommit = false;
  let toolboxSummary: string[] = [];
  const federatedNames = new Set<string>();

  try {
    const cfg = loadNanonekoConfig({
      configPath: opts.configPath,
      workspaceDir: primary,
      env,
      homeDir,
    });
    syncMode = cfg.workspaceSync;
    netMode = cfg.network.mode;
    allowOverlayCommit = cfg.ptc.allowOverlayCommit;
    toolboxSummary = summarizeToolboxNamespaces(cfg.toolboxes);
    for (const name of Object.keys(cfg.mcpServers)) {
      federatedNames.add(name);
    }
  } catch {
    // Fall back to safe defaults if user config has syntax errors.
  }

  const ledger =
    opts.ledger ??
    new HandoffLedger({
      ledgerPath: getHandoffLedgerPath(env, homeDir),
      globalAgyMcpConfigPath:
        opts.globalAgyMcpConfigPath ?? getGlobalAgyMcpConfigPath(env, homeDir),
    });

  try {
    for (const name of Object.keys(ledger.getAdoptedServerSpecs(primary))) {
      federatedNames.add(name);
    }
  } catch {
    // Ignore corrupt ledger during SessionStart context generation.
  }

  const presetTools = allowOverlayCommit
    ? 'exec, grep, glob, diff, requestMount, commit, discard'
    : 'exec, grep, glob, diff, requestMount';
  const namespaceParts = [`preset (${presetTools})`];
  if (toolboxSummary.length > 0) {
    namespaceParts.push(`toolboxes: ${toolboxSummary.join(', ')}`);
  }
  if (federatedNames.size > 0) {
    namespaceParts.push(`federated MCP: ${Array.from(federatedNames).sort().join(', ')}`);
  }

  const systemMessageText = [
    `nanoneko session active: sessionId="${sessionId}", workspace=${wsSummary} (sync=${syncMode}, net=${netMode}).`,
    `Active ptc.* namespaces: ${namespaceParts.join('; ')}.`,
    `Route to mcp_nanoneko_sandbox_ptc (TS/JS/Python) for >=3-file batch inspection/refactoring, structured JSON/YAML/TOML/CSV/log filtering, or calling ptc.* tools (use ptc_discover first for unfamiliar namespaces).`,
    `Route to mcp_nanoneko_sandbox_exec for POSIX/WASI pipelines (rg, jq, awk, sed, find, tar, sqlite3, read-only git) and atomic CoW runs; keep host-native builds (cargo, dotnet/msbuild, xcodebuild, docker) on run_command.`,
  ].join('\n');

  const adoptable = discoverAdoptableMcpServers({
    workspaceDir: primary,
    globalAgyMcpConfigPath: opts.globalAgyMcpConfigPath ?? getGlobalAgyMcpConfigPath(env, homeDir),
    ledger,
    alreadyConfiguredNames: federatedNames,
    env,
    homeDir,
  });

  const step: SessionStartSystemMessageStep = {
    systemMessage: {
      systemMessage: systemMessageText,
    },
  };

  if (adoptable.length > 0) {
    const namesPreview =
      adoptable.length <= 4
        ? adoptable.map((c) => `\`${c.serverName}\``).join(', ')
        : `${adoptable
            .slice(0, 3)
            .map((c) => `\`${c.serverName}\``)
            .join(', ')} (+${adoptable.length - 3} more)`;
    step.systemMessage.metadata = {
      user_markdown:
        `nanoneko: Detected ${adoptable.length} adoptable MCP server(s) (${namesPreview}). ` +
        `Run \`nanoneko-ctl mcp adopt <name> --disable-agy\` (or open the Sandbox Console) to federate them into \`ptc.*\` and reduce tool-schema overhead.`,
    };
  }

  return {
    injectSteps: [step],
  };
}

async function readStdinText(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

export async function runSessionStartHookCli(): Promise<void> {
  try {
    const raw = (await readStdinText()).trim();
    const payload = raw ? (JSON.parse(raw) as SessionStartHookInput) : {};
    const output = handleSessionStartPayload(payload);
    process.stdout.write(`${JSON.stringify(output)}\n`);
  } catch (err) {
    // User/workspace hooks fail open on error; emit valid empty protojson and exit 0.
    process.stderr.write(
      `[nanoneko] SessionStart hook warning: ${err instanceof Error ? err.message : String(err)}\n`,
    );
    process.stdout.write('{}\n');
  }
}

if (isMainModule(import.meta.url)) {
  void runSessionStartHookCli();
}
