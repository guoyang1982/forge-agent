import {
  GATHERING_MAX_ROUNDS,
  GATHERING_PLACES,
  GatheringError,
  GatheringService,
  briefTurnFlags,
  pickGatheringInterjector,
  pickNextGatheringSpeaker,
  personaPromptBlock,
  trailingBriefCount,
  type Gathering,
  type GatheringOutcome,
  type GatheringPlace,
  type GatheringTopicMode,
  type GatheringTurn,
} from "@forge/company-domain";
import { DAEMON_COMPANY_METHODS, rpcFault } from "@forge/protocol";
import { RpcFaultError } from "../host/router.js";
import type { ForgeDaemonContext } from "./context.js";

type Params = Record<string, unknown>;

type EmployeeCapability = {
  role?: string;
  skills?: string[];
  systemPrompt?: string;
  modelProfileId?: string;
};

export type GatheringModuleDeps = {
  createDraft: (input: {
    companyId: string; projectId: string; ownerId: string; title: string; problem: string; expectedOutcome: string;
  }) => string;
  generateDraft: (prompt: string, modelProfileId?: string) => Promise<string>;
  employeeCapability: (
    employee: {
      id?: string;
      companyId?: string;
      displayName?: string;
      positionId?: string;
      profile?: unknown;
    } | null | undefined,
  ) => Promise<EmployeeCapability>;
};

type Register = (method: string, handler: (params: Params) => unknown) => void;

const HUMAN_HOST = "ceo";
const MAX_TICK_BATCH = 5;

function gatherings(context: ForgeDaemonContext): GatheringService {
  return new GatheringService(context.store.db, { now: () => new Date().toISOString() });
}

function companyIdParam(params: Params): string {
  const value = params.companyId;
  if (typeof value !== "string" || !value.trim()) {
    throw new RpcFaultError(rpcFault("INVALID_REQUEST", "companyId is required"));
  }
  return value.trim();
}

function stringParam(params: Params, name: string): string {
  const value = params[name];
  if (typeof value !== "string" || !value.trim()) {
    throw new RpcFaultError(rpcFault("INVALID_REQUEST", `${name} is required`));
  }
  return value.trim();
}

function optionalStringParam(params: Params, name: string): string | undefined {
  const value = params[name];
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string") {
    throw new RpcFaultError(rpcFault("INVALID_REQUEST", `${name} must be a string`));
  }
  return value.trim();
}

function placeParam(params: Params): GatheringPlace {
  const place = stringParam(params, "place");
  if (place !== "meeting_room" && place !== "tea_room") {
    throw new RpcFaultError(rpcFault("INVALID_REQUEST", "place must be meeting_room or tea_room"));
  }
  return place;
}

function topicModeParam(params: Params): GatheringTopicMode {
  const mode = stringParam(params, "topicMode");
  if (mode !== "fixed" && mode !== "open") {
    throw new RpcFaultError(rpcFault("INVALID_REQUEST", "topicMode must be fixed or open"));
  }
  return mode;
}

