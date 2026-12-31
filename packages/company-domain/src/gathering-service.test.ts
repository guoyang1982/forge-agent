import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ForgeStore } from "@forge/store";
import { afterEach, describe, expect, it } from "vitest";
import {
  GatheringService,
  briefTurnFlags,
  gatheringTopicRelevance,
  pickGatheringInterjector,
  trailingBriefCount,
  pickNextGatheringSpeaker,
  scoreGatheringSpeakers,
} from "./gathering-service.js";
import { CompanyService, OrganizationService } from "./index.js";

const migrationsDir = join(import.meta.dirname, "..", "..", "..", "migrations");
const roots: string[] = [];
const stores: ForgeStore[] = [];
const clock = { now: () => new Date().toISOString() };

afterEach(() => {
  for (const store of stores.splice(0)) store.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "forge-company-gatherings-"));
  roots.push(root);
  const store = ForgeStore.open({ dbPath: join(root, "data.db"), migrationsDir, owner: "test" });
  stores.push(store);
  const company = new CompanyService(store.db, clock).create({ name: "曜石" });
  const org = new OrganizationService(store.db, clock);
  const dept = org.createDepartment({ companyId: company.id, name: "工程部" });
  const hire = (name: string) => {
    const template = org.createPositionTemplate({ companyId: company.id, name, charter: name });
    const position = org.createPosition({
      companyId: company.id,
      departmentId: dept.id,
      templateId: template.id,
      title: name,
    });
    return org.hire({ companyId: company.id, displayName: name, positionId: position.id, autonomyLevel: 2 });
  };
  const lin = hire("林川");
  const su = hire("苏衡");
  const shen = hire("沈清");
  const gatherings = new GatheringService(store.db, clock);
  return { company, gatherings, lin, su, shen, hire };
}

