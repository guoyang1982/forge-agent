import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ForgeStore } from "@forge/store";
import { afterEach, describe, expect, it } from "vitest";
import { CompanyService, OPERATING_SEATS, OrganizationService } from "./index.js";

const migrationsDir = join(import.meta.dirname, "..", "..", "..", "migrations");
const fixtureRoots: string[] = [];
const stores: ForgeStore[] = [];
const clock = {
  now: () => "2026-09-09T00:00:00.000Z",
};

afterEach(() => {
  for (const store of stores.splice(0)) {
    store.close();
  }
  for (const root of fixtureRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe("OrganizationService", () => {
  it("stores a persona at hire time, updates it, and returns it in the tree", () => {
    const { companies, org } = openServices();
    const company = companies.create({ name: "曜石" });
    const dept = org.createDepartment({ companyId: company.id, name: "产品部" });
    const tmpl = org.createPositionTemplate({ companyId: company.id, name: "PD", charter: "x" });
    const pos = org.createPosition({ companyId: company.id, departmentId: dept.id, templateId: tmpl.id, title: "产品总监" });
    const emp = org.hire({
      companyId: company.id,
      displayName: "方夏",
      positionId: pos.id,
      autonomyLevel: 2,
      persona: { gender: "female", traits: ["严谨细致"], voice: "简洁直接" },
    });
    expect(org.tree(company.id).employees[0].persona).toMatchObject({
      gender: "female", traits: ["严谨细致"], voice: "简洁直接", bio: "",
    });
    const updated = org.setPersona({
      companyId: company.id,
      employeeId: emp.id,
      persona: { gender: "male", quirk: "先喝口咖啡", traits: ["x"] },
    });
    expect(updated).toMatchObject({ gender: "male", quirk: "先喝口咖啡", traits: [] });
    expect(org.tree(company.id).employees[0].persona.gender).toBe("male");
    expect(() => org.setPersona({ companyId: company.id, employeeId: "missing", persona: {} }))
      .toThrow("employee not found");
  });

  it("defaults to an unspecified persona for employees hired without one", () => {
    const { companies, org } = openServices();
    const company = companies.create({ name: "曜石" });
    const dept = org.createDepartment({ companyId: company.id, name: "产品部" });
    const tmpl = org.createPositionTemplate({ companyId: company.id, name: "PD", charter: "x" });
    const pos = org.createPosition({ companyId: company.id, departmentId: dept.id, templateId: tmpl.id, title: "产品总监" });
    org.hire({ companyId: company.id, displayName: "方夏", positionId: pos.id, autonomyLevel: 2 });
    expect(org.tree(company.id).employees[0].persona).toEqual({
      gender: "unspecified", traits: [], voice: "", habits: [], bio: "", quirk: "",
    });
  });

  it("hires an employee onto a position in a department", () => {
    const { companies, org } = openServices();
    const company = companies.create({ name: "曜石" });
    const dept = org.createDepartment({ companyId: company.id, name: "产品部" });
    const tmpl = org.createPositionTemplate({
      companyId: company.id,
      name: "Product Director",
      charter: "范围建议权，无发布权",
    });
    const pos = org.createPosition({
      companyId: company.id,
      departmentId: dept.id,
      templateId: tmpl.id,
      title: "产品总监",
    });
    const emp = org.hire({
      companyId: company.id,
      displayName: "方夏",
      positionId: pos.id,
      autonomyLevel: 2,
    });
    expect(org.tree(company.id).employees[0].id).toBe(emp.id);
    expect(org.tree(company.id).employees[0].workspaces).toEqual([]);
    expect(org.tree(company.id).employees[0].memories).toEqual([]);
  });

  it("ensures one vacant 市场调查员 seat under the product department", () => {
    const { companies, org } = openServices();
    const company = companies.create({ name: "曜石" });
    expect(org.ensureMarketResearcherSeat(company.id)).toBeNull();

    org.createDepartment({ companyId: company.id, name: "工程部" });
    const product = org.createDepartment({
      companyId: company.id,
      name: "产品部",
    });
    const first = org.ensureMarketResearcherSeat(company.id);
    expect(first?.title).toBe("市场调查员");
    expect(first?.departmentId).toBe(product.id);
    expect(org.ensureMarketResearcherSeat(company.id)?.id).toBe(first?.id);
    expect(
      org.tree(company.id).positions.filter((position) => position.title === "市场调查员"),
    ).toHaveLength(1);
  });

  it("ensures a complete operating roster even when the company has no departments", () => {
    const { companies, org } = openServices();
    const company = companies.create({ name: "曜石" });

    const first = org.ensureOperatingSeats(company.id);
    expect(first.map((position) => position.title)).toEqual([
      "总裁助理",
      "研发负责人",
      "执行工程师",
      "前端工程师",
      "质量负责人",
      "产品助理",
      "市场调查员",
      "设计师",
      "高保真还原设计师",
      "增长运营",
      "视频制作专员",
      "客户支持",
      "财务合规",
    ]);
    expect(org.ensureOperatingSeats(company.id).map((position) => position.id))
      .toEqual(first.map((position) => position.id));
    expect(org.tree(company.id).departments.map((department) => department.name))
      .toEqual(expect.arrayContaining(["产品部", "设计部", "工程部", "质量部", "法务部", "运营部", "总裁办"]));
    const designSeat = first.find((position) => position.title === "设计师");
    const figmaSeat = first.find((position) => position.title === "高保真还原设计师");
    const designDept = org.tree(company.id).departments.find((department) => department.name === "设计部");
    expect(designSeat?.departmentId).toBe(designDept?.id);
    expect(figmaSeat?.departmentId).toBe(designDept?.id);
    const assistant = first.find((position) => position.title === "总裁助理");
    const office = org.tree(company.id).departments.find((department) => department.name === "总裁办");
    expect(assistant?.departmentId).toBe(office?.id);
  });

  it("leaves existing seats in place and creates only missing operating titles", () => {
    const { companies, org } = openServices();
    const company = companies.create({ name: "曜石" });
    const engineering = org.createDepartment({
      companyId: company.id,
      name: "工程部",
    });
    const misplaced = org.createPosition({
      companyId: company.id,
      departmentId: engineering.id,
      templateId: org.createPositionTemplate({
        companyId: company.id,
        name: "产品助理",
        charter: "规格",
      }).id,
      title: "产品助理",
    });

    const seats = org.ensureOperatingSeats(company.id);
    const product = seats.find((position) => position.title === "产品助理");
    const quality = seats.find((position) => position.title === "质量负责人");
    const qualityDept = org.tree(company.id).departments.find((department) =>
      department.name === "质量部");

    expect(product?.id).toBe(misplaced.id);
    expect(product?.departmentId).toBe(engineering.id);
    expect(quality?.departmentId).toBe(qualityDept?.id);
  });

  it("creates a department and moves an employee seat into it", () => {
    const { companies, org } = openServices();
    const company = companies.create({ name: "曜石" });
    const [engineerSeat] = org.ensureOperatingSeats(company.id).filter((p) => p.title === "执行工程师");
    const hired = org.hire({
      companyId: company.id,
      displayName: "苏衡",
      positionId: engineerSeat.id,
      autonomyLevel: 2,
    });
    const growth = org.createDepartment({ companyId: company.id, name: "增长部" });
    const moved = org.moveEmployeeDepartment({
      companyId: company.id,
      employeeId: hired.id,
      departmentId: growth.id,
    });
    expect(moved.departmentId).toBe(growth.id);
    expect(org.tree(company.id).positions.find((p) => p.id === engineerSeat.id)?.departmentId)
      .toBe(growth.id);
  });

  it("binds a talent snapshot and allows multiple writable workspaces", () => {
    const { companies, org } = openServices();
    const company = companies.create({ name: "曜石" });
    const dept = org.createDepartment({ companyId: company.id, name: "产品部" });
    const tmpl = org.createPositionTemplate({
      companyId: company.id,
      name: "Product Director",
      charter: "范围建议权，无发布权",
    });
    const pos = org.createPosition({
      companyId: company.id,
      departmentId: dept.id,
      templateId: tmpl.id,
      title: "产品总监",
    });
    const emp = org.hire({
      companyId: company.id,
      displayName: "方夏",
      positionId: pos.id,
      autonomyLevel: 2,
    });

    org.bindCapability({
      companyId: company.id,
      employeeId: emp.id,
      talentTemplateId: "talent.product-director",
      talentRole: "产品总监",
      skills: ["spec"],
      tools: ["read_file"],
      workspaces: [
        { workspaceId: "ws-app", mode: "write", isDefault: true },
        { workspaceId: "ws-docs", mode: "read", isDefault: false },
      ],
    });

    const bound = org.tree(company.id).employees[0];
    expect(bound.profile).toEqual({
      talentTemplateId: "talent.product-director",
      talentRole: "产品总监",
      skills: ["spec"],
      tools: ["read_file"],
    });
    expect(bound.workspaces).toHaveLength(2);
    expect(bound.workspaces).toEqual(expect.arrayContaining([
      { workspaceId: "ws-app", mode: "write", isDefault: true },
      { workspaceId: "ws-docs", mode: "read", isDefault: false },
    ]));
    org.bindCapability({
      companyId: company.id,
      employeeId: emp.id,
      talentTemplateId: "talent.product-director",
      talentRole: "产品总监",
      skills: [],
      tools: [],
      workspaces: [
        { workspaceId: "ws-a", mode: "write", isDefault: true },
        { workspaceId: "ws-b", mode: "write", isDefault: false },
      ],
    });
    expect(org.tree(company.id).employees[0].workspaces).toEqual(
      expect.arrayContaining([
        { workspaceId: "ws-a", mode: "write", isDefault: true },
        { workspaceId: "ws-b", mode: "write", isDefault: false },
      ]),
    );
    org.bindCapability({
      companyId: company.id,
      employeeId: emp.id,
      talentTemplateId: "talent.product-director",
      talentRole: "产品总监",
      skills: [],
      tools: [],
      modelProfileId: "ibrain",
      workspaces: [{ workspaceId: "ws-a", mode: "write", isDefault: true }],
    });
    expect(org.tree(company.id).employees[0].profile).toEqual({
      talentTemplateId: "talent.product-director",
      talentRole: "产品总监",
      skills: [],
      tools: [],
      modelProfileId: "ibrain",
    });
    expect(() =>
      org.bindCapability({
        companyId: company.id,
        employeeId: emp.id,
        talentTemplateId: "talent.product-director",
        talentRole: "产品总监",
        skills: [],
        tools: [],
        workspaces: [
          { workspaceId: "ws-a", mode: "write", isDefault: true },
          { workspaceId: "ws-b", mode: "write", isDefault: true },
        ],
      }),
    ).toThrow(/at most one default workspace/);
    expect(() =>
      org.hire({
        companyId: company.id,
        displayName: "重复",
        positionId: pos.id,
        autonomyLevel: 2,
      }),
    ).toThrow(/position already occupied/);
  });

  it("opens a vacant parallel seat, ends employment to free it, and sets autonomy", () => {
    const { companies, org } = openServices();
    const company = companies.create({ name: "曜石" });
    const seats = org.ensureOperatingSeats(company.id);
    const engineer = seats.find((position) => position.title === "执行工程师")!;
    const first = org.hire({
      companyId: company.id,
      displayName: "苏衡",
      positionId: engineer.id,
      autonomyLevel: 2,
    });

    const extra = org.openSeat({
      companyId: company.id,
      departmentId: engineer.departmentId,
      title: "执行工程师",
    });
    expect(extra.id).not.toBe(engineer.id);
    expect(extra.title).toBe("执行工程师");
    expect(
      org.tree(company.id).positions.filter((position) => position.title === "执行工程师"),
    ).toHaveLength(2);

    expect(org.setAutonomyLevel({
      companyId: company.id,
      employeeId: first.id,
      autonomyLevel: 1,
    }).autonomyLevel).toBe(1);
    expect(org.tree(company.id).employees.find((employee) => employee.id === first.id)?.autonomyLevel)
      .toBe(1);

    org.endEmployment({ companyId: company.id, employeeId: first.id });
    expect(org.tree(company.id).employees.find((employee) => employee.id === first.id)?.status)
      .toBe("ended");
    const rehire = org.hire({
      companyId: company.id,
      displayName: "沈衡",
      positionId: engineer.id,
      autonomyLevel: 0,
    });
    expect(rehire.employment.positionId).toBe(engineer.id);
  });

  it("gives 增长运营 conditional publish charter", () => {
    const seat = OPERATING_SEATS.find((entry) => entry.title === "增长运营");
    expect(seat?.charter).toBe(
      "负责获客、渠道与增长实验。有条件发布权（须负责人确认后经连接器发布），无付款权。",
    );
  });

  it("syncs legacy 增长运营 template charter on ensureOperatingSeats", () => {
    const { companies, org, db } = openServices();
    const company = companies.create({ name: "曜石" });
    org.ensureOperatingSeats(company.id);
    db.prepare(
      `UPDATE company_position_templates SET charter = ? WHERE company_id = ? AND name = ?`,
    ).run("负责获客、渠道与增长实验。无发布权、无付款权。", company.id, "增长运营");
    org.ensureOperatingSeats(company.id);
    const row = db
      .prepare(
        `SELECT charter FROM company_position_templates WHERE company_id = ? AND name = ?`,
      )
      .get(company.id, "增长运营") as { charter: string };
    expect(row.charter).toContain("有条件发布权");
  });

  it("rejects opening a seat outside the operating catalog", () => {
    const { companies, org } = openServices();
    const company = companies.create({ name: "曜石" });
    const [department] = org.ensureOperatingSeats(company.id);
    expect(() =>
      org.openSeat({
        companyId: company.id,
        departmentId: department.departmentId,
        title: "编外顾问",
      }),
    ).toThrow(/unknown operating seat title/);
  });
});

function openServices(): {
  companies: CompanyService;
  org: OrganizationService;
  db: ForgeStore["db"];
} {
  const root = mkdtempSync(join(tmpdir(), "forge-company-domain-"));
  fixtureRoots.push(root);
  const store = ForgeStore.open({
    dbPath: join(root, "data.db"),
    migrationsDir,
    owner: "test",
  });
  stores.push(store);
  return {
    companies: new CompanyService(store.db, clock),
    org: new OrganizationService(store.db, clock),
    db: store.db,
  };
}
