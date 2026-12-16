import { describe, expect, it, vi } from "vitest";
import { ReviewService } from "../src/vault/review-service";
import { hashReviewBody, hashReviewFields, type ReviewNote } from "../src/domain/review-fingerprint";
import { sha256Hex } from "../src/knowledge/sha256";
import { metadataPrefix } from "../src/domain/frontmatter";
import { NovelRepository } from "../src/vault/repository";
import type { ProjectRecord } from "../src/domain/types";

const raw = "---\ntype: change\nstatus: actual\nchoice: 交出旧册\n---\n备注";
const note: ReviewNote & { contentSha256: string } = {
  path: "书/变化/决定.md", status: "actual", choice: "交出旧册",
  frontmatter: { status: "actual", choice: "交出旧册" },
  contentSha256: sha256Hex(raw),
};
const chapterRaw = "---\ntype: chapter\n---\n正文";

function harness(options: { targetRaw?: string; sourceRaw?: string } = {}) {
  const targetRaw = options.targetRaw ?? raw;
  const sourceRaw = options.sourceRaw ?? chapterRaw;
  const readLatestNote = vi.fn(async (path: string): Promise<{ raw: string; fileCreatedTime: number; mtime: number } | undefined> => path === note.path
    ? { raw: targetRaw, fileCreatedTime: 10, mtime: 1 }
    : { raw: sourceRaw, fileCreatedTime: 20, mtime: 1 });
  const save = vi.fn(async (_project: string, _note: string, receipt: unknown) => ({ 书: { items: { [note.path]: receipt } } }));
  const setReceipts = vi.fn();
  const service = new ReviewService({
    repo: { readLatestNote },
    receiptStore: { save } as never,
    setReceipts,
  });
  return { service, readLatestNote, save, setReceipts };
}

const base = {
  projectPath: "书/书.md", kind: "change-actual" as const, notePath: note.path,
  note, expectedFieldsHash: hashReviewFields("change-actual", note), reviewedAt: "2026-12-15T00:00:00.000Z",
};

describe("FR-27 确认前复检", () => {
  it("字段+正文同版才签发；只保存哈希、ctime、模式和时间", async () => {
    const h = harness();
    const receipt = await h.service.confirmParsed({
      ...base, mode: "fields-and-body", sourcePaths: ["书/正文/一.md"],
      expectedBodyHashes: new Map([["书/正文/一.md", hashReviewBody(chapterRaw)!]]),
    });
    expect(receipt).toMatchObject({
      kind: "change-actual", mode: "fields-and-body", fileCreatedTime: 10,
      reviewedAt: "2026-12-15T00:00:00.000Z",
      bodySources: [{ path: "书/正文/一.md", bodySha256: hashReviewBody(chapterRaw) }],
    });
    expect(JSON.stringify(receipt)).not.toContain("交出旧册");
    expect(JSON.stringify(receipt)).not.toContain("第二段正文");
    expect(h.save).toHaveBeenCalledOnce();
    expect(h.setReceipts).toHaveBeenCalledOnce();
  });

  it("目标原文哈希不一致时拒绝签发，旧回执不被覆盖", async () => {
    const h = harness({ targetRaw: raw.replace("旧册", "新册") });
    await expect(h.service.confirmParsed({ ...base, mode: "fields-only" })).rejects.toThrow(/已变化/);
    expect(h.save).not.toHaveBeenCalled();
  });

  it("fields-only 不因无关正文新保存而中止：元数据哈希一致即可签发", async () => {
    const metadataNote = { ...note, metadataSha256: sha256Hex(metadataPrefix(raw)) };
    const changedBody = raw.replace("备注", "正文已继续写作");
    const h = harness({ targetRaw: changedBody });
    await h.service.confirmParsed({
      ...base,
      note: metadataNote,
      expectedFieldsHash: hashReviewFields("change-actual", metadataNote),
      mode: "fields-only",
    });
    expect(h.save).toHaveBeenCalledOnce();
  });

  it("字段预检哈希不一致时拒绝，即使 contentSha256 恰好来自同一旧对象也不签发", async () => {
    const h = harness();
    await expect(h.service.confirmParsed({
      ...base, expectedFieldsHash: "sha256:0000000000000000000000000000000000000000000000000000000000000000",
      mode: "fields-only",
    })).rejects.toThrow(/字段在确认前已变化/);
    expect(h.save).not.toHaveBeenCalled();
  });

  it("来源正文变化或缺少同版正文哈希时拒绝，不降级为正文已验证", async () => {
    const changed = harness({ sourceRaw: chapterRaw.replace("正文", "新正文") });
    await expect(changed.service.confirmParsed({
      ...base, mode: "fields-and-body", sourcePaths: ["书/正文/一.md"],
      expectedBodyHashes: new Map([["书/正文/一.md", hashReviewBody(chapterRaw)!]]),
    })).rejects.toThrow(/来源正文/);
    expect(changed.save).not.toHaveBeenCalled();

    const missing = harness();
    await expect(missing.service.confirmParsed({ ...base, mode: "fields-and-body", sourcePaths: ["书/正文/一.md"] }))
      .rejects.toThrow(/同版预检哈希/);
    expect(missing.save).not.toHaveBeenCalled();
  });
});

