# @forge/mcp-forge-bridge

Stdio MCP server that proxies **grant-scoped** Forge daemon extension tools (`daemon.tools.*`) to any MCP client (Cursor manual config, `McpClient`, MCP Inspector, etc.).

## Environment

| Variable | Required | Description |
|----------|----------|-------------|
| `FORGE_SOCKET` | **Yes** | Unix socket path for the Forge daemon (see below). |
| `FORGE_TOOL_GRANT` | For non-empty tools | Opaque grant token from `daemon.tools.createGrant`. If missing, empty, or whitespace-only, `tools/list` returns `[]` and `tools/call` fails with `FORGE_TOOL_GRANT is required`. |

Default socket (when using the normal data dir `~/.forge-agent`):

```bash
node -e "const { loadConfig } = require('@forge/config'); console.log(loadConfig().daemon.socketPath)"
```

Or read `daemon.socketPath` from `~/.forge-agent/config.json`.

## Build

From the monorepo root:

```bash
pnpm --filter @forge/mcp-forge-bridge build
```

Binary entrypoint: `forge-mcp-bridge` → `dist/cli.js`.

## P1 manual smoke (no Cursor injection)

### 1. Start the daemon

```bash
pnpm start:daemon
```

Use a **fresh** daemon build after pulling P1 changes so `daemon.tools.*` RPCs are registered. If `createGrant` returns `METHOD_NOT_FOUND`, rebuild `@forge/daemon` and restart the daemon.

### 2. Create a tool grant

From the monorepo root (after `pnpm install`), use a package that already depends on `@forge/daemon-client`, `@forge/config`, and `@forge/protocol` (the daemon app is the simplest):

```bash
pnpm --filter @forge/daemon exec node --input-type=module -e "
import { connectDaemon } from '@forge/daemon-client';
import { loadConfig } from '@forge/config';
import { DAEMON_TOOLS_METHODS } from '@forge/protocol';

const socket = loadConfig().daemon.socketPath;
const client = await connectDaemon(socket);
const grant = await client.request(DAEMON_TOOLS_METHODS.CREATE_GRANT, {
  allowedTools: [
    'connector_list_publish_accounts',
    'connector_publish',
  ],
  // expiresInMs: 60 * 60 * 1000, // optional, max 24h
});
console.log('FORGE_TOOL_GRANT=', grant.token);
client.close();
"
```

After rebuilding `@forge/daemon`, **stop and restart** `pnpm start:daemon` so `daemon.tools.*` RPCs are registered before creating a grant.

Save `grant.token` for the next step (short-lived; create a new grant when it expires).

### 3. Run the bridge

```bash
export FORGE_SOCKET="$(
  pnpm --filter @forge/config exec node -e "const { loadConfig } = require('@forge/config'); console.log(loadConfig().daemon.socketPath)"
)"
export FORGE_TOOL_GRANT="<paste-grant-token>"

pnpm --filter @forge/mcp-forge-bridge exec node dist/cli.js
# or from repo root: node apps/mcp-forge-bridge/dist/cli.js
```

### 4. Probe tools

**Option A — `@forge/tool-mcp` `McpClient`** (stdio, same framing as Forge):

```ts
import { McpClient } from "@forge/tool-mcp";

const client = new McpClient({
  name: "forge-daemon-tools",
  command: "node",
  args: ["/absolute/path/to/forge-agent/apps/mcp-forge-bridge/dist/cli.js"],
  env: {
    FORGE_SOCKET: process.env.FORGE_SOCKET!,
    FORGE_TOOL_GRANT: process.env.FORGE_TOOL_GRANT!,
  },
});

await client.start();
const tools = await client.listTools();
console.log(tools.map((t) => t.name));
// connector_list_publish_accounts, connector_publish

const text = await client.callTool("connector_list_publish_accounts", {});
console.log(text);
client.stop();
```

**Option B — newline JSON-RPC on stdin** (quick check):

```bash
printf '%s\n' \
  '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"smoke","version":"0"}}}' \
  '{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}' \
  | FORGE_SOCKET="$FORGE_SOCKET" FORGE_TOOL_GRANT="$FORGE_TOOL_GRANT" pnpm --filter @forge/mcp-forge-bridge exec node dist/cli.js
```

Expected: `tools/list` includes `connector_list_publish_accounts` and `connector_publish`. `connector_list_publish_accounts` returns JSON listing connected publish accounts when the daemon publish context is available; `connector_publish` requires a connected account and valid payload (same as in-process Forge).

### Cursor `mcp.json` (manual, P1)

```json
{
  "mcpServers": {
    "forge-daemon-tools": {
      "command": "node",
      "args": ["/absolute/path/to/forge-agent/apps/mcp-forge-bridge/dist/cli.js"],
      "env": {
        "FORGE_SOCKET": "/Users/you/.forge-agent/daemon.sock",
        "FORGE_TOOL_GRANT": "<grant-token>"
      }
    }
  }
}
```

Grants are not injected automatically in P1; you must create and refresh `FORGE_TOOL_GRANT` yourself.

## Automatic injection (P2+)

Company work-item runs that use an **external** runtime (e.g. Cursor) and pass
`requestedDaemonTools` (from the employee capability / talent `tools` list) get a
run-scoped grant and inject this bridge into ACP `session/new` automatically.
Manual `mcp.json` / env wiring above remains useful for ad-hoc local probes.

Discussion **drafts** (`mcpServers: []`) still skip MCP; only full work-item /
workbench runs go through `run-service` injection.

## Tests

```bash
pnpm --filter @forge/mcp-forge-bridge test
```