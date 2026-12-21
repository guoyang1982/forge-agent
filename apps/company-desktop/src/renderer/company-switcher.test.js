import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(here, "index.html"), "utf-8");
const app = readFileSync(join(here, "app.js"), "utf-8");

describe("company switcher", () => {
  it("exposes switch and create entry points while a company is open", () => {
    expect(html).toContain('id="companySwitchBtn"');
    expect(html).toContain('id="companySwitchModal"');
    expect(html).toContain('id="companySwitchCreateForm"');
  });

  it("switches by persisting the choice and reloading so state cannot leak across companies", () => {
    const fn = app.match(/function switchToCompany[\s\S]*?\n}\n/)?.[0] ?? "";
    expect(fn).toContain('"forgeCompany.companyId"');
    expect(fn).toContain("location.reload()");
    expect(app).toContain("data-switch-company");
    expect(app).toContain("METHODS.createCompany");
  });
});
