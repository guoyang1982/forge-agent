#!/usr/bin/env node
import { connectDaemon } from "@forge/daemon-client";
import { runStdioBridge } from "./server.js";

async function main(): Promise<void> {
  const socket = process.env.FORGE_SOCKET;
  const grant = (process.env.FORGE_TOOL_GRANT ?? "").trim();
  if (!socket) {
    console.error("FORGE_SOCKET is required");
    process.exit(1);
  }
  const client = await connectDaemon(socket);
  await runStdioBridge({
    grantToken: grant,
    request: (method, params) => client.request(method, params),
    onClose: () => {
      client.close();
    },
  });
  process.exit(0);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});