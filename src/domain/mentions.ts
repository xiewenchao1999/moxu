/** 未链接提及：只报告“正文写了名字但没加 [[ ]]”的位置，绝不自动补链。 */

export interface MentionEntity {
  path: string;
  title: string;
  aliases?: string[];
  kind?: string;
}

export interface MentionSource {
  path: string;
  title: string;
  body: string; // 原始 Markdown（含 YAML）
}

export interface MentionOccurrence {
  line: number;      // 1-based，相对原文件
  column: number;
  snippet: string;   // <= 30 码点，含上下文
  match: string;
}

export interface MentionChapterCount {
  path: string;
  chapterTitle: string;
  count: number;
  occurrences: MentionOccurrence[];
}

export interface MentionGroup {
  entityPath: string;
  entityTitle: string;
  entityKind?: string;
  total: number;
  chapters: MentionChapterCount[];
}

export interface MentionOptions {
  /** 名称最短码点数，默认 2。 */
  minLength?: number;
  /** 可选诊断收集器：歧义/过短/空名称不会进入任何实体计数。 */
  diagnostics?: MentionDiagnostics;
}

export interface AmbiguousMentionName {
  name: string;
  /** 可能对应的实体；调用方不得把该名称分配给其中任一实体。 */
  candidatePaths: string[];
  candidateTitles: string[];
}

export interface MentionDiagnostics {
  ambiguous: AmbiguousMentionName[];
  /** 因短于阈值而整体未扫描的唯一名称。 */
  skippedShortNames: string[];
}

/** 单条摘录最多展示的码点数。 */
const SNIPPET_CODE_POINTS = 30;
/** 匹配前保留的上下文码点数。 */
const SNIPPET_LEAD = 6;

/** 规范化名称：去空白并转小写，仅用于全局歧义判断，不改变展示文本。 */
function normalizeName(name: string): string {
  return name.replace(/\s+/g, "").toLowerCase();
}

/** 等长空白遮蔽，保留换行，确保遮蔽后所有偏移与原文件一致。 */
function blank(text: string): string {
  return text.replace(/[^\r\n]/g, " ");
}

/**
 * 遮蔽文件开头的 YAML 区域（含两侧分隔线）。没有合法结束行时按无
 * frontmatter 处理，避免把普通分隔线之后的大段正文误当作属性。
 */
function maskFrontmatter(text: string): string {
  const opening = /^---[ \t]*(?:\r?\n|$)/.exec(text);
  if (!opening) return text;
  const rest = text.slice(opening[0].length);
  const closing = /^(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/m.exec(rest);
  if (!closing || closing.index === undefined) return text;
  const end = opening[0].length + closing.index + closing[0].length;
  return blank(text.slice(0, end)) + text.slice(end);
}

/**
 * 参与检索前需要整体遮蔽的语法。顺序有意义：先遮蔽块级结构，再处理行内
 * 结构与链接，最后处理裸 URL，避免其中文本被当成未链接提及。
 */
const MASK_PATTERNS: readonly RegExp[] = [
  /```[\s\S]*?```|~~~[\s\S]*?~~~/g,          // 围栏代码块
  /`[^`\n]*`/g,                              // 行内代码
  /%%[\s\S]*?%%/g,                           // Obsidian 注释
  /<!--[\s\S]*?-->/g,                        // HTML 注释
  /!?\[\[[^\]]*\]\]/g,                       // wikilink / 嵌入，整段遮蔽（含 |别名）
  /!?\[[^\]\n]*\]\([^)\n]*\)/g,              // markdown 链接 / 图片，整段遮蔽
  /(?:https?:\/\/|www\.)[^\s<>"'`\u3000]+/g, // 裸 URL
];

function maskChapter(raw: string): string {
  let masked = maskFrontmatter(raw);
  for (const pattern of MASK_PATTERNS) masked = masked.replace(pattern, blank);
  return masked;
}

/** 每行起始偏移；换行符按 \n 计，\r\n 的 \r 留在行尾随后剔除。 */
function lineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\n") starts.push(i + 1);
  }
  return starts;
}

function lineIndexOf(starts: readonly number[], index: number): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (starts[mid] <= index) low = mid;
    else high = mid - 1;
  }
  return low;
}

