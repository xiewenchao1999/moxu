import { renderScalarValue } from "./frontmatter";
import type { ChapterRecord, ContinuityIssue, RelationOrigin } from "./types";

export type ChangeStatus = "planned" | "actual";
export type CanonicalForeshadowStatus = "open" | "paid" | "abandoned";

const FORESHADOW_STATUS_ALIASES: Record<string, CanonicalForeshadowStatus> = {
  open: "open",
  未收: "open",
  未回收: "open",
  未兑现: "open",
  paid: "paid",
  已收: "paid",
  已回收: "paid",
  已兑现: "paid",
  abandoned: "abandoned",
  废弃: "abandoned",
  已放弃: "abandoned",
};

/** Business interpretation only; never write the normalized value back. */
export function canonicalForeshadowStatus(value: string | undefined): CanonicalForeshadowStatus | undefined {
  return value ? FORESHADOW_STATUS_ALIASES[value.trim()] : undefined;
}

/**
 * A note-level record of a possible or dramatized choice. Records never prove
 * that prose contains the claimed event; they are author-maintained evidence.
 */
export interface ChangeRecord {
  path: string;
  title: string;
  status: string;
  chapter?: string;
  evidence?: string;
  characters: string[];
  pressure?: string;
  options?: string;
  choice?: string;
  inaction?: string;
  action?: string;
  consequence?: string;
  cost?: string;
  after?: string;
  plan?: string;
  prior: string[];
  links: string[];
  unresolvedPrior?: string[];
  unsupportedProperties?: string[];
  frontmatter?: Record<string, unknown>;
  /** Resolved paths for relation controls; never used to rewrite untouched YAML. */
  formValues?: Record<string, unknown>;
  relationOrigins?: Record<string, RelationOrigin[]>;
  mtime: number;
  contentSha256?: string;
  metadataSha256?: string;
  readError?: string;
  parseError?: string;
  fileCreatedTime?: number;
}

function sameReference(reference: string | undefined, pathOrName: string): boolean {
  if (!reference) return false;
  const normalized = pathOrName.replace(/\.md$/i, "");
  const refIsPath = reference.includes("/");
  const candidateIsPath = pathOrName.includes("/");
  if (refIsPath || candidateIsPath) {
    const cleanReference = reference.startsWith("missing:") ? reference.slice(8) : reference;
    return cleanReference.replace(/\.md$/i, "") === normalized;
  }
  return reference === pathOrName
    || reference === normalized
    || reference === `missing:${pathOrName}`
    || reference === `missing:${normalized}`;
}

export function changeNoteTemplate(title: string, chapterLink?: string, characterLink?: string): string {
  // 复用 frontmatter 的 PLAIN 发射器：普通标题不加多余引号，wikilink 仍保留必要引号。
  const chapter = chapterLink ? renderScalarValue(chapterLink) : "null";
  const characters = characterLink ? `\n  - ${renderScalarValue(characterLink)}` : " []";
  return `---
type: change
title: ${renderScalarValue(title)}
status: planned
chapter: ${chapter}
evidence: null
characters:${characters}
prior: []
pressure: null
options: null
plan: null
choice: null
inaction: null
action: null
consequence: null
cost: null
after: null
---
# ${title}

在这里补充正文证据、原文摘录或场景说明。上述属性是可选索引，不会自动验证正文。
`;
}

export function changesForChapter(changes: readonly ChangeRecord[], chapterPath: string): ChangeRecord[] {
  return changes.filter((change) => change.chapter && sameReference(change.chapter, chapterPath));
}

export function changesForCharacter(changes: readonly ChangeRecord[], pathOrName: string): ChangeRecord[] {
  return changes.filter((change) => change.characters.some((reference) => sameReference(reference, pathOrName)));
}

export interface ChangeContext {
  plans: ChangeRecord[];
  actual: ChangeRecord[];
  unclassified: ChangeRecord[];
  prior: ChangeRecord[];
  futureIncluded: false;
}

/**
 * Only explicit antecedents are shown. Chapter order is deliberately not used
 * as a proxy for story chronology: flashbacks and parallel storylines are valid.
 */
export function changeContext(chapter: ChapterRecord, changes: readonly ChangeRecord[]): ChangeContext {
  const current = changesForChapter(changes, chapter.path);
  const byPath = new Map(changes.map((change) => [change.path, change]));
  const prior: ChangeRecord[] = [];
  const seen = new Set<string>();
  for (const change of current) {
    for (const reference of change.prior) {
      const antecedent = byPath.get(reference);
      if (!antecedent || antecedent.status !== "actual" || seen.has(antecedent.path)) continue;
      seen.add(antecedent.path);
      prior.push(antecedent);
    }
  }
  return {
    plans: current.filter((change) => change.status === "planned"),
    actual: current.filter((change) => change.status === "actual"),
    unclassified: current.filter((change) => change.status !== "planned" && change.status !== "actual"),
    prior,
    futureIncluded: false,
  };
}

