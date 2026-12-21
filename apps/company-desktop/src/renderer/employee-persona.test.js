import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(here, "index.html"), "utf-8");
const app = readFileSync(join(here, "app.js"), "utf-8");
const preload = readFileSync(join(here, "../preload-api.ts"), "utf-8");

describe("employee persona UI", () => {
  it("lets you set a persona when hiring and when editing an employee", () => {
    expect(html).toContain('id="hirePersona"');
    expect(html).toContain('id="editPersona"');
    expect(html).toContain('id="personaForm"');
    expect(app).toContain("company.employees.setPersona");
    expect(preload).toContain("company.employees.setPersona");
    expect(app).toMatch(/persona: readPersonaFields\(\$\("#hirePersona"\)\)/);
  });

  it("no longer guesses gender from the job title", () => {
    const fn = app.match(/function personGender[\s\S]*?\n}\n/)?.[0] ?? "";
    expect(fn).toContain("persona");
    expect(fn).not.toMatch(/助理|设计|客服/);
    expect(app).toContain('gender === "m" ? "他" : "TA"');
    expect(html).not.toContain("交给他<");
  });

  it("does not wipe unsaved persona edits on background refresh", () => {
    expect(app).toContain("personaBox.dataset.employee !== employee.id");
    expect(app).toContain("!hirePersona.dataset.ready");
  });
});