describe("GatheringService", () => {
  it("creates a shared room with an opening system turn", () => {
    const f = fixture();
    const gathering = f.gatherings.create({
      companyId: f.company.id,
      place: "meeting_room",
      topicMode: "fixed",
      topic: "窗格最大化要不要进 v1",
      hostKind: "human",
      hostId: "ceo",
      participantIds: [f.lin.id, f.su.id, f.shen.id],
    });
    expect(gathering.status).toBe("live");
    expect(gathering.participantIds).toHaveLength(3);
    expect(gathering.maxRounds).toBe(30);
    const turns = f.gatherings.turns(f.company.id, gathering.id);
    expect(turns).toHaveLength(1);
    expect(turns[0]?.speakerKind).toBe("system");
    expect(turns[0]?.body).toContain("正式会议");
    expect(turns[0]?.body).toContain("窗格最大化");
  });

  it("puts the open-topic hook into the opening line", () => {
    const f = fixture();
    const gathering = f.gatherings.create({
      companyId: f.company.id,
      place: "tea_room",
      topicMode: "open",
      topic: "闲聊下",
      hostKind: "human",
      hostId: "ceo",
      participantIds: [f.lin.id, f.su.id],
    });
    const opening = f.gatherings.turns(f.company.id, gathering.id)[0];
    expect(opening?.body).toContain("闲聊下");
    expect(opening?.body).toContain("自由讨论");
  });

  it("keeps a shared transcript and stops at max rounds", () => {
    const f = fixture();
    const gathering = f.gatherings.create({
      companyId: f.company.id,
      place: "tea_room",
      topicMode: "open",
      topic: "闲聊",
      hostKind: "human",
      hostId: "ceo",
      participantIds: [f.lin.id, f.su.id],
      maxRounds: 2,
    });
    f.gatherings.addTurn({
      companyId: f.company.id,
      gatheringId: gathering.id,
      speakerKind: "employee",
      speakerId: f.lin.id,
      speakerName: "林川",
      body: "最近卡在验收标准。",
    });
    f.gatherings.addTurn({
      companyId: f.company.id,
      gatheringId: gathering.id,
      speakerKind: "employee",
      speakerId: f.su.id,
      speakerName: "苏衡",
      body: "工程侧先把边界定清楚。",
    });
    expect(f.gatherings.get(f.company.id, gathering.id).roundCount).toBe(2);
    expect(() =>
      f.gatherings.addTurn({
        companyId: f.company.id,
        gatheringId: gathering.id,
        speakerKind: "employee",
        speakerId: f.lin.id,
        speakerName: "林川",
        body: "再来一轮",
      }),
    ).toThrow(/max rounds/);
    const done = f.gatherings.setOutcome(f.company.id, gathering.id, {
      summary: "先定验收再排期",
      agreements: ["先写验收"],
      openQuestions: [],
      suggestedActions: ["开一个验收任务"],
    });
    expect(done.status).toBe("done");
    expect(done.outcome?.summary).toContain("验收");
  });

  it("has no participant cap and lets the host set or extend rounds", () => {
    const f = fixture();
    const base = { companyId: f.company.id, place: "tea_room" as const, topicMode: "open" as const, topic: "闲聊", hostKind: "human" as const, hostId: "ceo" };
    const extra = ["韩舟", "叶宁", "沈律", "温砚"].map((name) => f.hire(name).id);
    const all = f.gatherings.create({ ...base, participantIds: [f.lin.id, f.su.id, f.shen.id, ...extra] });
    expect(all.participantIds).toHaveLength(7);
    expect(all.maxRounds).toBe(20);
    expect(f.gatherings.create({ ...base, participantIds: [f.lin.id, f.su.id], maxRounds: 999 }).maxRounds).toBe(200);
    expect(f.gatherings.create({ ...base, participantIds: [f.lin.id, f.su.id], maxRounds: 45 }).maxRounds).toBe(45);
    expect(() => f.gatherings.create({ ...base, participantIds: [f.lin.id] })).toThrow(/at least 2/);

    const short = f.gatherings.create({ ...base, participantIds: [f.lin.id, f.su.id], maxRounds: 2 });
    for (const [id, name] of [[f.lin.id, "林川"], [f.su.id, "苏衡"]] as const) {
      f.gatherings.addTurn({ companyId: f.company.id, gatheringId: short.id, speakerKind: "employee", speakerId: id, speakerName: name, body: "说一句" });
    }
    const extended = f.gatherings.addRounds(f.company.id, short.id, 10);
    expect(extended.maxRounds).toBe(12);
    f.gatherings.addTurn({ companyId: f.company.id, gatheringId: short.id, speakerKind: "employee", speakerId: f.lin.id, speakerName: "林川", body: "继续" });
    expect(f.gatherings.get(f.company.id, short.id).roundCount).toBe(3);
    expect(() => f.gatherings.addRounds(f.company.id, short.id, 0)).toThrow(/at least 1/);
  });

  it("returns the latest turns when the transcript is long", () => {
    const f = fixture();
    const g = f.gatherings.create({
      companyId: f.company.id, place: "meeting_room", topicMode: "fixed", topic: "长会",
      hostKind: "human", hostId: "ceo", participantIds: [f.lin.id, f.su.id], maxRounds: 10,
    });
    for (let i = 1; i <= 5; i += 1) {
      f.gatherings.addTurn({ companyId: f.company.id, gatheringId: g.id, speakerKind: "employee", speakerId: f.lin.id, speakerName: "林川", body: `第${i}句` });
    }
    const last = f.gatherings.turns(f.company.id, g.id, 2);
    expect(last.map((t) => t.body)).toEqual(["第4句", "第5句"]);
  });
});

describe("pickNextGatheringSpeaker", () => {
  const ids = ["a", "b", "c"];
  const names = { a: "林川", b: "苏衡", c: "沈清" };
  const titles = { a: "研发负责人", b: "执行工程师", c: "质量负责人" };

  it("honors fresh @mentions over others", () => {
    expect(
      pickNextGatheringSpeaker({
        participantIds: ids,
        nameById: names,
        titleById: titles,
        turns: [{ speakerKind: "employee", speakerId: "a", body: "@苏衡 你看工程量？" }],
      }),
    ).toBe("b");
  });

  it("breaks A↔B ping-pong and opens the floor to a quieter peer", () => {
    expect(
      pickNextGatheringSpeaker({
        participantIds: ids,
        nameById: names,
        titleById: titles,
        turns: [
          { speakerKind: "employee", speakerId: "a", body: "@苏衡 你看？" },
          { speakerKind: "employee", speakerId: "b", body: "@林川 我这边还好。" },
        ],
      }),
    ).toBe("c");
  });

  it("prefers role-relevant and less-spoken colleagues", () => {
    expect(
      pickNextGatheringSpeaker({
        participantIds: ids,
        nameById: names,
        titleById: titles,
        turns: [
          { speakerKind: "employee", speakerId: "a", body: "工程方案可以，但验收用例和假绿风险还没人认领。" },
          { speakerKind: "employee", speakerId: "b", body: "实现侧先把接口定了。" },
        ],
      }),
    ).toBe("c");
  });

  it("scores mention, relevance and fairness separately", () => {
    const ranked = scoreGatheringSpeakers({
      participantIds: ids,
      nameById: names,
      titleById: titles,
      turns: [
        { speakerKind: "employee", speakerId: "a", body: "先把验收标准和测试门禁对齐。" },
      ],
    });
    expect(ranked[0]?.id).toBe("c");
    expect(ranked[0]?.relevance).toBeGreaterThan(0);
    expect(gatheringTopicRelevance("接口联调有风险", "执行工程师")).toBeGreaterThan(0);
  });

  it("skips excluded ids and resting slots still advance fairness wheel", () => {
    expect(
      pickNextGatheringSpeaker({
        participantIds: ids,
        nameById: names,
        titleById: titles,
        turns: [{ speakerKind: "employee", speakerId: "a", body: "@苏衡 你看？" }],
        excludeIds: ["b"],
      }),
    ).toBe("c");
    expect(
      pickNextGatheringSpeaker({
        participantIds: ids,
        nameById: names,
        titleById: titles,
        turns: [
          { speakerKind: "employee", speakerId: "a", body: "先说。" },
          { speakerKind: "system", speakerId: "b", body: "苏衡：模型余额不足，先休息一下" },
        ],
      }),
    ).toBe("c");
  });
});

