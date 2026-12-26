import { startStdioMcpServer } from './mcp-server.js';

// All non-protocol diagnostics must go to stderr to keep the stdio JSON-RPC stream clean.
startStdioMcpServer().catch((err) => {
  process.stderr.write(
    `[nanoneko] fatal MCP server startup error: ${
      err instanceof Error ? (err.stack ?? err.message) : String(err)
    }\n`,
  );
  process.exit(1);
});
