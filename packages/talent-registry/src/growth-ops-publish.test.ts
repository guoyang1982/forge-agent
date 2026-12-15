import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { listTalentTemplates } from "./index.js";

const templatesDir = join(import.meta.dirname, "..", "templates");

describe("marketing-growth-hacker publish kit", () => {
  it("ships adapt + publish skills and connector tools", async () => {
    const templates = await listTalentTemplates(templatesDir);
    const talent = templates.find((item) => item.id === "marketing-growth-hacker");
    expect(talent?.suggestedSkills).toEqual(
      expect.arrayContaining([
        "adapt-xiaohongshu-note",
        "adapt-toutiao-article",
        "publishing-social-post",
      ]),
    );
    expect(talent?.suggestedTools).toEqual(
      expect.arrayContaining([
        "connector_list_publish_accounts",
        "connector_publish",
      ]),
    );
    expect(talent?.systemPrompt).toMatch(/未确认.*不.*publish|确认.*再.*connector_publish/i);
    expect(talent?.systemPrompt).toContain("connector_list_publish_accounts");
    const text = await readFile(join(templatesDir, "marketing-growth-hacker.json"), "utf8");
    expect(text).toContain("publishing-social-post");
  });
});