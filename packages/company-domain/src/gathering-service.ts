import type Database from "better-sqlite3";
import type { Clock } from "./clock.js";
import { newCompanyId } from "./ids.js";

export type GatheringPlace = "meeting_room" | "tea_room";
export type GatheringTopicMode = "fixed" | "open";
export type GatheringStatus = "live" | "paused" | "done";
export type GatheringSpeakerKind = "human" | "employee" | "system";

export type GatheringOutcome = {
  summary: string;
  decisions?: string[];
  actionWorkIds?: string[];
  agreements: string[];
  openQuestions: string[];
  suggestedActions: string[];
};

export type Gathering = {
  id: string;
  companyId: string;
  place: GatheringPlace;
  topicMode: GatheringTopicMode;
  topic: string;
  hostKind: "human" | "employee";
  hostId: string;
  participantIds: string[];
  status: GatheringStatus;
  maxRounds: number;
  roundCount: number;
  outcome: GatheringOutcome | null;
  createdAt: string;
  updatedAt: string;
};

export type GatheringTurn = {
  id: string;
  gatheringId: string;
  companyId: string;
  round: number;
  speakerKind: GatheringSpeakerKind;
  speakerId: string;
  speakerName: string;
  body: string;
  createdAt: string;
};

export const GATHERING_PLACES: Record<
  GatheringPlace,
  { label: string; maxRounds: number; tone: string }
> = {
  meeting_room: {
    label: "正式会议",
    maxRounds: 30,
    tone: "正式对齐：把事情说清楚、可推进；语气稳一点，但仍是当面商量，不是念稿汇报。",
  },
  tea_room: {
    label: "自由讨论",
    maxRounds: 20,
    tone: "摸杯水闲聊：更松、更短、可岔题；像真人聊天，不要开会腔。",
  },
};

const MIN_PARTICIPANTS = 2;
export const GATHERING_MIN_ROUNDS = 2;
export const GATHERING_MAX_ROUNDS = 200;
const MAX_TOPIC = 400;
const MAX_BODY = 2_000;
const MAX_TURNS = 500;

function clampRounds(value: number): number {
  return Math.min(GATHERING_MAX_ROUNDS, Math.max(GATHERING_MIN_ROUNDS, Math.floor(value)));
}

export class GatheringError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GatheringError";
  }
}

type GatheringRow = {
  id: string;
  companyId: string;
  place: GatheringPlace;
  topicMode: GatheringTopicMode;
  topic: string;
  hostKind: "human" | "employee";
  hostId: string;
  participantIdsJson: string;
  status: GatheringStatus;
  maxRounds: number;
  roundCount: number;
  outcomeJson: string | null;
  createdAt: string;
  updatedAt: string;
};

type TurnRow = {
  id: string;
  gatheringId: string;
  companyId: string;
  round: number;
  speakerKind: GatheringSpeakerKind;
  speakerId: string;
  speakerName: string;
  body: string;
  createdAt: string;
};

function parseOutcome(raw: string | null): GatheringOutcome | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<GatheringOutcome>;
    return {
      summary: String(parsed.summary || "").trim(),
      decisions: Array.isArray(parsed.decisions) ? parsed.decisions.filter((x) => typeof x === "string") : [],
      actionWorkIds: Array.isArray(parsed.actionWorkIds) ? parsed.actionWorkIds.map((x) => typeof x === "string" ? x : "") : [],
      agreements: Array.isArray(parsed.agreements)
        ? parsed.agreements.map((item) => String(item || "").trim()).filter(Boolean)
        : [],
      openQuestions: Array.isArray(parsed.openQuestions)
        ? parsed.openQuestions.map((item) => String(item || "").trim()).filter(Boolean)
        : [],
      suggestedActions: Array.isArray(parsed.suggestedActions)
        ? parsed.suggestedActions.map((item) => String(item || "").trim()).filter(Boolean)
        : [],
    };
  } catch {
    return null;
  }
}

