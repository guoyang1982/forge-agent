/** H2 titles required on the final build handoff for review-aligned docs. */
export const BUILD_SYNCED_SPEC_SECTION = "需求文档（同步稿）";
export const BUILD_SYNCED_PLAN_SECTION = "技术方案（同步稿）";

/** Top-level H2s of the build handoff — inner ## inside a synced doc must not cut the extract. */
export const BUILD_HANDOFF_SECTION_TITLES = [
  "改动",
  "工程与模块结构",
  "可运行入口",
  "部署与验证",
  "测试结果",
  BUILD_SYNCED_SPEC_SECTION,
  BUILD_SYNCED_PLAN_SECTION,
] as const;

/**
 * Extract the body under a build-handoff H2 until the next *handoff* H2 (or end).
 * Nested ## inside 需求/方案同步稿 are kept.
 */
export function extractSyncedDocSection(bodyMd: string, sectionTitle: string): string | null {
  const title = String(sectionTitle || "").trim();
  if (!title) return null;
  const text = String(bodyMd || "");
  if (!text.trim()) return null;
  const escaped = title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const start = new RegExp(`^##\\s*${escaped}\\s*$`, "im");
  const match = start.exec(text);
  if (!match || match.index == null) return null;
  const after = text.slice(match.index + match[0].length);
  const terminators = BUILD_HANDOFF_SECTION_TITLES.filter((name) => name !== title)
    .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|");
  const nextHandoff = terminators
    ? new RegExp(`^##\\s*(?:${terminators})\\s*$`, "im").exec(after)
    : null;
  const raw = (nextHandoff ? after.slice(0, nextHandoff.index) : after).trim();
  if (!raw) return null;
  // Placeholder-only sync is not usable as an accepted artifact.
  if (/^(?:本轮无文档口径变更|无变更|同上|N\/A|n\/a)[.。！!]*$/i.test(raw) && raw.length < 40) {
    return null;
  }
  return raw;
}

export function extractBuildSyncedDocs(bodyMd: string): {
  spec: string | null;
  plan: string | null;
} {
  return {
    spec: extractSyncedDocSection(bodyMd, BUILD_SYNCED_SPEC_SECTION),
    plan: extractSyncedDocSection(bodyMd, BUILD_SYNCED_PLAN_SECTION),
  };
}