export function analyzeChangeContinuity(changes: readonly ChangeRecord[], chapters: readonly ChapterRecord[]): ContinuityIssue[] {
  const issues: ContinuityIssue[] = [];
  const chapterPaths = new Set(chapters.map((chapter) => chapter.path));
  const byPath = new Map(changes.map((change) => [change.path, change]));

  for (const change of changes) {
    if (change.unsupportedProperties?.includes("chapter")) {
      issues.push({
        code: "missing-change-chapter",
        severity: "info",
        path: change.path,
        message: `《${change.title}》的 chapter 是数组或对象，当前无法安全解释来源；原始值已保留，请在 Obsidian 属性面板整理为章节链接。`,
      });
    } else if (!change.chapter) {
      issues.push({
        code: "missing-change-chapter",
        severity: "info",
        path: change.path,
        message: `《${change.title}》尚未指定来源章节。没有来源时，它只能作为孤立想法，不能作为正文事实。`,
      });
    } else if (change.chapter.startsWith("ambiguous:")) {
      issues.push({
        code: "ambiguous-property-link",
        severity: "warning",
        path: change.path,
        message: `《${change.title}》的来源章节短链 [[${change.chapter.slice("ambiguous:".length)}]] 有多个同名目标；墨序没有猜测来源。请改为完整章节路径。`,
        evidence: change.chapter,
      });
    } else if (change.chapter.startsWith("missing:") || !chapterPaths.has(change.chapter)) {
      issues.push({
        code: "missing-change-chapter",
        severity: "warning",
        path: change.path,
        message: `《${change.title}》的来源章节不在当前作品中，或链接无法解析。请修正 chapter；记录本身不会被删除。`,
        evidence: change.chapter,
      });
    }

    for (const character of change.characters.filter((value) => value.startsWith("missing:") || value.startsWith("ambiguous:"))) {
      const ambiguous = character.startsWith("ambiguous:");
      const prefix = ambiguous ? "ambiguous:".length : "missing:".length;
      issues.push({
        code: ambiguous ? "ambiguous-property-link" : "missing-entity",
        severity: ambiguous ? "warning" : "info",
        path: change.path,
        message: ambiguous
          ? `《${change.title}》的人物短链 [[${character.slice(prefix)}]] 有多个同名目标；请改为完整路径，避免关联到错误人物。`
          : `人物链接 ${character.slice(prefix)} 尚未解析到笔记；可保留为待建设定。`,
        evidence: character,
      });
    }

    for (const prior of change.prior) {
      if (byPath.has(prior)) continue;
      const ambiguous = prior.startsWith("ambiguous:");
      const name = prior.slice(ambiguous ? "ambiguous:".length : prior.startsWith("missing:") ? "missing:".length : 0);
      issues.push({
        code: ambiguous ? "ambiguous-property-link" : "broken-change-prior",
        severity: "warning",
        path: change.path,
        message: ambiguous
          ? `《${change.title}》的前因记录短链 [[${name}]] 有多个同名目标；墨序没有猜测前因，请改为完整变化记录路径。`
          : `《${change.title}》的前因记录 ${name} 无法在当前作品中找到；请重新选择 prior，或保留待以后补建。`,
        evidence: prior,
      });
    }
  }

  // Tarjan components: every member of a nontrivial component is on a cycle;
  // a one-node component is cyclic only when it explicitly points to itself.
  let nextIndex = 0;
  const indices = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const cyclic = new Set<string>();
  const visit = (change: ChangeRecord) => {
    const path = change.path;
    indices.set(path, nextIndex);
    low.set(path, nextIndex);
    nextIndex++;
    stack.push(path);
    onStack.add(path);
    for (const reference of change.prior) {
      const next = byPath.get(reference);
      if (!next) continue;
      if (!indices.has(next.path)) {
        visit(next);
        low.set(path, Math.min(low.get(path)!, low.get(next.path)!));
      } else if (onStack.has(next.path)) {
        low.set(path, Math.min(low.get(path)!, indices.get(next.path)!));
      }
    }
    if (low.get(path) !== indices.get(path)) return;
    const component: string[] = [];
    let member: string;
    do {
      member = stack.pop()!;
      onStack.delete(member);
      component.push(member);
    } while (member !== path);
    if (component.length > 1 || change.prior.includes(path)) {
      for (const memberPath of component) cyclic.add(memberPath);
    }
  };
  for (const change of changes) {
    if (!indices.has(change.path)) visit(change);
  }
  for (const path of cyclic) {
    const change = byPath.get(path)!;
    issues.push({
      code: "change-cycle",
      severity: "warning",
      path,
      message: `《${change.title}》的显式前因关系存在循环。请检查 prior；墨序不会自行猜测正确的先后顺序。`,
    });
  }

  return issues;
}