function toGathering(row: GatheringRow): Gathering {
  return {
    id: row.id,
    companyId: row.companyId,
    place: row.place,
    topicMode: row.topicMode,
    topic: row.topic,
    hostKind: row.hostKind,
    hostId: row.hostId,
    participantIds: JSON.parse(row.participantIdsJson) as string[],
    status: row.status,
    maxRounds: row.maxRounds,
    roundCount: row.roundCount,
    outcome: parseOutcome(row.outcomeJson),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toTurn(row: TurnRow): GatheringTurn {
  return {
    id: row.id,
    gatheringId: row.gatheringId,
    companyId: row.companyId,
    round: row.round,
    speakerKind: row.speakerKind,
    speakerId: row.speakerId,
    speakerName: row.speakerName,
    body: row.body,
    createdAt: row.createdAt,
  };
}

const GATHERING_COLUMNS = `id, company_id AS companyId, place, topic_mode AS topicMode, topic,
  host_kind AS hostKind, host_id AS hostId, participant_ids_json AS participantIdsJson,
  status, max_rounds AS maxRounds, round_count AS roundCount, outcome_json AS outcomeJson,
  created_at AS createdAt, updated_at AS updatedAt`;

const TURN_COLUMNS = `id, gathering_id AS gatheringId, company_id AS companyId, round,
  speaker_kind AS speakerKind, speaker_id AS speakerId, speaker_name AS speakerName,
  body, created_at AS createdAt`;

/** Shared-room multi-employee discussion. Talk only — no workspace runs. */
export class GatheringService {
  constructor(
    private readonly db: Database.Database,
    private readonly clock: Clock,
  ) {}

  list(companyId: string, limit = 40): Gathering[] {
    const rows = this.db
      .prepare(
        `SELECT ${GATHERING_COLUMNS} FROM company_gatherings
         WHERE company_id = ? ORDER BY updated_at DESC, rowid DESC LIMIT ?`,
      )
      .all(companyId, limit) as GatheringRow[];
    return rows.map(toGathering);
  }

  get(companyId: string, gatheringId: string): Gathering {
    const row = this.db
      .prepare(`SELECT ${GATHERING_COLUMNS} FROM company_gatherings WHERE id = ? AND company_id = ?`)
      .get(gatheringId, companyId) as GatheringRow | undefined;
    if (!row) throw new GatheringError("gathering not found");
    return toGathering(row);
  }

  turns(companyId: string, gatheringId: string, limit = MAX_TURNS): GatheringTurn[] {
    this.get(companyId, gatheringId);
    const rows = this.db
      .prepare(
        `SELECT ${TURN_COLUMNS} FROM company_gathering_turns
         WHERE gathering_id = ? AND company_id = ?
         ORDER BY round DESC, created_at DESC, rowid DESC LIMIT ?`,
      )
      .all(gatheringId, companyId, limit) as TurnRow[];
    return rows.reverse().map(toTurn);
  }

  create(input: {
    companyId: string;
    place: GatheringPlace;
    topicMode: GatheringTopicMode;
    topic: string;
    hostKind: "human" | "employee";
    hostId: string;
    participantIds: string[];
    maxRounds?: number;
  }): Gathering {
    if (input.place !== "meeting_room" && input.place !== "tea_room") {
      throw new GatheringError("place must be meeting_room or tea_room");
    }
    if (input.topicMode !== "fixed" && input.topicMode !== "open") {
      throw new GatheringError("topicMode must be fixed or open");
    }
    const topic = String(input.topic || "").trim();
    if (!topic || topic.length > MAX_TOPIC) {
      throw new GatheringError(`topic must be 1-${MAX_TOPIC} characters`);
    }
    const unique = [...new Set(input.participantIds.map((id) => String(id || "").trim()).filter(Boolean))];
    if (unique.length < MIN_PARTICIPANTS) {
      throw new GatheringError(`pick at least ${MIN_PARTICIPANTS} participants`);
    }
    for (const employeeId of unique) {
      const active = this.db
        .prepare(
          `SELECT 1 AS ok FROM company_employments
           WHERE company_id = ? AND employee_id = ? AND status = 'active' LIMIT 1`,
        )
        .get(input.companyId, employeeId);
      if (!active) throw new GatheringError(`participant not active: ${employeeId}`);
    }
    if (input.hostKind === "employee" && !unique.includes(input.hostId)) {
      throw new GatheringError("host must be among participants");
    }
    if (input.hostKind === "human" && !String(input.hostId || "").trim()) {
      throw new GatheringError("host id required");
    }
    const placeMeta = GATHERING_PLACES[input.place];
    const maxRounds = clampRounds(Number(input.maxRounds) || placeMeta.maxRounds);
    const now = this.clock.now();
    const id = newCompanyId("gathering");
    this.db
      .prepare(
        `INSERT INTO company_gatherings
          (id, company_id, place, topic_mode, topic, host_kind, host_id, participant_ids_json,
           status, max_rounds, round_count, outcome_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'live', ?, 0, NULL, ?, ?)`,
      )
      .run(
        id,
        input.companyId,
        input.place,
        input.topicMode,
        topic,
        input.hostKind,
        input.hostId,
        JSON.stringify(unique),
        maxRounds,
        now,
        now,
      );
    const placeLabel = placeMeta.label;
    const openLine =
      input.topicMode === "open"
        ? `${placeLabel}开始。今天没有固定议题，先从「${topic}」聊起，大家随意接话就行。`
        : input.place === "meeting_room"
          ? `${placeLabel}开始。今天的议题是：${topic}。请结合岗位依次发言，把分歧和结论说清楚。`
          : `${placeLabel}开始。今天想聊：${topic}。轮流说说看法，互相接话。`;
    this.addTurn({
      companyId: input.companyId,
      gatheringId: id,
      speakerKind: "system",
      speakerId: "system",
      speakerName: "会场",
      body: openLine,
      bumpRound: false,
    });
    return this.get(input.companyId, id);
  }

  addTurn(input: {
    companyId: string;
    gatheringId: string;
    speakerKind: GatheringSpeakerKind;
    speakerId: string;
    speakerName: string;
    body: string;
    bumpRound?: boolean;
  }): GatheringTurn {
    const gathering = this.get(input.companyId, input.gatheringId);
    if (gathering.status === "done") throw new GatheringError("gathering is done");
    if (gathering.status === "paused" && input.speakerKind !== "human" && input.speakerKind !== "system") {
      throw new GatheringError("gathering is paused");
    }
    const body = String(input.body || "").trim();
    if (!body) throw new GatheringError("turn body is empty");
    if (body.length > MAX_BODY) throw new GatheringError(`turn exceeds ${MAX_BODY} characters`);
    const bump = input.bumpRound !== false && input.speakerKind !== "system";
    const nextRound = bump ? gathering.roundCount + 1 : gathering.roundCount;
    if (bump && nextRound > gathering.maxRounds) {
      throw new GatheringError("max rounds reached");
    }
    const now = this.clock.now();
    const id = newCompanyId("gturn");
    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO company_gathering_turns
            (id, gathering_id, company_id, round, speaker_kind, speaker_id, speaker_name, body, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.gatheringId,
          input.companyId,
          nextRound,
          input.speakerKind,
          input.speakerId,
          String(input.speakerName || "").trim() || input.speakerId,
          body,
          now,
        );
      this.db
        .prepare(
          `UPDATE company_gatherings SET round_count = ?, updated_at = ?,
             status = CASE WHEN status = 'paused' AND ? = 1 THEN 'live' ELSE status END
           WHERE id = ? AND company_id = ?`,
        )
        .run(nextRound, now, bump ? 1 : 0, input.gatheringId, input.companyId);
    })();
    return toTurn(
      this.db
        .prepare(`SELECT ${TURN_COLUMNS} FROM company_gathering_turns WHERE id = ?`)
        .get(id) as TurnRow,
    );
  }

  setStatus(companyId: string, gatheringId: string, status: GatheringStatus): Gathering {
    if (status !== "live" && status !== "paused" && status !== "done") {
      throw new GatheringError("invalid status");
    }
    this.get(companyId, gatheringId);
    this.db
      .prepare(`UPDATE company_gatherings SET status = ?, updated_at = ? WHERE id = ? AND company_id = ?`)
      .run(status, this.clock.now(), gatheringId, companyId);
    return this.get(companyId, gatheringId);
  }

  addRounds(companyId: string, gatheringId: string, extra: number): Gathering {
    const gathering = this.get(companyId, gatheringId);
    if (gathering.status === "done") throw new GatheringError("gathering is done");
    const add = Math.floor(Number(extra));
    if (!Number.isFinite(add) || add < 1) throw new GatheringError("extra rounds must be at least 1");
    const maxRounds = clampRounds(Math.max(gathering.maxRounds, gathering.roundCount) + add);
    if (maxRounds <= gathering.maxRounds) {
      throw new GatheringError(`max rounds is already ${GATHERING_MAX_ROUNDS}`);
    }
    this.db
      .prepare(`UPDATE company_gatherings SET max_rounds = ?, updated_at = ? WHERE id = ? AND company_id = ?`)
      .run(maxRounds, this.clock.now(), gatheringId, companyId);
    return this.get(companyId, gatheringId);
  }

  setOutcome(companyId: string, gatheringId: string, outcome: GatheringOutcome): Gathering {
    this.get(companyId, gatheringId);
    const cleaned: GatheringOutcome = {
      summary: String(outcome.summary || "").trim().slice(0, 2_000),
      decisions: (outcome.decisions || []).map((x) => x.trim().slice(0, 500)).filter(Boolean).slice(0, 12),
      actionWorkIds: (outcome.actionWorkIds || []).slice(0, 12),
      agreements: (outcome.agreements || []).map((item) => String(item || "").trim()).filter(Boolean).slice(0, 12),
      openQuestions: (outcome.openQuestions || []).map((item) => String(item || "").trim()).filter(Boolean).slice(0, 12),
      suggestedActions: (outcome.suggestedActions || [])
        .map((item) => String(item || "").trim())
        .filter(Boolean)
        .slice(0, 12),
    };
    if (!cleaned.summary) throw new GatheringError("outcome summary required");
    this.db
      .prepare(
        `UPDATE company_gatherings
         SET outcome_json = ?, status = 'done', updated_at = ?
         WHERE id = ? AND company_id = ?`,
      )
      .run(JSON.stringify(cleaned), this.clock.now(), gatheringId, companyId);
    return this.get(companyId, gatheringId);
  }
}

