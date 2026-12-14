import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { createForgeMcpBridge, runStdioBridge } from "./server.js";

describe("createForgeMcpBridge", () => {
  it("tools/list maps daemon.tools.list", async () => {
    const request = vi.fn(async (method: string) => {
      if (method === "daemon.tools.list") {
        return {
          tools: [
            {
              name: "connector_list_publish_accounts",
              description: "List…",
              parameters: { type: "object", properties: {} },
            },
          ],
        };
      }
      throw new Error(method);
    });
    const server = createForgeMcpBridge({
      request,
      grantToken: "tok",
    });
    const listed = await server.handle({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/list",
      params: {},
    });
    expect(listed?.result).toMatchObject({
      tools: [
        {
          name: "connector_list_publish_accounts",
          description: "List…",
          inputSchema: { type: "object", properties: {} },
        },
      ],
    });
    expect(request).toHaveBeenCalledWith("daemon.tools.list", { token: "tok" });
  });

  it("tools/call returns text content from daemon.tools.call", async () => {
    const request = vi.fn(async (method: string, params: unknown) => {
      if (method === "daemon.tools.call") {
        expect(params).toEqual({
          token: "tok",
          name: "connector_list_publish_accounts",
          arguments: { page: 1 },
        });
        return { content: '{"ok":true}' };
      }
      throw new Error(method);
    });
    const server = createForgeMcpBridge({
      request,
      grantToken: "tok",
    });
    const called = await server.handle({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: {
        name: "connector_list_publish_accounts",
        arguments: { page: 1 },
      },
    });
    expect(called?.result).toEqual({
      content: [{ type: "text", text: '{"ok":true}' }],
    });
  });

  it("missing grant yields empty list", async () => {
    const request = vi.fn();
    const server = createForgeMcpBridge({ request, grantToken: "" });
    const listed = await server.handle({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/list",
      params: {},
    });
    expect(listed?.result).toEqual({ tools: [] });
    expect(request).not.toHaveBeenCalled();
  });

  it("missing grant on tools/call returns isError", async () => {
    const request = vi.fn();
    const server = createForgeMcpBridge({ request, grantToken: "" });
    const called = await server.handle({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "any_tool", arguments: {} },
    });
    expect(called?.result).toMatchObject({ isError: true });
    expect(request).not.toHaveBeenCalled();
  });

  it("initialize returns forge-daemon-tools server info", async () => {
    const server = createForgeMcpBridge({
      request: vi.fn(),
      grantToken: "tok",
    });
    const init = await server.handle({
      jsonrpc: "2.0",
      id: 5,
      method: "initialize",
      params: {},
    });
    expect(init?.result).toMatchObject({
      protocolVersion: "2024-11-05",
      capabilities: { tools: {} },
      serverInfo: { name: "forge-daemon-tools", version: "0.2.0" },
    });
  });

  it("whitespace-only grant behaves as missing", async () => {
    const request = vi.fn();
    const server = createForgeMcpBridge({ request, grantToken: "  \t  " });
    const listed = await server.handle({
      jsonrpc: "2.0",
      id: 6,
      method: "tools/list",
      params: {},
    });
    expect(listed?.result).toEqual({ tools: [] });
    expect(request).not.toHaveBeenCalled();
  });

  it("notifications/initialized yields no response", async () => {
    const server = createForgeMcpBridge({
      request: vi.fn(),
      grantToken: "tok",
    });
    const reply = await server.handle({
      jsonrpc: "2.0",
      method: "notifications/initialized",
      params: {},
    });
    expect(reply).toBeNull();
  });
});

describe("runStdioBridge", () => {
  it("returns parse error for malformed JSON and keeps processing", async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    let out = "";
    output.on("data", (chunk: Buffer) => {
      out += chunk.toString();
    });
    const closed = vi.fn();
    const bridgePromise = runStdioBridge({
      grantToken: "tok",
      request: vi.fn(async () => ({ tools: [] })),
      input,
      output,
      onClose: closed,
    });
    input.write('not-json\n');
    input.write(
      '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}\n',
    );
    input.end();
    await bridgePromise;
    const lines = out.trim().split("\n");
    expect(JSON.parse(lines[0]!)).toMatchObject({
      error: { code: -32700, message: "Parse error" },
      id: null,
    });
    expect(JSON.parse(lines[1]!)).toMatchObject({ id: 1, result: { tools: [] } });
    expect(closed).toHaveBeenCalledOnce();
  });
});