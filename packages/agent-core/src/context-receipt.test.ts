import { describe, expect, it } from "vitest";
import { compactSources, receiptSource } from "./context-receipt.js";

describe("context receipt", () => {
  it("records size and a short hash, never the content", () => {
    const source = receiptSource("agents_md", "secret rule text", "AGENTS.md");
    expect(source).toEqual({ kind: "agents_md", label: "AGENTS.md", chars: 16, sha256: expect.stringMatching(/^[0-9a-f]{12}$/) });
    expect(JSON.stringify(source)).not.toContain("secret");
  });

  it("drops empty sources", () => {
    expect(compactSources([receiptSource("memory", ""), receiptSource("hooks", undefined), receiptSource("files", "x")])).toHaveLength(1);
  });

  it("hash changes when content changes", () => {
    expect(receiptSource("memory", "a")!.sha256).not.toBe(receiptSource("memory", "b")!.sha256);
  });
});
