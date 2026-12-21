/**
 * A digital employee's "person" layer: who they are (gender, character, voice, habits, a short
 * background and a quirk). It only shapes how they talk and work — never facts, permissions or
 * safety rules. Choice fields come from fixed lists so they can be injected into prompts safely;
 * the two free-text fields are single-line and length-capped.
 */
export type EmployeeGender = "male" | "female" | "unspecified";

export type EmployeePersona = {
  gender: EmployeeGender;
  /** 性格：最多 3 项 */
  traits: string[];
  /** 说话风格：单选 */
  voice: string;
  /** 做事习惯：最多 3 项 */
  habits: string[];
  /** 背景 / 一句话自我介绍 */
  bio: string;
  /** 口头禅或小爱好 */
  quirk: string;
};

export const PERSONA_OPTIONS = {
  genders: [
    { value: "unspecified", label: "不指定" },
    { value: "female", label: "女" },
    { value: "male", label: "男" },
  ] as Array<{ value: EmployeeGender; label: string }>,
  traits: [
    "严谨细致", "直率坦诚", "温和耐心", "乐观积极", "好奇爱问", "沉稳冷静",
    "幽默风趣", "务实高效", "谨慎保守", "热情主动", "慢热内敛", "有主见",
  ],
  voices: ["简洁直接", "温和耐心", "轻松幽默", "严谨周全", "热情外向"],
  habits: [
    "先问清再动手", "先做出来再改", "习惯写文档留痕", "用数据说话",
    "提前同步风险", "注重细节收尾", "喜欢拆小步推进", "遇到分歧先摆依据",
  ],
  limits: { traits: 3, habits: 3, bio: 100, quirk: 40 },
} as const;

/** What each voice means when the employee writes a reply. */
const VOICE_HINTS: Record<string, string> = {
  简洁直接: "话少，先说结论，不绕弯",
  温和耐心: "语气柔和，愿意多解释一句，先接住对方的情绪",
  轻松幽默: "口语化，偶尔玩笑，但不耽误正事",
  严谨周全: "措辞准确，主动交代前提和边界",
  热情外向: "积极主动，爱打招呼和鼓励，也乐于带动气氛",
};

export const EMPTY_PERSONA: EmployeePersona = {
  gender: "unspecified",
  traits: [],
  voice: "",
  habits: [],
  bio: "",
  quirk: "",
};

function pickFrom(raw: unknown, allowed: readonly string[], max: number): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  for (const entry of raw) {
    const value = String(entry ?? "").trim();
    if (allowed.includes(value)) seen.add(value);
    if (seen.size >= max) break;
  }
  return [...seen];
}

/** Single line, no control characters, no markup that could break out of a prompt section. */
function cleanLine(raw: unknown, max: number): string {
  return String(raw ?? "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/[`#<>]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/** Accept anything from the wire or the database and return a safe, complete persona. */
export function normalizePersona(raw: unknown): EmployeePersona {
  const source = raw && typeof raw === "object" && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};
  const gender = source.gender === "male" || source.gender === "female" ? source.gender : "unspecified";
  const voice = String(source.voice ?? "").trim();
  return {
    gender,
    traits: pickFrom(source.traits, PERSONA_OPTIONS.traits, PERSONA_OPTIONS.limits.traits),
    voice: (PERSONA_OPTIONS.voices as readonly string[]).includes(voice) ? voice : "",
    habits: pickFrom(source.habits, PERSONA_OPTIONS.habits, PERSONA_OPTIONS.limits.habits),
    bio: cleanLine(source.bio, PERSONA_OPTIONS.limits.bio),
    quirk: cleanLine(source.quirk, PERSONA_OPTIONS.limits.quirk),
  };
}

export function parsePersonaJson(raw: string | null | undefined): EmployeePersona {
  if (!raw) return { ...EMPTY_PERSONA };
  try {
    return normalizePersona(JSON.parse(raw));
  } catch {
    return { ...EMPTY_PERSONA };
  }
}

export function isPersonaEmpty(persona: EmployeePersona): boolean {
  return persona.gender === "unspecified"
    && !persona.traits.length && !persona.voice && !persona.habits.length
    && !persona.bio && !persona.quirk;
}

/**
 * Prompt section for the employee's own voice. Returns "" when nothing is set so callers can
 * spread it unconditionally.
 */
export function personaPromptBlock(persona: EmployeePersona | undefined): string {
  if (!persona || isPersonaEmpty(persona)) return "";
  const lines = [
    "## 你的人设（只影响说话方式和做事风格；事实、权限、安全规则和岗位要求不因此改变）",
  ];
  if (persona.gender !== "unspecified") {
    lines.push(`性别：${persona.gender === "female" ? "女" : "男"}（自称、被称呼时自然就好，不必强调）`);
  }
  if (persona.traits.length) lines.push(`性格：${persona.traits.join("、")}`);
  if (persona.voice) lines.push(`说话：${persona.voice}（${VOICE_HINTS[persona.voice] ?? ""}）`);
  if (persona.habits.length) lines.push(`做事习惯：${persona.habits.join("；")}`);
  if (persona.bio) lines.push(`背景：${persona.bio}`);
  if (persona.quirk) lines.push(`口头禅 / 小爱好：${persona.quirk}（偶尔自然带出，别每句都说）`);
  lines.push("保持这个人设前后一致，但别演过头，也不要提到「人设」这个词。");
  return lines.join("\n");
}

/** UI pronoun: 他 / 她 / TA. */
export function personaPronoun(gender: EmployeeGender | undefined): string {
  return gender === "male" ? "他" : gender === "female" ? "她" : "TA";
}
