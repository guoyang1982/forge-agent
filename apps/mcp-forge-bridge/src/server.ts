import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";

const SERVER_NAME = "forge-daemon-tools";
const SERVER_VERSION = "0.2.0";

export type DaemonRequest = (
  method: string,
  params?: unknown,
) => Promise<unknown>;

export interface ForgeMcpBridgeOptions {
  request: DaemonRequest;
  grantToken: string;
}

export interface McpJsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number;
  method: string;
  params?: unknown;
}

export interface McpJsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

export interface ForgeMcpBridge {
  handle(message: McpJsonRpcRequest): Promise<McpJsonRpcResponse | null>;
}

function hasGrant(grantToken: string): boolean {
  return grantToken.length > 0;
}

export function createForgeMcpBridge(
  options: ForgeMcpBridgeOptions,
): ForgeMcpBridge {
  const { request, grantToken } = options;

  return {
    async handle(message: McpJsonRpcRequest): Promise<McpJsonRpcResponse | null> {
      if (message.method.startsWith("notifications/")) {
        return null;
      }
      if (message.id === undefined) {
        return null;
      }

      const id = message.id;

      try {
        switch (message.method) {
          case "initialize":
            return {
              jsonrpc: "2.0",
              id,
              result: {
                protocolVersion: "2024-11-05",
                capabilities: { tools: {} },
                serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
              },
            };
          case "tools/list": {
            if (!hasGrant(grantToken)) {
              return { jsonrpc: "2.0", id, result: { tools: [] } };
            }
            const listResult = (await request("daemon.tools.list", {
              token: grantToken,
            })) as {
              tools: Array<{
                name: string;
                description: string;
                parameters: Record<string, unknown>;
              }>;
            };
            return {
              jsonrpc: "2.0",
              id,
              result: {
                tools: listResult.tools.map((tool) => ({
                  name: tool.name,
                  description: tool.description,
                  inputSchema: tool.parameters,
                })),
              },
            };
          }
          case "tools/call": {
            if (!hasGrant(grantToken)) {
              return toolErrorResult(id, "FORGE_TOOL_GRANT is required");
            }
            const params = (message.params ?? {}) as {
              name?: string;
              arguments?: Record<string, unknown>;
            };
            const toolName = params.name;
            if (!toolName) {
              return toolErrorResult(id, "tool name is required");
            }
            try {
              const callResult = (await request("daemon.tools.call", {
                token: grantToken,
                name: toolName,
                arguments: params.arguments ?? {},
              })) as { content: string };
              return {
                jsonrpc: "2.0",
                id,
                result: {
                  content: [{ type: "text", text: callResult.content }],
                },
              };
            } catch (error) {
              const text =
                error instanceof Error ? error.message : String(error);
              return toolErrorResult(id, text);
            }
          }
          default:
            return {
              jsonrpc: "2.0",
              id,
              error: {
                code: -32601,
                message: `Method not found: ${message.method}`,
              },
            };
        }
      } catch (error) {
        return {
          jsonrpc: "2.0",
          id,
          error: {
            code: -32000,
            message: error instanceof Error ? error.message : String(error),
          },
        };
      }
    },
  };
}

function toolErrorResult(
  id: string | number,
  text: string,
): McpJsonRpcResponse {
  return {
    jsonrpc: "2.0",
    id,
    result: {
      content: [{ type: "text", text }],
      isError: true,
    },
  };
}

export interface RunStdioBridgeOptions extends ForgeMcpBridgeOptions {
  input?: Readable;
  output?: Writable;
}

export async function runStdioBridge(
  options: RunStdioBridgeOptions,
): Promise<void> {
  const bridge = createForgeMcpBridge(options);
  const input = options.input ?? process.stdin;
  const output = options.output ?? process.stdout;

  const rl = createInterface({ input, crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line.trim()) continue;
    const message = JSON.parse(line) as McpJsonRpcRequest;
    const response = await bridge.handle(message);
    if (response) {
      output.write(JSON.stringify(response) + "\n");
    }
  }
}