const entityPath = "书/人物/林澈.md";
const entityRaw = "---\ntype: character\nstate: 仍在港内\nstatus: active\n---\n人物备注";
const entityNote: ReviewNote & { metadataSha256: string } = {
  path: entityPath,
  state: "仍在港内",
  status: "active",
  frontmatter: { type: "character", state: "仍在港内", status: "active" },
  metadataSha256: sha256Hex(metadataPrefix(entityRaw)),
};
const entityBase = {
  projectPath: "书/书.md",
  kind: "entity-state" as const,
  notePath: entityPath,
  note: entityNote,
  expectedFieldsHash: hashReviewFields("entity-state", entityNote),
  reviewedAt: "2026-12-16T00:00:00.000Z",
};

function entityHarness(targetRaw = entityRaw) {
  const readLatestNote = vi.fn(async (path: string) => {
    if (path === entityPath) return { raw: targetRaw, fileCreatedTime: 10, mtime: 1 };
    return undefined;
  });
  const save = vi.fn(async (_project: string, _note: string, receipt: unknown) => ({ 书: { items: { [entityPath]: receipt } } }));
  const setReceipts = vi.fn();
  const service = new ReviewService({
    repo: { readLatestNote },
    receiptStore: { save } as never,
    setReceipts,
  });
  return { service, readLatestNote, save, setReceipts };
}