/** Domain cues used to judge “和自己强相关”. */
const ROLE_TOPIC_CUES: Array<{ match: RegExp; cues: string[] }> = [
  { match: /产品|需求|助理/, cues: ["产品", "需求", "用户", "优先级", "排期", "验收标准", "功能", "版本", "v1", "范围"] },
  { match: /研发|工程|开发|前端|后端|执行/, cues: ["工程", "研发", "开发", "接口", "实现", "代码", "技术方案", "性能", "重构", "联调", "前端", "后端"] },
  { match: /质量|测试|审查/, cues: ["质量", "测试", "验收", "回归", "缺陷", "用例", "门禁", "假绿", "断言"] },
  { match: /设计|还原|视觉|交互/, cues: ["设计", "交互", "视觉", "稿", "样式", "体验", "高保真", "组件"] },
  { match: /市场|调研|增长|运营/, cues: ["市场", "调研", "增长", "运营", "投放", "转化", "竞品", "渠道"] },
  { match: /支持|客服|客户/, cues: ["客户", "支持", "客服", "工单", "反馈", "投诉"] },
  { match: /财务|合规|法务/, cues: ["财务", "合规", "法务", "合同", "预算", "成本", "风险"] },
  { match: /视频|内容|制作/, cues: ["视频", "内容", "脚本", "剪辑", "成片", "发布"] },
  { match: /总裁|助理|幕僚/, cues: ["对齐", "纪要", "决策", "拍板", "跨部门", "推进"] },
];

