import { describe, expect, it } from "vitest";
import { toAcpMcpServer } from "./acp-mcp-bridge.js";

describe("ACP MCP bridge", () => {
  it("resolves plugin-relative executable commands against the plugin cwd", () => {
    const server = toAcpMcpServer({
      name: "computer-use",
      command: "./Computer Use.app/Contents/MacOS/Client",
      args: ["mcp"],
      cwd: "/plugins/computer-use",
    });

    expect(server.command).toBe(
      "/plugins/computer-use/Computer Use.app/Contents/MacOS/Client",
    );
    expect(server.args).toEqual(["mcp"]);
  });

  it("keeps PATH-resolved commands unchanged", () => {
    expect(
      toAcpMcpServer({
        name: "demo",
        command: "node",
        args: ["server.mjs"],
        cwd: "/plugins/demo",
      }).command,
    ).toBe("node");
  });

  it("drops non-allowlisted URL-only MCP servers for ACP", () => {
    expect(
      toAcpMcpServer({
        name: "figma-http",
        url: "https://mcp.figma.com/mcp",
      }),
    ).toBeNull();
  });

  it("forwards Figma as native http MCP (mcp-remote is rejected by Figma OAuth)", () => {
    expect(
      toAcpMcpServer({
        name: "figma",
        command: "npx",
        args: ["-y", "mcp-remote", "https://mcp.figma.com/mcp"],
        url: "https://mcp.figma.com/mcp",
      }),
    ).toEqual({
      type: "http",
      name: "figma",
      url: "https://mcp.figma.com/mcp",
    });
  });

  it("skips Figma injection when Cursor mcp.json already configures it", () => {
    expect(
      toAcpMcpServer(
        {
          name: "figma",
          url: "https://mcp.figma.com/mcp",
        },
        { cursorConfiguredNames: new Set(["figma"]) },
      ),
    ).toBeNull();
  });

  it("attaches Authorization header when provided", () => {
    expect(
      toAcpMcpServer({
        name: "figma",
        url: "https://mcp.figma.com/mcp",
        authorization: "tok",
      }),
    ).toEqual({
      type: "http",
      name: "figma",
      url: "https://mcp.figma.com/mcp",
      headers: [{ name: "Authorization", value: "Bearer tok" }],
    });
  });

  it("omits type on stdio MCP entries", () => {
    expect(
      toAcpMcpServer({
        name: "demo",
        command: "node",
        args: ["server.mjs"],
      }),
    ).toEqual({
      name: "demo",
      command: "node",
      args: ["server.mjs"],
      env: [],
    });
  });
});