/** 以匹配处为中心截取上下文，按码点限制总长度。 */
function snippetAround(line: string, offset: number, length: number): string {
  const points = [...line];
  const startPoint = [...line.slice(0, offset)].length;
  const matchPoints = [...line.slice(0, offset + length)].length - startPoint;
  if (matchPoints >= SNIPPET_CODE_POINTS) {
    return points.slice(startPoint, startPoint + SNIPPET_CODE_POINTS).join("");
  }
  const from = Math.max(0, Math.min(startPoint - SNIPPET_LEAD, points.length - SNIPPET_CODE_POINTS));
  return points.slice(from, from + SNIPPET_CODE_POINTS).join("").trim();
}

function makeOccurrence(raw: string, starts: readonly number[], index: number, name: string): MentionOccurrence {
  const line = lineIndexOf(starts, index);
  const lineStart = starts[line];
  const lineEnd = line + 1 < starts.length ? starts[line + 1] - 1 : raw.length;
  let text = raw.slice(lineStart, lineEnd);
  if (text.endsWith("\r")) text = text.slice(0, -1);
  const offset = index - lineStart;
  return {
    line: line + 1,
    column: [...text.slice(0, offset)].length + 1,
    snippet: snippetAround(text, offset, name.length),
    match: name,
  };
}

export interface MentionPlan {
  /** 按路径去重后的实体清单（与旧实现的 uniqueEntities 一致）。 */
  entities: readonly MentionEntity[];
  /** 实体路径 → 可参与检索的名称（标题+别名；已去掉歧义与过短名称）。 */
  usableNames: ReadonlyMap<string, readonly string[]>;
  diagnostics: MentionDiagnostics;
}

export interface MentionChapterMatch {
  entity: MentionEntity;
  chapter: MentionChapterCount;
}

/**
 * 预计算实体名称归属与歧义诊断；一次扫描只做一次，供逐章批次复用。
 */
export function buildMentionPlan(
  entities: readonly MentionEntity[],
  options: MentionOptions = {},
): MentionPlan {
  const minLength = Math.max(1, options.minLength ?? 2);

  // 同一路径只处理一次，避免重复记录把次数翻倍或制造假歧义。
  const uniqueEntities: MentionEntity[] = [];
  const seenPaths = new Set<string>();
  for (const entity of entities) {
    if (seenPaths.has(entity.path)) continue;
    seenPaths.add(entity.path);
    uniqueEntities.push(entity);
  }

  // 名称 = 标题 + 别名，去空白、去重。
  const namesByEntity = new Map<string, string[]>();
  // 规范化名称 → 拥有它的实体路径；多于一个即视为全局歧义。
  const owners = new Map<string, Set<string>>();
  for (const entity of uniqueEntities) {
    const seenNames = new Set<string>();
    const names: string[] = [];
    for (const candidate of [entity.title, ...(entity.aliases ?? [])]) {
      const name = (candidate ?? "").trim();
      if (!name) continue;
      const key = normalizeName(name);
      if (!key || seenNames.has(key)) continue;
      seenNames.add(key);
      names.push(name);
    }
    namesByEntity.set(entity.path, names);
    for (const name of names) {
      const key = normalizeName(name);
      const set = owners.get(key) ?? new Set<string>();
      set.add(entity.path);
      owners.set(key, set);
    }
  }

  // 歧义名称整体跳过；不同实体独有的名称仍正常统计。
  const usableNames = new Map<string, string[]>();
  const ambiguousDiagnostics = new Map<string, AmbiguousMentionName>();
  const skippedShortNames = new Set<string>();
  const entityByPath = new Map(uniqueEntities.map((entity) => [entity.path, entity]));
  for (const entity of uniqueEntities) {
    const names = (namesByEntity.get(entity.path) ?? []).filter((name) => {
      const key = normalizeName(name);
      if ((owners.get(key)?.size ?? 0) > 1) {
        const candidatePaths = [...(owners.get(key) ?? [])].sort();
        ambiguousDiagnostics.set(key, {
          name,
          candidatePaths,
          candidateTitles: candidatePaths.map((path) => entityByPath.get(path)?.title ?? path),
        });
        return false;
      }
      if ([...name].length < minLength) {
        skippedShortNames.add(name);
        return false;
      }
      return true;
    });
    usableNames.set(entity.path, names);
  }
  const diagnostics: MentionDiagnostics = {
    ambiguous: [...ambiguousDiagnostics.values()].sort((a, b) => a.name.localeCompare(b.name, "zh-CN")),
    skippedShortNames: [...skippedShortNames].sort((a, b) => a.localeCompare(b, "zh-CN")),
  };
  if (options.diagnostics) {
    options.diagnostics.ambiguous = diagnostics.ambiguous;
    options.diagnostics.skippedShortNames = diagnostics.skippedShortNames;
  }
  return { entities: uniqueEntities, usableNames, diagnostics };
}