function participantIdsParam(params: Params): string[] {
  const raw = params.participantIds;
  if (!Array.isArray(raw)) {
    throw new RpcFaultError(rpcFault("INVALID_REQUEST", "participantIds must be an array"));
  }
  return raw.map((id) => String(id || "").trim()).filter(Boolean);
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function wrapGatheringError(error: unknown): never {
  if (error instanceof GatheringError) {
    throw new RpcFaultError(rpcFault("INVALID_REQUEST", error.message));
  }
  throw error;
}

function employeeNames(
  context: ForgeDaemonContext,
  companyId: string,
  participantIds: string[],
): Record<string, string> {
  const tree = context.company.org.tree(companyId);
  const map: Record<string, string> = {};
  for (const id of participantIds) {
    const employee = tree.employees.find((entry) => entry.id === id);
    map[id] = employee?.displayName || id;
  }
  return map;
}

function employeeTitles(
  context: ForgeDaemonContext,
  companyId: string,
  participantIds: string[],
): Record<string, string> {
  const tree = context.company.org.tree(companyId);
  const map: Record<string, string> = {};
  for (const id of participantIds) {
    map[id] = employeeTitle(context, companyId, id);
  }
  return map;
}

function employeeTitle(
  context: ForgeDaemonContext,
  companyId: string,
  employeeId: string,
): string {
  const tree = context.company.org.tree(companyId);
  const employee = tree.employees.find((entry) => entry.id === employeeId);
  const position = tree.positions.find((entry) => entry.id === employee?.positionId);
  return position?.title || "员工";
}

function transcriptLines(turns: GatheringTurn[], limit = 40): string[] {
  return turns.slice(-limit).map((turn) => {
    const tag =
      turn.speakerKind === "system"
        ? "会场"
        : turn.speakerKind === "human"
          ? "主持人"
          : turn.speakerName;
    return `${tag}：${turn.body}`;
  });
}

function view(gathering: Gathering, turns: GatheringTurn[]) {
  const place = GATHERING_PLACES[gathering.place];
  return {
    gathering: {
      ...gathering,
      placeLabel: place.label,
      placeTone: place.tone,
    },
    turns,
  };
}

async function speakAsEmployee(
  context: ForgeDaemonContext,
  deps: GatheringModuleDeps,
  gathering: Gathering,
  turns: GatheringTurn[],
  employeeId: string,
  options: { allowPass?: boolean } = {},
): Promise<GatheringTurn> {
  const tree = context.company.org.tree(gathering.companyId);
  const employee = tree.employees.find((entry) => entry.id === employeeId);
  if (!employee || employee.status !== "active") {
    throw new RpcFaultError(rpcFault("INVALID_REQUEST", "speaker is not an active employee"));
  }
  if (!gathering.participantIds.includes(employeeId)) {
    throw new RpcFaultError(rpcFault("INVALID_REQUEST", "speaker is not in this gathering"));
  }
  const capability = await deps.employeeCapability(employee);
  const title = employeeTitle(context, gathering.companyId, employeeId);
  const place = GATHERING_PLACES[gathering.place];
  // Formal when meeting room + fixed topic (e.g. 需求对齐); casual for tea room / open chat.
  const formal = gathering.place === "meeting_room" && gathering.topicMode === "fixed";
  const casual = !formal;
  const others = gathering.participantIds
    .filter((id) => id !== employeeId)
    .map((id) => {
      const peer = tree.employees.find((entry) => entry.id === id);
      const peerTitle = employeeTitle(context, gathering.companyId, id);
      return `${peer?.displayName || id}（${peerTitle}）`;
    });
  const flags = briefTurnFlags(turns);
  const lastIndex = (() => {
    for (let i = turns.length - 1; i >= 0; i -= 1) {
      if (turns[i]!.speakerKind !== "system" && !flags[i]) return i;
    }
    return -1;
  })();
  const lastHumanOrPeer = lastIndex >= 0 ? turns[lastIndex] : undefined;
  const cutIns = turns
    .slice(lastIndex + 1)
    .filter((turn, i) => turn.speakerKind !== "system" && flags[lastIndex + 1 + i] && turn.speakerId !== employeeId);
  const prompt = [
    `你是「${employee.displayName}」，岗位：${title}。现在请在${place.label}中发言。`,
    `氛围：${place.tone}`,
    ...(personaPromptBlock(employee.persona) ? [personaPromptBlock(employee.persona)] : []),
    gathering.topicMode === "open"
      ? `开场钩子：${gathering.topic}（没有固定议题，顺着聊就行）`
      : `议题：${gathering.topic}`,
    `在场：${others.join("、") || "（就你）"}`,
    ...(formal && capability.role ? [`人才包角色：${capability.role}`] : []),
    ...(formal && capability.skills?.length ? [`技能：${capability.skills.slice(0, 8).join("、")}`] : []),
    ...(formal && capability.systemPrompt
      ? ["", "## 岗位要求（参考，用自己的话讲，别照念）", clip(capability.systemPrompt, 1_200)]
      : []),
    "",
    "## 会场记录",
    ...transcriptLines(turns, 36),
    "",
    "## 你这一轮怎么说",
    lastHumanOrPeer
      ? `先回应「${lastHumanOrPeer.speakerName}」刚说的内容，再给出你的看法。${
        cutIns.length
          ? `中途${cutIns.map((turn) => `${turn.speakerName}插了一句「${clip(turn.body, 60)}」`).join("，")}，顺带自然地接一下。`
          : ""
      }`
      : formal
        ? "你先开口，用一两句点明议题里最该先对齐的点。"
        : "你先开口，随便抛个真实的感受或近况。",
    formal
      ? [
        "语气稍正式、清楚：像当面讨论需求/方案，可以说「我倾向…」「风险在…」「建议下一步…」。",
        "仍要口语对答，不要念稿，不要「综上所述 / 以下几个方面 / 作为XXX我认为」这种排比汇报。",
        "尽量落到可执行点：范围、验收、依赖、风险或谁来接；三四句到一小段即可。",
      ].join("\n")
      : [
        "用口语中文，像真人闲聊：可以说半句话、打岔、吐槽、附和。",
        "不要开会腔，不要「综上所述 / 以下几个方面 / 作为XXX我认为」。",
        "2～4 句就够；可以偏生活，也可以带一点工作吐槽。",
      ].join("\n"),
    "不要复述整段会场记录，不要旁白，不要列大提纲。",
    "需要别人接着谈时，自然地 @一位同事；优先点发言少、又跟眼前这话相关的人，别两个人来回互@。",
    "不要声称已经改好代码、文档或办完了工作。",
    `这是第 ${gathering.roundCount + 1}/${gathering.maxRounds} 轮。`,
    ...(options.allowPass
      ? [`如果这时候你确实没有要补充的，只回一行：${PASS_MARK}加一小句反应（例如「${PASS_MARK}点点头，没补充」「${PASS_MARK}同意前面说的」），不要硬凑一段。有想说的就正常说。`]
      : []),
  ].join("\n");
  const text = (await deps.generateDraft(prompt, capability.modelProfileId)).trim();
  if (!text) throw new RpcFaultError(rpcFault("INTERNAL_ERROR", "empty gathering reply"));
  if (options.allowPass && text.startsWith(PASS_MARK)) {
    const remark = text.slice(PASS_MARK.length).replace(/^[：:\s]+/, "").trim();
    return gatherings(context).addTurn({
      companyId: gathering.companyId,
      gatheringId: gathering.id,
      speakerKind: "employee",
      speakerId: employeeId,
      speakerName: employee.displayName,
      body: clip(remark || "（点点头，没补充）", 80),
      bumpRound: false,
    });
  }
  return gatherings(context).addTurn({
    companyId: gathering.companyId,
    gatheringId: gathering.id,
    speakerKind: "employee",
    speakerId: employeeId,
    speakerName: employee.displayName,
    body: clip(text, casual ? 420 : 800),
  });
}

const PASS_MARK = "【略】";
/** After this many brief remarks in a row, the next speaker must say something real. */
const MAX_BRIEF_STREAK = 2;

/**
 * One short cut-in from someone who is not next to speak. Returns null when the
 * model has nothing to add (or fails): an interjection never blocks the room.
 */
async function interjectAsEmployee(
  context: ForgeDaemonContext,
  deps: GatheringModuleDeps,
  gathering: Gathering,
  turns: GatheringTurn[],
  employeeId: string,
): Promise<GatheringTurn | null> {
  const tree = context.company.org.tree(gathering.companyId);
  const employee = tree.employees.find((entry) => entry.id === employeeId);
  if (!employee || employee.status !== "active") return null;
  const title = employeeTitle(context, gathering.companyId, employeeId);
  const place = GATHERING_PLACES[gathering.place];
  const persona = personaPromptBlock(employee.persona);
  const prompt = [
    `你是「${employee.displayName}」，岗位：${title}。你正在${place.label}中听大家发言。`,
    ...(persona ? [persona] : []),
    gathering.topicMode === "open" ? `开场钩子：${gathering.topic}` : `议题：${gathering.topic}`,
    "",
    "## 会场记录",
    ...transcriptLines(turns, 12),
    "",
    "## 现在",
    "上一位刚说完，下一位还没开口。你可以忍不住插一句：打断、补一个关键点、纠正一个错处、或者附和一下都行。",
    "要求：一句话，不超过 40 字，口语，不要 @人，不要开场白，不要复述别人的话。",
    `如果你其实没什么好插的，只回「${PASS_MARK}」两个字，别硬凑。`,
  ].join("\n");
  try {
    const text = (await deps.generateDraft(prompt, (await deps.employeeCapability(employee)).modelProfileId)).trim();
    if (!text || text.startsWith(PASS_MARK)) return null;
    return gatherings(context).addTurn({
      companyId: gathering.companyId,
      gatheringId: gathering.id,
      speakerKind: "employee",
      speakerId: employeeId,
      speakerName: employee.displayName,
      body: clip(text, 120),
      bumpRound: false,
    });
  } catch {
    return null;
  }
}

// Providers sometimes emit a structured action despite the requested string array.
function minuteLines(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((entry) => {
    if (typeof entry === "string") return entry.trim();
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return "";
    return Object.entries(entry)
      .filter(([, v]) => typeof v === "string" && v.trim())
      .map(([key, v]) => `${key}：${String(v).trim()}`).join("；");
  }).filter(Boolean).slice(0, 12).map((line) => line.slice(0, 2000));
}

function parseOutcomeJson(raw: string): GatheringOutcome | null {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenced?.[1] || raw).trim();
  try {
    const parsed = JSON.parse(candidate) as Partial<GatheringOutcome>;
    const summary = typeof parsed.summary === "string" ? parsed.summary.trim() : "";
    if (!summary) return null;
    return {
      summary,
      decisions: minuteLines(parsed.decisions),
      agreements: minuteLines(parsed.agreements),
      openQuestions: minuteLines(parsed.openQuestions),
      suggestedActions: minuteLines(parsed.suggestedActions),
    };
  } catch {
    return null;
  }
}

