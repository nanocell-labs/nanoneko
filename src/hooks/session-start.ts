import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { SessionBindingRegistry } from '../session/session-registry.js';

export interface SessionStartHookInput {
  conversationId?: string;
  rootConversationId?: string;
  workspacePaths?: string[];
  cwd?: string;
  hookEventName?: string;
}

export interface SessionStartHookOutput {
  injectSteps?: Array<{
    systemMessage: {
      systemMessage: string;
    };
  }>;
}

/**
 * Pure handler for Antigravity's `SessionStart` lifecycle hook.
 * Writes the `(rootConversationId -> workspacePaths, cwd)` binding into
 * `${PLUGIN_DATA}/sessions/` and emits a concise protojson systemMessage.
 */
export function handleSessionStartPayload(
  payload: SessionStartHookInput,
  registry = new SessionBindingRegistry()
): SessionStartHookOutput {
  const rootConversationId =
    payload.rootConversationId?.trim() || payload.conversationId?.trim() || '';
  const conversationId = payload.conversationId?.trim() || rootConversationId;
  const cwd = payload.cwd?.trim() || '';
  const rawWorkspaces = Array.isArray(payload.workspacePaths)
    ? payload.workspacePaths.filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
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
    cwd: cwd ? path.resolve(cwd) : workspacePaths[0] ?? '',
    updatedAt: Date.now(),
  });

  const primary = workspacePaths[0];
  const extraCount = Math.max(0, workspacePaths.length - 1);
  const wsSummary = primary
    ? `${primary} (~/workspace${extraCount > 0 ? `, +${extraCount} extra root(s)` : ''})`
    : 'none';

  return {
    injectSteps: [
      {
        systemMessage: {
          systemMessage:
            `nanoneko session active: sessionId="${sessionId}", workspace=${wsSummary}. ` +
            `Use mcp_nanoneko_sandbox_ptc / mcp_nanoneko_sandbox_exec for sandboxed PTC & POSIX pipelines; ` +
            `keep native builds (cargo, dotnet/msbuild, xcodebuild, docker) on run_command.`,
        },
      },
    ],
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
      `[nanoneko] SessionStart hook warning: ${err instanceof Error ? err.message : String(err)}\n`
    );
    process.stdout.write('{}\n');
  }
}

const isMain =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  void runSessionStartHookCli();
}