/** 单章未链接提及匹配；只扫描该章一次，不重复预计算实体名称。 */
export function collectMentionMatchesForChapter(
  chapter: MentionSource,
  plan: MentionPlan,
): MentionChapterMatch[] {
  const masked = maskChapter(chapter.body);
  const starts = lineStarts(chapter.body);
  const matches: MentionChapterMatch[] = [];
  for (const entity of plan.entities) {
    const names = plan.usableNames.get(entity.path) ?? [];
    if (!names.length) continue;

    const found: Array<{ start: number; end: number; name: string }> = [];
    for (const name of names) {
      let from = 0;
      while (from <= masked.length) {
        const at = masked.indexOf(name, from);
        if (at < 0) break;
        found.push({ start: at, end: at + name.length, name });
        from = at + 1;
      }
    }
    if (!found.length) continue;

    // 同一实体内部重叠命中只计一次，优先更长名称。
    found.sort((a, b) => a.start - b.start || b.end - a.end);
    const accepted: typeof found = [];
    for (const match of found) {
      if (accepted.some((item) => match.start < item.end && item.start < match.end)) continue;
      accepted.push(match);
    }

    const occurrences = accepted
      .map((match) => makeOccurrence(chapter.body, starts, match.start, match.name))
      .sort((a, b) => a.line - b.line || a.column - b.column);
    matches.push({
      entity,
      chapter: { path: chapter.path, chapterTitle: chapter.title, count: occurrences.length, occurrences },
    });
  }
  return matches;
}

/** 按既有分组口径聚合章节匹配：实体按总次数降序、标题/路径稳定排序。 */
export function buildMentionGroups(matches: readonly MentionChapterMatch[]): MentionGroup[] {
  const entities = new Map<string, MentionEntity>();
  const chaptersByEntity = new Map<string, MentionChapterCount[]>();
  for (const match of matches) {
    entities.set(match.entity.path, match.entity);
    const list = chaptersByEntity.get(match.entity.path) ?? [];
    list.push(match.chapter);
    chaptersByEntity.set(match.entity.path, list);
  }
  const groups: MentionGroup[] = [];
  for (const [entityPath, chapters] of chaptersByEntity) {
    const entity = entities.get(entityPath);
    if (!chapters.length || !entity) continue;
    groups.push({
      entityPath,
      entityTitle: entity.title,
      entityKind: entity.kind,
      total: chapters.reduce((sum, item) => sum + item.count, 0),
      chapters,
    });
  }
  return groups.sort((a, b) =>
    b.total - a.total
    || a.entityTitle.localeCompare(b.entityTitle, "zh-CN")
    || a.entityPath.localeCompare(b.entityPath));
}

export function findUnlinkedMentions(
  chapters: readonly MentionSource[],
  entities: readonly MentionEntity[],
  options: MentionOptions = {},
): MentionGroup[] {
  const plan = buildMentionPlan(entities, options);
  const matches: MentionChapterMatch[] = [];
  for (const chapter of chapters) {
    matches.push(...collectMentionMatchesForChapter(chapter, plan));
  }
  return buildMentionGroups(matches);
}

/**
 * FR-05 增补：核对页“仅本章”筛选。
 *
 * 只保留指定章节的出现次数并重算 total；没有活动章时返回空列表，界面据此
 * 提示“先打开一章”。实体→章节→次数的聚合结构不变。
 */
export function filterMentionsByChapter(groups: readonly MentionGroup[], chapterPath?: string): MentionGroup[] {
  if (!chapterPath) return [];
  const result: MentionGroup[] = [];
  for (const group of groups) {
    const chapters = group.chapters.filter((chapter) => chapter.path === chapterPath);
    if (!chapters.length) continue;
    result.push({
      ...group,
      total: chapters.reduce((sum, chapter) => sum + chapter.count, 0),
      chapters,
    });
  }
  return result;
}