export function gatheringTopicRelevance(text: string, title: string): number {
  const body = String(text || "");
  const job = String(title || "");
  if (!body.trim() || !job.trim()) return 0;
  let best = 0;
  for (const row of ROLE_TOPIC_CUES) {
    if (!row.match.test(job)) continue;
    const hits = row.cues.filter((cue) => body.includes(cue)).length;
    if (!hits) continue;
    best = Math.max(best, Math.min(1, hits / 3));
  }
  // Soft fallback: title tokens appearing in the message.
  const tokens = job.split(/[\s·/、，,]+/).map((t) => t.trim()).filter((t) => t.length >= 2);
  const tokenHits = tokens.filter((token) => body.includes(token)).length;
  if (tokenHits) best = Math.max(best, Math.min(0.6, tokenHits * 0.3));
  return best;
}

export type GatheringSpeakerScore = {
  id: string;
  score: number;
  mention: number;
  relevance: number;
  fairness: number;
  recencyPenalty: number;
};

/**
 * Score who should speak next:
 * - @点名权重最高
 * - 上轮内容和岗位强相关加分
 * - 发言更少的同事加分（公平）
 * - 刚说过的人降权，避免乒乓
 */
export function scoreGatheringSpeakers(input: {
  participantIds: string[];
  nameById: Record<string, string>;
  titleById?: Record<string, string>;
  turns: Array<{ speakerKind: GatheringSpeakerKind; speakerId: string; body: string; round?: number }>;
  preferId?: string;
  excludeIds?: string[];
}): GatheringSpeakerScore[] {
  const excluded = new Set((input.excludeIds || []).filter(Boolean));
  const roster = input.participantIds.filter((id) => id && !excluded.has(id));
  if (!roster.length) return [];

  const employeeTurns = input.turns.filter((turn) => turn.speakerKind === "employee");
  const recentEmployeeIds = employeeTurns.slice(-2).map((turn) => turn.speakerId);
  const lastEmployeeId = recentEmployeeIds[recentEmployeeIds.length - 1];
  const spokeCount = new Map<string, number>();
  for (const id of input.participantIds) spokeCount.set(id, 0);
  for (const turn of employeeTurns) {
    spokeCount.set(turn.speakerId, (spokeCount.get(turn.speakerId) || 0) + 1);
  }
  const maxSpoke = Math.max(0, ...[...spokeCount.values()]);

  // Brief remarks (cut-ins, "no add") should not steer who is addressed next.
  const briefFlags = briefTurnFlags(input.turns);
  let lastBody = "";
  for (let i = input.turns.length - 1; i >= 0; i -= 1) {
    if (input.turns[i]!.speakerKind !== "system" && !briefFlags[i]) {
      lastBody = input.turns[i]!.body;
      break;
    }
  }

  const slots = input.turns.filter(
    (turn) =>
      turn.speakerKind === "employee"
      || (turn.speakerKind === "system" && input.participantIds.includes(turn.speakerId)),
  );
  const lastSlot = [...slots].reverse()[0]?.speakerId;
  const full = input.participantIds.filter(Boolean);
  const idx = lastSlot ? full.indexOf(lastSlot) : -1;

  return roster.map((id, rosterIndex) => {
    const name = input.nameById[id] || id;
    const title = input.titleById?.[id] || "";
    const mentionRaw = Boolean(lastBody.includes(`@${name}`));
    // Fresh @ beats ping-pong; recent speakers only keep a weak mention pull.
    const mention = mentionRaw
      ? (recentEmployeeIds.includes(id) ? 35 : 100)
      : 0;
    const relevance = Math.round(gatheringTopicRelevance(lastBody, title) * 45);
    const myCount = spokeCount.get(id) || 0;
    const fairness = Math.round(((maxSpoke - myCount) / Math.max(1, maxSpoke)) * 30);
    let recencyPenalty = 0;
    if (id === lastEmployeeId) recencyPenalty = 60;
    else if (recentEmployeeIds.includes(id)) recencyPenalty = 25;
    // PreferId is an explicit host nudge.
    const prefer = input.preferId === id ? 120 : 0;
    // Tiny stable bias: round-robin distance after last slot.
    const distance = idx >= 0
      ? (full.indexOf(id) - idx - 1 + full.length) % Math.max(1, full.length)
      : rosterIndex;
    const orderBias = Math.max(0, 8 - distance);
    const score = prefer + mention + relevance + fairness + orderBias - recencyPenalty;
    return { id, score, mention, relevance, fairness, recencyPenalty };
  }).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
}