async function concludeGathering(
  context: ForgeDaemonContext,
  deps: GatheringModuleDeps,
  gathering: Gathering,
  turns: GatheringTurn[],
): Promise<Gathering> {
  const place = GATHERING_PLACES[gathering.place];
  const prompt = [
    "你是数字公司的会场书记。请根据共享会场记录整理结论。",
    `会议类型：${place.label}`,
    `主题：${gathering.topic}`,
    "",
    "## 会场记录",
    ...transcriptLines(turns, 60),
    "",
    "只将会议明确通过的决定列入 decisions，未表决的提议放入 openQuestions，普通共识放入 agreements。不要编造决定、负责人或期限。",
    "suggestedActions 每条是一项独立可执行的待办，包含明确的交付物。没有内容的字段使用空数组。",
    "数组元素必须是纯文本字符串，不能是对象。只输出一个 JSON 对象，不要其它文字：",
    '{"summary":"一段话总结","decisions":["已确认决策"],"agreements":["共识"],"openQuestions":["未决"],"suggestedActions":["可执行建议"]}',
  ].join("\n");
  let outcome: GatheringOutcome | null = null;
  try {
    const draft = await deps.generateDraft(prompt);
    outcome = parseOutcomeJson(draft);
  } catch {
    outcome = null;
  }
  if (!outcome) {
    const lastEmployee = [...turns].reverse().find((turn) => turn.speakerKind === "employee");
    outcome = {
      summary: lastEmployee
        ? `讨论暂告一段落。最后发言：${lastEmployee.speakerName}说「${clip(lastEmployee.body, 120)}」。`
        : `「${gathering.topic}」讨论已结束，尚未形成明确共识。`,
      agreements: [],
      openQuestions: gathering.topicMode === "open" ? ["是否需要明确议题后再召开正式会议？"] : [],
      suggestedActions: [],
    };
  }
  // Another stop request may have saved minutes and linked drafts while the model ran.
  const service = gatherings(context);
  const current = service.get(gathering.companyId, gathering.id);
  return current.outcome ? current : service.setOutcome(gathering.companyId, gathering.id, outcome);
}

