import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadSkills } from "./index.js";

const skillsDir = join(import.meta.dirname, "..", "..", "..", "skills");

describe("ui prototype fidelity skills", () => {
  it("loads html and figma restore skills", async () => {
    const skills = await loadSkills(skillsDir);
    const html = skills.find((item) => item.id === "ui-html-prototype");
    const figma = skills.find((item) => item.id === "ui-restore-figma");
    expect(html?.description).toMatch(/HTML|交互原型/);
    expect(figma?.description).toMatch(/Figma|Prototype|Dev Mode/);

    const htmlText = await readFile(join(skillsDir, "ui-html-prototype", "SKILL.md"), "utf8");
    const figmaText = await readFile(join(skillsDir, "ui-restore-figma", "SKILL.md"), "utf8");
    expect(htmlText).toContain("禁止");
    expect(htmlText).toContain("热区");
    expect(htmlText).toMatch(/不要求.*高保真 PNG|不要求另出高保真 PNG/);
    expect(figmaText).toContain("Figma 链接");
    expect(figmaText).toMatch(/Prototype|Dev Mode/);
    expect(figmaText).toMatch(/可点 HTML|交互 HTML/);
    expect(figmaText).toMatch(/HTML → Figma|先交可点 HTML|Phase A/);
  });
});