export function pickNextGatheringSpeaker(input: {
  participantIds: string[];
  nameById: Record<string, string>;
  titleById?: Record<string, string>;
  turns: Array<{ speakerKind: GatheringSpeakerKind; speakerId: string; body: string; round?: number }>;
  preferId?: string;
  excludeIds?: string[];
}): string | null {
  const ranked = scoreGatheringSpeakers(input);
  return ranked[0]?.id ?? null;
}

type TurnLike = { speakerKind: GatheringSpeakerKind; speakerId: string; body: string; round?: number };

/**
 * A "brief" turn is a short remark (interjection, nod, "no add") that did not
 * advance the round counter: it carries the same round as the turn before it.
 */
export function briefTurnFlags(turns: Array<Pick<TurnLike, "speakerKind" | "round">>): boolean[] {
  let prevRound: number | null = null;
  return turns.map((turn) => {
    if (turn.speakerKind === "system") return false;
    const brief = turn.speakerKind === "employee" && prevRound !== null && turn.round === prevRound;
    prevRound = turn.round ?? prevRound;
    return brief;
  });
}

/** How many of the latest non-system turns in a row were brief remarks. */
export function trailingBriefCount(turns: Array<Pick<TurnLike, "speakerKind" | "round">>): number {
  const flags = briefTurnFlags(turns);
  let count = 0;
  for (let i = turns.length - 1; i >= 0; i -= 1) {
    if (turns[i]!.speakerKind === "system") continue;
    if (!flags[i]) break;
    count += 1;
  }
  return count;
}