describe("brief remarks and interjections", () => {
  const ids = ["a", "b", "c"];
  const names = { a: "林川", b: "苏衡", c: "沈清" };
  const titles = { a: "研发负责人", b: "产品助理", c: "质量负责人" };
  const long = "验收标准和测试门禁要先对齐，不然回归用例和假绿风险没人兜底，后面返工会很重。另外工程侧的接口联调也得早点排上，不然最后几天会特别挤。";

  it("treats a turn that kept the previous round as a brief remark", () => {
    const turns = [
      { speakerKind: "system" as const, speakerId: "s", body: "开场", round: 0 },
      { speakerKind: "employee" as const, speakerId: "a", body: long, round: 1 },
      { speakerKind: "employee" as const, speakerId: "c", body: "等等", round: 1 },
      { speakerKind: "employee" as const, speakerId: "b", body: "也说一段", round: 2 },
      { speakerKind: "employee" as const, speakerId: "a", body: "嗯", round: 2 },
      { speakerKind: "employee" as const, speakerId: "c", body: "对", round: 2 },
    ];
    expect(briefTurnFlags(turns)).toEqual([false, false, true, false, true, true]);
    expect(trailingBriefCount(turns)).toBe(2);
    expect(trailingBriefCount(turns.slice(0, 4))).toBe(0);
  });

  it("lets a strongly related colleague cut in, but not the next or last speaker", () => {
    const turns = [{ speakerKind: "employee" as const, speakerId: "a", body: long, round: 1 }];
    const base = { participantIds: ids, nameById: names, titleById: titles, turns, casual: false, roundCount: 1 };
    expect(pickGatheringInterjector({ ...base, nextSpeakerId: "b" })).toBe("c");
    expect(pickGatheringInterjector({ ...base, nextSpeakerId: "c" })).toBeNull();
    expect(pickGatheringInterjector({ ...base, nextSpeakerId: "b", turns: [{ ...turns[0]!, body: "好的。" }] })).toBeNull();
    expect(pickGatheringInterjector({ ...base, nextSpeakerId: "b", turns: [{ ...turns[0]!, body: `${long}@沈清 你看？` }] })).toBeNull();
  });

  it("cools down after a brief remark and chips in on a cadence when casual", () => {
    const cooled = [
      { speakerKind: "employee" as const, speakerId: "b", body: long, round: 1 },
      { speakerKind: "employee" as const, speakerId: "c", body: "等等", round: 1 },
      { speakerKind: "employee" as const, speakerId: "a", body: long, round: 2 },
    ];
    expect(pickGatheringInterjector({ participantIds: ids, nameById: names, titleById: titles, turns: cooled, nextSpeakerId: "b", casual: false, roundCount: 2 })).toBeNull();
    const chat = [{ speakerKind: "employee" as const, speakerId: "a", body: long, round: 2 }];
    const casual = { participantIds: ids, nameById: names, titleById: titles, turns: chat, nextSpeakerId: "b", casual: true };
    expect(pickGatheringInterjector({ ...casual, roundCount: 2 })).toBe("c");
    expect(pickGatheringInterjector({ ...casual, roundCount: 3 })).toBeNull();
  });

  it("ignores brief remarks when deciding who is addressed next", () => {
    const turns = [
      { speakerKind: "employee" as const, speakerId: "a", body: "@苏衡 你来看下工程量？", round: 1 },
      { speakerKind: "employee" as const, speakerId: "c", body: "哈哈对", round: 1 },
    ];
    expect(pickNextGatheringSpeaker({ participantIds: ids, nameById: names, titleById: titles, turns })).toBe("b");
  });
});