describe("V047-D03：签发必须验证最新原文与解析契约", () => {
  it.each([true, false])("坏 YAML 即使传入旧缓存和匹配哈希也拒绝；保留 parseError=%s", async (keepParseError) => {
    const badRaw = "---\ntype: character\nstate: [broken\n---\n正文";
    const cached: ReviewNote & { metadataSha256: string; parseError?: string } = {
      ...entityNote,
      state: "缓存旧状态",
      frontmatter: { type: "character", state: "缓存旧状态", status: "active" },
      metadataSha256: sha256Hex(metadataPrefix(badRaw)),
      ...(keepParseError ? { parseError: "YAML 无法解析：旧扫描错误" } : {}),
    };
    const h = entityHarness(badRaw);
    await expect(h.service.confirmParsed({
      ...entityBase,
      note: cached,
      expectedFieldsHash: hashReviewFields("entity-state", cached),
      mode: "fields-only",
    })).rejects.toThrow(/YAML|解析/);
    expect(h.save).not.toHaveBeenCalled();
    expect(h.setReceipts).not.toHaveBeenCalled();
  });

  it("读取失败/不存在与缺少可复核字段均拒绝，且不保存", async () => {
    const missing = entityHarness();
    missing.readLatestNote.mockResolvedValue(undefined);
    await expect(missing.service.confirmParsed({ ...entityBase, mode: "fields-only" }))
      .rejects.toThrow(/不存在|不可读/);
    expect(missing.save).not.toHaveBeenCalled();

    const noStateRaw = "---\ntype: character\nstatus: active\n---\n";
    const incomplete: ReviewNote = {
      ...entityNote,
      state: undefined,
      frontmatter: { type: "character", status: "active" },
      metadataSha256: sha256Hex(metadataPrefix(noStateRaw)),
    };
    const h = entityHarness(noStateRaw);
    await expect(h.service.confirmParsed({
      ...entityBase,
      note: incomplete,
      expectedFieldsHash: hashReviewFields("entity-state", incomplete),
      mode: "fields-only",
    })).rejects.toThrow(/字段|内容|缺失/);
    expect(h.save).not.toHaveBeenCalled();
  });

  it("note.path、expectedFieldsHash 与最新 YAML 不一致分别拒绝", async () => {
    const wrongPath = entityHarness();
    await expect(wrongPath.service.confirmParsed({
      ...entityBase,
      note: { ...entityNote, path: "书/人物/另一个人.md" },
      mode: "fields-only",
    })).rejects.toThrow(/路径/);
    expect(wrongPath.save).not.toHaveBeenCalled();

    for (const expectedFieldsHash of [undefined, "", "plain-text", "sha256:not-a-hash"]) {
      const h = entityHarness();
      await expect(h.service.confirmParsed({ ...entityBase, expectedFieldsHash: expectedFieldsHash as string, mode: "fields-only" }))
        .rejects.toThrow(/expectedFieldsHash|字段哈希/);
      expect(h.save).not.toHaveBeenCalled();
    }

    const staleRaw = entityRaw.replace("仍在港内", "已经离港");
    const stale = entityHarness(staleRaw);
    await expect(stale.service.confirmParsed({ ...entityBase, mode: "fields-only" }))
      .rejects.toThrow(/字段|不一致|已变化/);
    expect(stale.save).not.toHaveBeenCalled();
  });

  it("最新原文有效时不沿用旧 parseError/readError；fields-only 不读取来源，也不受其他失败连坐", async () => {
    const recovered: ReviewNote & { metadataSha256: string; parseError: string; readError: string } = {
      ...entityNote,
      parseError: "上一次扫描的 YAML 错误，已在原文修复",
      readError: "上一次扫描的临时读取错误",
    };
    const h = entityHarness();
    await h.service.confirmParsed({
      ...entityBase,
      note: recovered,
      expectedFieldsHash: hashReviewFields("entity-state", recovered),
      mode: "fields-only",
    });
    expect(h.save).toHaveBeenCalledOnce();
    expect(h.readLatestNote).toHaveBeenCalledExactlyOnceWith(entityPath);
  });

  it("未纳入字段与无关正文变化仍允许 fields-only；fields-and-body 的坏来源仍拒绝", async () => {
    const changedRaw = entityRaw
      .replace("人物备注", "继续写作后的正文")
      .replace("status: active", "status: active\ndesire: 找到旧册\nvalid_as_of: 2026-12-16");
    const currentNote = { ...entityNote, metadataSha256: sha256Hex(metadataPrefix(changedRaw)) };
    const h = entityHarness(changedRaw);
    await h.service.confirmParsed({
      ...entityBase,
      note: currentNote,
      expectedFieldsHash: hashReviewFields("entity-state", currentNote),
      mode: "fields-only",
    });
    expect(h.save).toHaveBeenCalledOnce();

    const badSource = harness({ sourceRaw: "---\ntype: chapter\nsummary: [broken\n---\n正文" });
    await expect(badSource.service.confirmParsed({
      ...base,
      mode: "fields-and-body",
      sourcePaths: ["书/正文/一.md"],
      expectedBodyHashes: new Map([["书/正文/一.md", hashReviewBody(chapterRaw)!]]),
    })).rejects.toThrow(/来源章 YAML|无法安全解析/);
    expect(badSource.save).not.toHaveBeenCalled();

    const unavailable = harness();
    unavailable.readLatestNote.mockImplementation(async (path: string) => path === note.path
      ? { raw, fileCreatedTime: 10, mtime: 1 }
      : undefined);
    await expect(unavailable.service.confirmParsed({
      ...base,
      mode: "fields-and-body",
      sourcePaths: ["书/正文/缺失.md"],
      expectedBodyHashes: new Map([["书/正文/缺失.md", hashReviewBody(chapterRaw)!]]),
    })).rejects.toThrow(/来源章不可用/);
    expect(unavailable.save).not.toHaveBeenCalled();
  });

  it("最新 YAML 已变为 planned 时拒绝签发，不改变 old receipt 的有条件延续规则", async () => {
    const plannedRaw = raw.replace("status: actual", "status: planned");
    const plannedNote = {
      ...note,
      status: "planned",
      frontmatter: { status: "planned", choice: "交出旧册" },
      contentSha256: sha256Hex(plannedRaw),
    };
    const h = harness({ targetRaw: plannedRaw });
    await expect(h.service.confirmParsed({
      ...base,
      note: plannedNote,
      expectedFieldsHash: hashReviewFields("change-actual", plannedNote),
      mode: "fields-only",
    })).rejects.toThrow(/字段|planned|actual/);
    expect(h.save).not.toHaveBeenCalled();
  });
});