const INTERJECT_MIN_BODY = 60;
const INTERJECT_COOLDOWN = 3;
const INTERJECT_RELEVANCE = 30;

/**
 * Someone who is not about to speak but may cut in with one short line.
 * - Cooldown: nobody cuts in if a brief remark landed in the last few turns.
 * - Needs a substantive last message, and never the last speaker or the next one.
 * - Meeting room (fixed topic): only a colleague whose job is strongly tied to what was said.
 * - Casual chat: the quietest colleague chips in about every third round.
 */
export function pickGatheringInterjector(input: {
  participantIds: string[];
  nameById: Record<string, string>;
  titleById?: Record<string, string>;
  turns: TurnLike[];
  nextSpeakerId?: string | null;
  casual: boolean;
  roundCount: number;
}): string | null {
  const spoken = input.turns.filter((turn) => turn.speakerKind !== "system");
  const last = spoken[spoken.length - 1];
  if (!last || last.body.length < INTERJECT_MIN_BODY) return null;
  const flags = briefTurnFlags(input.turns);
  const spokenFlags = input.turns
    .map((turn, i) => ({ turn, brief: flags[i] }))
    .filter((entry) => entry.turn.speakerKind !== "system");
  if (spokenFlags.slice(-INTERJECT_COOLDOWN).some((entry) => entry.brief)) return null;

  const lastEmployeeId = [...spoken].reverse().find((turn) => turn.speakerKind === "employee")?.speakerId;
  const candidates = input.participantIds.filter((id) => {
    if (!id || id === input.nextSpeakerId || id === lastEmployeeId) return false;
    const name = input.nameById[id] || id;
    return !last.body.includes(`@${name}`);
  });
  if (!candidates.length) return null;

  const counts = new Map<string, number>(input.participantIds.map((id) => [id, 0]));
  for (const turn of spoken) {
    if (turn.speakerKind === "employee") counts.set(turn.speakerId, (counts.get(turn.speakerId) || 0) + 1);
  }

  if (input.casual) {
    if (input.roundCount % 3 !== 2) return null;
    return [...candidates].sort((a, b) => (counts.get(a) || 0) - (counts.get(b) || 0) || a.localeCompare(b))[0] ?? null;
  }
  const ranked = candidates
    .map((id) => ({ id, relevance: Math.round(gatheringTopicRelevance(last.body, input.titleById?.[id] || "") * 45) }))
    .filter((entry) => entry.relevance >= INTERJECT_RELEVANCE)
    .sort((a, b) => b.relevance - a.relevance || (counts.get(a.id) || 0) - (counts.get(b.id) || 0) || a.id.localeCompare(b.id));
  return ranked[0]?.id ?? null;
}
