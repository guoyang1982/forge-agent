import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ForgeStore } from "@forge/store";
import { afterEach, describe, expect, it } from "vitest";
import { CompanyService, OrganizationService, employeeAccessDenial, getEmployeeAccess, setEmployeeAccess } from "./index.js";

const migrationsDir = join(import.meta.dirname, "..", "..", "..", "migrations");
const roots: string[] = [];
const stores: ForgeStore[] = [];
const clock = { now: () => new Date().toISOString() };

afterEach(() => {
  for (const store of stores.splice(0)) store.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "forge-company-access-"));
  roots.push(root);
  const store = ForgeStore.open({ dbPath: join(root, "data.db"), migrationsDir, owner: "test" });
  stores.push(store);
  const company = new CompanyService(store.db, clock).create({ name: "曜石" });
  const org = new OrganizationService(store.db, clock);
  const seat = (departmentId: string, title: string) => {
    const template = org.createPositionTemplate({ companyId: company.id, name: title, charter: title });
    return org.createPosition({ companyId: company.id, departmentId, templateId: template.id, title }).id;
  };
  const eng = org.createDepartment({ companyId: company.id, name: "工程部" });
  const qa = org.createDepartment({ companyId: company.id, name: "质量部" });
  const lead = org.hire({ companyId: company.id, displayName: "老周", positionId: seat(eng.id, "负责人"), autonomyLevel: 2 });
  const dev = org.hire({ companyId: company.id, displayName: "小王", positionId: seat(eng.id, "工程师"), managerEmployeeId: lead.id, autonomyLevel: 2 });
  const peer = org.hire({ companyId: company.id, displayName: "小李", positionId: seat(eng.id, "工程师2"), managerEmployeeId: lead.id, autonomyLevel: 2 });
  const outsider = org.hire({ companyId: company.id, displayName: "审查员", positionId: seat(qa.id, "审查"), autonomyLevel: 2 });
  return { db: store.db, company, lead, dev, peer, outsider };
}

describe("employee access", () => {
  it("defaults to anyone and never restricts the human owner or self", () => {
    const f = fixture();
    expect(getEmployeeAccess(f.db, f.company.id, f.dev.id)).toBe("anyone");
    setEmployeeAccess(f.db, clock, { companyId: f.company.id, employeeId: f.dev.id, mode: "managers" });
    expect(employeeAccessDenial(f.db, f.company.id, f.dev.id, null)).toBeNull();
    expect(employeeAccessDenial(f.db, f.company.id, f.dev.id, f.dev.id)).toBeNull();
  });

  it("department mode admits colleagues only", () => {
    const f = fixture();
    setEmployeeAccess(f.db, clock, { companyId: f.company.id, employeeId: f.dev.id, mode: "department" });
    expect(employeeAccessDenial(f.db, f.company.id, f.dev.id, f.peer.id)).toBeNull();
    expect(employeeAccessDenial(f.db, f.company.id, f.dev.id, f.outsider.id)).toContain("own department");
  });

  it("managers mode admits the reporting chain only", () => {
    const f = fixture();
    setEmployeeAccess(f.db, clock, { companyId: f.company.id, employeeId: f.dev.id, mode: "managers" });
    expect(employeeAccessDenial(f.db, f.company.id, f.dev.id, f.lead.id)).toBeNull();
    expect(employeeAccessDenial(f.db, f.company.id, f.dev.id, f.peer.id)).toContain("managers");
  });

  it("rejects unknown modes and employees", () => {
    const f = fixture();
    expect(() => setEmployeeAccess(f.db, clock, { companyId: f.company.id, employeeId: f.dev.id, mode: "all" })).toThrow("access mode");
    expect(() => setEmployeeAccess(f.db, clock, { companyId: f.company.id, employeeId: "emp_x", mode: "anyone" })).toThrow("not found");
  });
});
