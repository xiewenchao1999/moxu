import { manuscriptBody, sortChapters } from "../domain/manuscript";
import { sha256Hex } from "./sha256";
import type { ArcRecord, ChapterRecord, EntityRecord, ForeshadowRecord } from "../domain/types";
import { canonicalForeshadowStatus, type ChangeRecord } from "../domain/changes";

function section(title: string, lines: string[]): string[] {
  if (!lines.some((line) => line.trim())) return [];
  return [`## ${title}`, "", ...lines, ""];
}

function one(value: string | undefined): string | undefined {
  const text = value?.trim();
  return text || undefined;
}

/** Deterministic, read-only chapter packet. Future chapters never enter it. */
export function buildChapterContextMarkdown(
  chapter: ChapterRecord,
  chapters: readonly ChapterRecord[],
  entities: readonly EntityRecord[],
  arcs: readonly ArcRecord[],
  threads: readonly ForeshadowRecord[],
  changes: readonly ChangeRecord[],
): string {
  const ordered = sortChapters([...chapters]);
  const index = ordered.findIndex((item) => item.path === chapter.path);
  const previous = index > 0 ? ordered[index - 1] : undefined;
  const arc = arcs.find((item) => item.path === chapter.arc);
  const chapterLinks = new Set(chapter.linkedPaths ?? []);
  const peoplePaths = new Set([chapter.pov, ...chapter.characters].filter((value): value is string => !!value));
  const people = entities.filter((entity) => peoplePaths.has(entity.path) || peoplePaths.has(entity.title));
  // Location is an explicit chapter relation, not a prose-link-only rule.
  // Match the same resolved-path/legacy-title boundary as characters, and
  // never inject every location in the vault merely because it exists.
  const places = entities.filter((entity) => entity.kind === "location"
    && !!chapter.location && (chapter.location === entity.path || chapter.location === entity.title));
  const rules = entities.filter((entity) => entity.kind === "rule" && chapterLinks.has(entity.path));
  const orderByPath = new Map(ordered.map((item, index) => [item.path, index]));
  const chapterIndex = orderByPath.get(chapter.path) ?? index;
  const chapterThreads = threads.filter((thread) => {
    // A paid/abandoned record is history. Include it only for the payoff at
    // this chapter; planting here does not disclose its future resolution.
    const status = canonicalForeshadowStatus(thread.status);
    if (status === "paid" || status === "abandoned") return thread.payoff === chapter.path;
    if (thread.planted === chapter.path || thread.payoff === chapter.path) return true;
    if (!thread.planted) return false;
    const plantedIndex = orderByPath.get(thread.planted);
    return plantedIndex !== undefined && plantedIndex <= chapterIndex;
  });
  const currentChanges = changes.filter((change) => change.status === "actual" && change.chapter === chapter.path);
  const priorIds = new Set(currentChanges.flatMap((change) => change.prior.filter((reference) => !reference.startsWith("missing:") && !reference.startsWith("ambiguous:"))));
  const currentChangeIds = new Set(currentChanges.map((change) => change.path));
  const priorChanges = changes.filter((change) => change.status === "actual" && priorIds.has(change.path) && !currentChangeIds.has(change.path));
  const orderedChapterPaths = new Set(ordered.map((item) => item.path));
  const priorFromLaterChapter = priorChanges.some((change) => change.chapter && orderedChapterPaths.has(change.chapter)
    && orderByPath.has(change.chapter) && orderByPath.get(change.chapter)! > chapterIndex);

  const lines = [
    "<!-- moxu-generated: chapter-context-v1；只读派生物，可删除重建。 -->",
    `# 第 ${chapter.order ?? "?"} 章 · ${chapter.title}`,
    "",
    "> 本包严格区分计划与事实。未列出的章节、人物心理和未来信息不得补猜。",
    "",
  ];
  lines.push(...section("本章计划（尚未当成事实）", [
    `- 状态：${chapter.status}${arc ? `；所属卷：${arc.title}` : ""}`,
    ...[
      ["章纲", chapter.outline], ["目标", chapter.goal], ["阻力", chapter.conflict],
      ["预期结果与代价", chapter.outcome], ["信息变化", chapter.information], ["计划钩子", chapter.hook],
    ].flatMap(([label, value]) => one(value) ? [`- ${label}：${value}`] : []),
  ]));
  lines.push(...section("排序前一章成稿事实（不保证故事时间线）", previous ? [
    `- ${previous.title}（\`${previous.path}\`）`,
    ...(one(previous.summary) ? [`- 实际摘要：${previous.summary}`] : ["- 上一章没有成稿摘要；不得把上一章 outline/hook 当作事实。"]),
  ] : ["- 没有上一章。"]));
  if (previous) {
    const previousBody = manuscriptBody(previous.body ?? "").trim();
    lines.push(...section("排序前一章原文（用于连续性核对；不代表故事上一夜）", [
      `- 来源：\`${previous.path}\`${previous.contentSha256 ? `；源文件 SHA-256：\`${previous.contentSha256}\`` : ""}`,
      "",
      previousBody || "（前一章正文为空；不得把章纲或计划当成已发生事实。）",
    ]));
  }
  lines.push(...section("在场人物当前状态（可能晚于本章，需按正文核对）", people.map((person) =>
    `- **${person.title}**${one(person.state) ? `：${person.state}` : "：未登记 state"}${one(person.desire) ? `；欲望：${person.desire}` : ""}`,
  )));
  lines.push(...section("本章地点（作者登记的当前场景）", places.map((place) =>
    `- **${place.title}**${one(place.state) ? `：${place.state}` : "：未登记 state"}${one(place.summary) ? `；摘要：${place.summary}` : ""}`,
  )));
  lines.push(...section("本章正文明确链接的规则", rules.map((rule) =>
    `- **${rule.title}**${one(rule.rule) ? `：${rule.rule}` : ""}${one(rule.limit) ? `；限制：${rule.limit}` : ""}${one(rule.cost) ? `；代价：${rule.cost}` : ""}`,
  )));
  lines.push(...section("本章相关伏笔", chapterThreads.map((thread) =>
    `- **${thread.title}**（${thread.status}）${one(thread.summary) ? `：${thread.summary}` : ""}`,
  )));
  const changeLines = [...currentChanges, ...priorChanges].map((change) => [
    `### ${change.title}${currentChanges.includes(change) ? "" : "（作者显式前因）"}`,
    `- 来源：\`${change.path}\`；status=${change.status}；所属章：${change.chapter ? `\`${change.chapter}\`` : "**缺失**"}`,
    `- 证据摘录：${one(change.evidence) ?? "**缺失；只能作为待核实线索，不能当成已验证事实**"}`,
    ...[
      ["选择", change.choice], ["行动", change.action],
      ["后果", change.consequence], ["之后", change.after],
    ].flatMap(([label, value]) => one(value) ? [`- ${label}：${value}`] : []),
    "- 以上变化字段是作者维护的记录，插件未自动验证正文是否真的发生；对稿时必须与当前章/所引章节原文核对。",
    "",
  ].join("\n"));
  lines.push(...section("本章 actual 变化与显式前因（需证据核验）", [
    ...(priorFromLaterChapter ? ["- 注意：以下显式前因有的来自当前排序之后的章节。它由作者直接链接，可能用于插叙/多线叙事，不代表系统把后续章节当成故事上一章，也不继续递归展开。", ""] : []),
    ...changeLines,
  ]));
  // manuscriptBody strips only safely parsed YAML and preserves the exact
  // Markdown prose, including links, comments and embeds.
  const currentBody = manuscriptBody(chapter.body ?? "").trim();
  lines.push(...section("本章原文（唯一直接对稿文本；不改写、不补全）", [
    `- 来源：\`${chapter.path}\`${chapter.contentSha256 ? `；源文件 SHA-256：\`${chapter.contentSha256}\`` : ""}`,
    "",
    currentBody || "（当前章正文为空；不得依据章纲或变化记录补写。）",
  ]));
  return lines.join("\n");
}

export function contextFileName(chapter: ChapterRecord): string {
  const number = Number.isFinite(chapter.order) ? String(chapter.order).padStart(4, "0") : "0000";
  const safe = chapter.title.replace(/[\\/:*?"<>|]/g, "-").slice(0, 60);
  const identity = sha256Hex(chapter.path).slice(0, 8);
  return `第${number}章-${safe}-${identity}.md`;
}
