import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import type { HostAccessDecision, HostAccessRequest } from '@nanocell/harness-runtime';
import type {
  MountApprovalPrompt,
  NetworkDomainApprovalPrompt,
} from '../session/sandbox-session.js';

function clientSupportsFormElicitation(server: Server): boolean {
  const caps = server.getClientCapabilities();
  if (!caps?.elicitation) return false;
  // MCP 2025-06+ accepts `{}` or `{ form: {} }` for form elicitation support
  const elic = caps.elicitation as Record<string, unknown>;
  if (Object.keys(elic).length === 0) return true;
  return elic.form !== undefined;
}

/**
 * Create an interactive MCP Elicitation handler for dynamic Host Mount requests.
 * Fails closed (`'deny'`) when the client does not support elicitation or cancels.
 */
export function createMcpMountApprovalPrompt(server: Server): MountApprovalPrompt {
  return async (request: HostAccessRequest): Promise<HostAccessDecision> => {
    if (!clientSupportsFormElicitation(server)) {
      return 'deny';
    }

    const defaultChoice: HostAccessDecision =
      request.access === 'write' ? 'allow-write' : 'allow-read';

    try {
      const result = await server.elicitInput({
        mode: 'form',
        message:
          `Nanoneko sandbox requests ${request.access.toUpperCase()} access to host directory:\n` +
          `  ${request.grantDir}\n` +
          `Reason: ${request.reason}\n\n` +
          `Choose permission level for this session (or cancel to deny):`,
        requestedSchema: {
          type: 'object',
          properties: {
            decision: {
              type: 'string',
              title: 'Host Mount Decision',
              description: 'Grant read-only, Copy-on-Write (read/write), or deny access.',
              enum: ['allow-read', 'allow-write', 'deny'],
              default: defaultChoice,
            },
          },
          required: ['decision'],
        },
      });

      if (result.action !== 'accept' || !result.content) {
        return 'deny';
      }
      const chosen = result.content.decision;
      if (chosen === 'allow-read' || chosen === 'allow-write' || chosen === 'deny') {
        return chosen;
      }
      return 'deny';
    } catch {
      return 'deny';
    }
  };
}

/**
 * Create an interactive MCP Elicitation handler for `ask`-mode outbound network domains.
 * Fails closed when the client does not support elicitation or declines.
 */
export function createMcpNetworkApprovalPrompt(server: Server): NetworkDomainApprovalPrompt {
  return async ({ domains, reason }) => {
    if (!clientSupportsFormElicitation(server) || domains.length === 0) {
      return { approved: false, approvedDomains: [] };
    }

    try {
      const result = await server.elicitInput({
        mode: 'form',
        message:
          `Nanoneko sandbox requests outbound network access for this session to:\n` +
          domains.map((d) => `  - ${d}`).join('\n') +
          `\nReason: ${reason}`,
        requestedSchema: {
          type: 'object',
          properties: {
            approve: {
              type: 'boolean',
              title: 'Allow listed domain(s) for this session',
              default: true,
            },
          },
          required: ['approve'],
        },
      });

      if (result.action === 'accept' && result.content?.approve === true) {
        return { approved: true, approvedDomains: [...domains] };
      }
      return { approved: false, approvedDomains: [] };
    } catch {
      return { approved: false, approvedDomains: [] };
    }
  };
}