describe("V047-D03：真实仓库旧 metadata cache 不能替代最新原文", () => {
  it("合法章节摘要与 actual 变化可签发，关系原始 YAML 与解析路径不会互相误判", async () => {
    const chapterPath = "书/正文/一.md";
    const changePath = "书/变化/决定.md";
    const chapterRaw = "---\ntype: chapter\nsummary: 她交出旧册\n---\n正文不变";
    const changeRaw = `---
type: change
status: actual
chapter: "[[一]]"
characters: ["[[林澈]]", "[[阿照]]"]
choice: 交出旧册
after: 双方沉默
---
`;
    const files = new Map<string, { path: string; basename: string; stat: { mtime: number; ctime: number }; raw: string }>([
      [chapterPath, { path: chapterPath, basename: "一", stat: { mtime: 1, ctime: 10 }, raw: chapterRaw }],
      [changePath, { path: changePath, basename: "决定", stat: { mtime: 1, ctime: 11 }, raw: changeRaw }],
    ]);
    const project: ProjectRecord = {
      path: "书/书.md", folder: "书", title: "书", chapterFolder: "书/正文", dailyGoal: 1000,
    };
    const app = {
      vault: {
        getMarkdownFiles: () => [...files.values()],
        getFileByPath: (filePath: string) => files.get(filePath),
        read: async (file: { raw: string }) => file.raw,
        cachedRead: async (file: { raw: string }) => file.raw,
      },
      metadataCache: {
        getFileCache: () => ({ frontmatter: {}, links: [] }),
        getFirstLinkpathDest: (link: string) => {
          const name = link.split(/[|#]/)[0];
          if (name === "一") return { path: chapterPath };
          if (name === "林澈" || name === "阿照") return { path: `书/人物/${name}.md` };
          return undefined;
        },
      },
    } as never;
    const repo = new NovelRepository(app);
    const snapshot = await repo.loadSnapshot(project, true, true);
    const chapter = snapshot.chapters.find((item) => item.path === chapterPath)!;
    const change = snapshot.changes.find((item) => item.path === changePath)!;
    const save = vi.fn(async (_project: string, _path: string, receipt: unknown) => ({ 书: { items: { [_path]: receipt } } }));
    const service = new ReviewService({ repo, receiptStore: { save } as never, setReceipts: vi.fn() });

    await service.confirmParsed({
      projectPath: project.path, kind: "chapter-summary", notePath: chapterPath, note: chapter,
      expectedFieldsHash: hashReviewFields("chapter-summary", chapter), mode: "fields-only",
    });
    await service.confirmParsed({
      projectPath: project.path, kind: "change-actual", notePath: changePath, note: change,
      expectedFieldsHash: hashReviewFields("change-actual", change), mode: "fields-only",
    });
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("同批其他记录 parse/read 失败（partial/failed）不连坐自身有效的目标", async () => {
    const badPath = "书/人物/坏.md";
    const unreadablePath = "书/变化/读取失败.md";
    const files = new Map<string, { path: string; basename: string; stat: { mtime: number; ctime: number }; raw: string }>();
    files.set(entityPath, { path: entityPath, basename: "林澈", stat: { mtime: 1, ctime: 9 }, raw: entityRaw });
    files.set(badPath, { path: badPath, basename: "坏", stat: { mtime: 1, ctime: 10 }, raw: "---\ntype: character\nstate: [broken\n---\n" });
    files.set(unreadablePath, { path: unreadablePath, basename: "读取失败", stat: { mtime: 1, ctime: 11 }, raw: "---\ntype: change\nstatus: actual\nchoice: x\n---\n" });
    const project: ProjectRecord = {
      path: "书/书.md", folder: "书", title: "书", chapterFolder: "书/正文", dailyGoal: 1000,
    };
    const app = {
      vault: {
        getMarkdownFiles: () => [...files.values()],
        getFileByPath: (filePath: string) => files.get(filePath),
        read: async (file: { path: string; raw: string }) => {
          if (file.path === unreadablePath) throw new Error("EACCES unique-read-reason");
          return file.raw;
        },
        cachedRead: async (file: { path: string; raw: string }) => {
          if (file.path === unreadablePath) throw new Error("EACCES unique-read-reason");
          return file.raw;
        },
      },
      metadataCache: {
        getFileCache: (file: { path: string }) => file.path === unreadablePath
          ? { frontmatter: { type: "change", status: "actual", choice: "缓存值" }, links: [] }
          : null,
        getFirstLinkpathDest: () => undefined,
      },
    } as never;
    const repo = new NovelRepository(app);
    const snapshot = await repo.loadSnapshot(project, true, true);
    expect(snapshot.entities.some((item) => item.parseError)).toBe(true);
    expect(snapshot.changes.some((item) => item.readError)).toBe(true);
    const valid = snapshot.entities.find((item) => item.path === entityPath)!;
    const save = vi.fn(async (_project: string, _path: string, receipt: unknown) => ({ 书: { items: { [_path]: receipt } } }));
    const service = new ReviewService({ repo, receiptStore: { save } as never, setReceipts: vi.fn() });
    await service.confirmParsed({
      projectPath: project.path, kind: "entity-state", notePath: entityPath, note: valid,
      expectedFieldsHash: hashReviewFields("entity-state", valid), mode: "fields-only",
    });
    expect(save).toHaveBeenCalledOnce();
  });

  it("真实 NovelRepository 扫描出的坏 YAML 记录直接确认也不保存", async () => {
    const path = "书/人物/坏.md";
    const files = new Map<string, { path: string; basename: string; stat: { mtime: number; ctime: number }; raw: string }>();
    const raw = "---\ntype: character\nstate: [broken\n---\n正文";
    files.set(path, { path, basename: "坏", stat: { mtime: 1, ctime: 10 }, raw });
    const project: ProjectRecord = {
      path: "书/书.md", folder: "书", title: "书", chapterFolder: "书/正文", dailyGoal: 1000,
    };
    const app = {
      vault: {
        getMarkdownFiles: () => [...files.values()],
        getFileByPath: (filePath: string) => files.get(filePath),
        read: async (file: { raw: string }) => file.raw,
        cachedRead: async (file: { raw: string }) => file.raw,
      },
      metadataCache: {
        getFileCache: () => ({ frontmatter: { type: "character", state: "缓存旧状态", status: "active" }, links: [] }),
        getFirstLinkpathDest: () => undefined,
      },
    } as never;
    const repo = new NovelRepository(app);
    const snapshot = await repo.loadSnapshot(project, true, true);
    const invalid = snapshot.entities.find((item) => item.path === path)!;
    expect(invalid.parseError).toContain("YAML");
    const save = vi.fn();
    const service = new ReviewService({ repo, receiptStore: { save } as never, setReceipts: vi.fn() });
    await expect(service.confirmParsed({
      projectPath: project.path,
      kind: "entity-state",
      notePath: path,
      note: invalid,
      expectedFieldsHash: hashReviewFields("entity-state", invalid),
      mode: "fields-only",
    })).rejects.toThrow(/YAML|解析/);
    expect(save).not.toHaveBeenCalled();
  });
});