/** Soft-fail model errors so the room can pass the mic. */
function speakSkipHint(error: unknown): string | null {
  const message = error instanceof Error ? error.message : String(error);
  if (/余额不足|Insufficient Balance|\b402\b/i.test(message)) {
    return "模型余额不足，先休息一下";
  }
  if (/abort|timeout|超时/i.test(message)) return "响应超时，先跳过";
  if (/rate limit|\b429\b|繁忙|quota|配额/i.test(message)) return "模型正忙，先休息一下";
  if (/empty gathering reply/i.test(message)) return "这轮没组织好词，先跳过";
  if (/DaemonRpcError|模型|API|provider|LLM|forge model/i.test(message)) {
    return "暂时发不出言，先休息一下";
  }
  return null;
}

async function tickOnce(
  context: ForgeDaemonContext,
  deps: GatheringModuleDeps,
  companyId: string,
  gatheringId: string,
  preferId?: string,
): Promise<{ gathering: Gathering; turns: GatheringTurn[]; turn: GatheringTurn; spoke: boolean }> {
  const service = gatherings(context);
  let gathering = service.get(companyId, gatheringId);
  if (gathering.status === "done") {
    throw new RpcFaultError(rpcFault("INVALID_REQUEST", "gathering is done"));
  }
  if (gathering.status === "paused") {
    gathering = service.setStatus(companyId, gatheringId, "live");
  }
  if (gathering.roundCount >= gathering.maxRounds) {
    const turns = service.turns(companyId, gatheringId);
    // Soft stop: do not surprise-summarize; host can click 结束会议并生成纪要.
    if (gathering.status === "live") {
      const note = service.addTurn({
        companyId,
        gatheringId,
        speakerKind: "system",
        speakerId: "system",
        speakerName: "会场",
        body: `会议已暂停，已完成 ${gathering.maxRounds} 轮。${gathering.maxRounds < GATHERING_MAX_ROUNDS ? "可选择「延长会议」继续讨论，或" : "请选择"}「结束会议并生成纪要」。`,
        bumpRound: false,
      });
      gathering = service.setStatus(companyId, gatheringId, "paused");
      return {
        gathering,
        turns: service.turns(companyId, gatheringId),
        turn: note,
        spoke: false,
      };
    }
    return {
      gathering,
      turns,
      turn: turns[turns.length - 1]!,
      spoke: false,
    };
  }

  const skipped = new Set<string>();
  let want = preferId;
  let lastSkip: GatheringTurn | null = null;

  while (skipped.size < gathering.participantIds.length) {
    let turns = service.turns(companyId, gatheringId);
    gathering = service.get(companyId, gatheringId);
    const nameById = employeeNames(context, companyId, gathering.participantIds);
    const titleById = employeeTitles(context, companyId, gathering.participantIds);
    const speakerId = pickNextGatheringSpeaker({
      participantIds: gathering.participantIds,
      nameById,
      titleById,
      turns,
      preferId: want,
      excludeIds: [...skipped],
    });
    const hostNudged = Boolean(want);
    want = undefined;
    if (!speakerId) break;

    try {
      // A colleague may cut in with one short line before the next speaker.
      // Skipped when the host picked the speaker, or after a retry.
      if (!hostNudged && skipped.size === 0 && gathering.status === "live") {
        const interjectorId = pickGatheringInterjector({
          participantIds: gathering.participantIds,
          nameById,
          titleById,
          turns,
          nextSpeakerId: speakerId,
          casual: !(gathering.place === "meeting_room" && gathering.topicMode === "fixed"),
          roundCount: gathering.roundCount,
        });
        if (interjectorId) {
          const cut = await interjectAsEmployee(context, deps, gathering, turns, interjectorId);
          if (cut) turns = service.turns(companyId, gatheringId);
        }
      }
      const turn = await speakAsEmployee(context, deps, gathering, turns, speakerId, {
        allowPass: trailingBriefCount(turns) < MAX_BRIEF_STREAK,
      });
      gathering = service.get(companyId, gatheringId);
      let nextTurns = service.turns(companyId, gatheringId);
      if (gathering.roundCount >= gathering.maxRounds && gathering.status === "live") {
        const capNote = service.addTurn({
          companyId,
          gatheringId,
          speakerKind: "system",
          speakerId: "system",
          speakerName: "会场",
          body: `会议已暂停，已完成 ${gathering.maxRounds} 轮。${gathering.maxRounds < GATHERING_MAX_ROUNDS ? "可选择「延长会议」继续讨论，或" : "请选择"}「结束会议并生成纪要」。`,
          bumpRound: false,
        });
        gathering = service.setStatus(companyId, gatheringId, "paused");
        nextTurns = service.turns(companyId, gatheringId);
        return { gathering, turns: nextTurns, turn: capNote, spoke: true };
      }
      return { gathering, turns: nextTurns, turn, spoke: true };
    } catch (error) {
      const hint = speakSkipHint(error);
      if (!hint) throw error;
      const name = nameById[speakerId] || speakerId;
      lastSkip = service.addTurn({
        companyId,
        gatheringId,
        speakerKind: "system",
        speakerId,
        speakerName: "会场",
        body: `${name}：${hint}，请下一位。`,
        bumpRound: false,
      });
      skipped.add(speakerId);
    }
  }

  gathering = service.get(companyId, gatheringId);
  const turns = service.turns(companyId, gatheringId);
  if (!lastSkip) {
    throw new RpcFaultError(rpcFault("INVALID_REQUEST", "no speaker available"));
  }
  return { gathering, turns, turn: lastSkip, spoke: false };
}

