# Writing UX A+B Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在保留 Obsidian 原生编辑器与现有文件/属性契约的前提下，实现“本章 / 资料 / 更多”写作伴侣和主区大纲双栏，并修复草稿与输入法交互安全。

**Architecture:** 不新增 view type、框架或持久化。纯导航、显示和关闭决策放入 `src/ui/interaction-model.ts`，DOM 仍由 `MoxuView` 与 Modal 薄组件渲染；复用 `VaultSnapshot`、`PropertyCenterModal` 和 `NovelRepository`。

**Tech Stack:** TypeScript、Obsidian Plugin API、Vitest、esbuild、现有 CSS 变量。

**约束:** 不自动 commit；手机专项不做；不新增业务数据、JSON、隐藏 ID 或正文改写。

---

### Task 1: 纯交互模型

**Files:** Create `src/ui/interaction-model.ts`, `tests/interaction-model.test.ts`.

- [ ] 覆盖侧栏一级页签 `write/lookup/more`、主区七页、more 到具体工具页的映射。
- [ ] 覆盖无效/已删除 `outlineChapterPath` 回退到活动章或第一章。
- [ ] 覆盖大纲搜索、卷筛选、无结果与章节计数。
- [ ] 覆盖 dirty 关闭：继续编辑、放弃、保存中不可关闭；输入法事件不触发自定义提交。
- [ ] 覆盖选区创建动作只接受非空文本，并保留原始多行选区。

### Task 2: 草稿安全

**Files:** Modify `src/ui/property-modal.ts`, `src/ui/modals.ts`; create `src/ui/draft-guard.ts`; tests for pure decisions.

- [ ] Esc 组词不关闭；dirty 关闭显示继续编辑/放弃；保存中防止重复提交。
- [ ] 保存失败保留 drafts、dirty 和焦点；版本冲突提供复制草稿与重新载入。
- [ ] TextPromptModal 同样保护非空草稿和输入法提交。

### Task 3: 写作伴侣与选区

**Files:** Modify `src/ui/view.ts`, `main.ts`, `src/ui/icons.ts`, `styles.css`.

- [ ] 侧栏显示本章/资料/更多；主区保留七工具页。
- [ ] 压缩章节 hero 和章节卡，保留完整信息按需展开。
- [ ] 人物/规则状态标注最新值；上一章标注排序语义。
- [ ] `editor-menu` 与命令把选区传入变化 evidence / 新设定名称。
- [ ] 资料打开优先复用已打开主区笔记；辅助窗格不替换写作伴侣。

### Task 4: 大纲双栏与保存反馈

**Files:** Modify `src/ui/view.ts`, `styles.css`.

- [ ] 宽屏大纲为卷/章列表 + 当前章详情；窄屏单栏。
- [ ] 选择章节只改临时状态；卷归属、状态、打开正文和完整属性保留。
- [ ] 章纲就地编辑显示保存状态；失败保留 textarea、重试和复制。
- [ ] 编辑期间外部 modify 不重绘，成功/失败后状态明确。

### Task 5: 验证与文档

**Files:** `README.md`, `DESIGN.md`, `VALIDATION.md`, `RESEARCH.md` as needed.

- [ ] `npm test`, `npm run typecheck`, `npm run build`, `node --check main.js`.
- [ ] 真实 Obsidian 桌面验证并记录未测项；不声称手机/Sync/性能已验证。
- [ ] 检查 `git diff`，确认没有用户笔记、示例夹具或无关文件被改动。
