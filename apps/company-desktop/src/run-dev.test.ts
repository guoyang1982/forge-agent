import { describe, expect, it } from "vitest";
import { ALLOWED_DEV_PORTS, probeDevPorts, stopDevPorts } from "./run-dev.js";

describe("run-dev port allowlist", () => {
  it("only knows product ports 5173 and 8100", () => {
    expect([...ALLOWED_DEV_PORTS].sort()).toEqual([5173, 8100]);
  });

  it("ignores non-allowlisted ports when probing", async () => {
    const status = await probeDevPorts([22, 8100, "nope", 5173]);
    expect(Object.keys(status).sort()).toEqual(["5173", "8100"]);
    expect(typeof status["8100"]).toBe("boolean");
    expect(typeof status["5173"]).toBe("boolean");
  });

  it("stop on empty / blocked ports is a no-op", async () => {
    const result = await stopDevPorts([22, 443]);
    expect(result).toEqual({ ok: true, stopped: [] });
  });
});