export function registerGatheringMethods(
  register: Register,
  context: ForgeDaemonContext,
  deps: GatheringModuleDeps,
): void {
  register(DAEMON_COMPANY_METHODS.GATHERINGS_LIST, (params) => {
    try {
      const companyId = companyIdParam(params);
      return { gatherings: gatherings(context).list(companyId) };
    } catch (error) {
      wrapGatheringError(error);
    }
  });

  register(DAEMON_COMPANY_METHODS.GATHERINGS_GET, (params) => {
    try {
      const companyId = companyIdParam(params);
      const gatheringId = stringParam(params, "gatheringId");
      const service = gatherings(context);
      return view(service.get(companyId, gatheringId), service.turns(companyId, gatheringId));
    } catch (error) {
      wrapGatheringError(error);
    }
  });

  register(DAEMON_COMPANY_METHODS.GATHERINGS_CREATE, (params) => {
    try {
      const companyId = companyIdParam(params);
      const hostEmployeeId = optionalStringParam(params, "hostEmployeeId");
      const gathering = gatherings(context).create({
        companyId,
        place: placeParam(params),
        topicMode: topicModeParam(params),
        topic: stringParam(params, "topic"),
        hostKind: hostEmployeeId ? "employee" : "human",
        hostId: hostEmployeeId || HUMAN_HOST,
        participantIds: participantIdsParam(params),
        maxRounds: typeof params.maxRounds === "number" ? params.maxRounds : undefined,
      });
      return view(gathering, gatherings(context).turns(companyId, gathering.id));
    } catch (error) {
      wrapGatheringError(error);
    }
  });

  register(DAEMON_COMPANY_METHODS.GATHERINGS_SAY, async (params) => {
    try {
      const companyId = companyIdParam(params);
      const gatheringId = stringParam(params, "gatheringId");
      const body = stringParam(params, "body");
      const autoTick = params.autoTick !== false;
      const service = gatherings(context);
      const gathering = service.get(companyId, gatheringId);
      if (gathering.status === "done") {
        throw new GatheringError("gathering is done");
      }
      const turn = service.addTurn({
        companyId,
        gatheringId,
        speakerKind: "human",
        speakerId: HUMAN_HOST,
        speakerName: "你",
        body: clip(body, 800),
      });
      if (!autoTick || gathering.roundCount >= gathering.maxRounds) {
        return view(service.get(companyId, gatheringId), service.turns(companyId, gatheringId));
      }
      const ticked = await tickOnce(context, deps, companyId, gatheringId);
      return { ...view(ticked.gathering, ticked.turns), humanTurn: turn, employeeTurn: ticked.turn };
    } catch (error) {
      wrapGatheringError(error);
    }
  });

  register(DAEMON_COMPANY_METHODS.GATHERINGS_TICK, async (params) => {
    try {
      const companyId = companyIdParam(params);
      const gatheringId = stringParam(params, "gatheringId");
      const count = Math.min(
        MAX_TICK_BATCH,
        Math.max(1, typeof params.count === "number" ? Math.floor(params.count) : 1),
      );
      const preferId = optionalStringParam(params, "speakerId");
      let last = await tickOnce(context, deps, companyId, gatheringId, preferId);
      const produced = [last.turn];
      let speeches = last.spoke ? 1 : 0;
      while (speeches < count) {
        if (last.gathering.status !== "live") break;
        if (last.gathering.roundCount >= last.gathering.maxRounds) break;
        if (!last.spoke && produced.length > 0) break;
        last = await tickOnce(context, deps, companyId, gatheringId);
        produced.push(last.turn);
        if (last.spoke) speeches += 1;
        else break;
      }
      return { ...view(last.gathering, last.turns), produced, speeches };
    } catch (error) {
      wrapGatheringError(error);
    }
  });

  register(DAEMON_COMPANY_METHODS.GATHERINGS_PAUSE, (params) => {
    try {
      const companyId = companyIdParam(params);
      const gatheringId = stringParam(params, "gatheringId");
      const gathering = gatherings(context).setStatus(companyId, gatheringId, "paused");
      return view(gathering, gatherings(context).turns(companyId, gatheringId));
    } catch (error) {
      wrapGatheringError(error);
    }
  });

  register(DAEMON_COMPANY_METHODS.GATHERINGS_RESUME, (params) => {
    try {
      const companyId = companyIdParam(params);
      const gatheringId = stringParam(params, "gatheringId");
      const gathering = gatherings(context).setStatus(companyId, gatheringId, "live");
      return view(gathering, gatherings(context).turns(companyId, gatheringId));
    } catch (error) {
      wrapGatheringError(error);
    }
  });

  register(DAEMON_COMPANY_METHODS.GATHERINGS_ADD_ROUNDS, (params) => {
    try {
      const companyId = companyIdParam(params);
      const gatheringId = stringParam(params, "gatheringId");
      const extra = typeof params.extra === "number" ? params.extra : 10;
      const gathering = gatherings(context).addRounds(companyId, gatheringId, extra);
      return view(gathering, gatherings(context).turns(companyId, gatheringId));
    } catch (error) {
      wrapGatheringError(error);
    }
  });

  register(DAEMON_COMPANY_METHODS.GATHERINGS_CREATE_WORK, (params) => {
    try {
      const companyId = companyIdParam(params);
      const gatheringId = stringParam(params, "gatheringId");
      const ownerId = stringParam(params, "ownerId");
      const index = params.actionIndex;
      if (typeof index !== "number" || !Number.isInteger(index) || index < 0) {
        throw new GatheringError("无效的会议行动项");
      }
      const db = context.store.db;
      const service = gatherings(context);
      return db.transaction(() => {
        const meeting = service.get(companyId, gatheringId);
        const outcome = meeting.outcome;
        const action = outcome?.suggestedActions[index];
        if (meeting.status !== "done" || !outcome || !action) {
          throw new GatheringError("未找到已结束会议的行动项");
        }
        if (!meeting.participantIds.includes(ownerId) || !db.prepare(
          "SELECT 1 FROM company_employments WHERE company_id = ? AND employee_id = ? AND status = 'active'",
        ).get(companyId, ownerId)) {
          throw new GatheringError("请选择在职的参会员工作为负责人");
        }
        const ids = outcome.suggestedActions.map((_, i) => outcome.actionWorkIds?.[i] || "");
        if (ids[index]) return { workItemId: ids[index] };
        const workItemId = deps.createDraft({
          companyId, projectId: stringParam(params, "projectId"), ownerId,
          title: clip(action, 80),
          problem: [`来源会议：${meeting.topic}（${meeting.id}）`, outcome.summary,
            ...(outcome.decisions || []).map((decision) => `会议决策：${decision}`)].join("\n").slice(0, 4000),
          expectedOutcome: action,
        });
        ids[index] = workItemId;
        service.setOutcome(companyId, gatheringId, { ...outcome, actionWorkIds: ids });
        return { workItemId };
      }).immediate();
    } catch (error) {
      wrapGatheringError(error);
    }
  });

  register(DAEMON_COMPANY_METHODS.GATHERINGS_STOP, async (params) => {
    try {
      const companyId = companyIdParam(params);
      const gatheringId = stringParam(params, "gatheringId");
      const service = gatherings(context);
      const gathering = service.get(companyId, gatheringId);
      if (gathering.status === "done" && gathering.outcome) {
        return view(gathering, service.turns(companyId, gatheringId));
      }
      const turns = service.turns(companyId, gatheringId);
      const done = await concludeGathering(context, deps, gathering, turns);
      return view(done, service.turns(companyId, gatheringId));
    } catch (error) {
      wrapGatheringError(error);
    }
  });
}
