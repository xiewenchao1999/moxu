# 暂停与恢复说明

> **2026-12-12 已收尾，本文件以下内容仅保留为暂停时的历史快照，不是当前状态。** 当前结果：20 文件 / 280 项测试通过；真实 Obsidian 核心流程已验证；见 `VALIDATION.md` 第十三轮、`feature-matrix.md` 最终索引与 `review.md` R6。剩余是矩阵中标 T/U 的逐项覆盖和长期/平台风险，不再按下方“立即续作位置”重复实施。

## 历史状态（2026-12-11 暂停）

用户要求暂时暂停，之后需要能无损继续。未执行 git commit、git push 或任何回滚。

- Task 1 功能矩阵：completed。
- Task 2 写入版本保护/路径/重排：completed。
- Task 3 正文链接/prior/上下文新鲜度：completed。
- Task 4 伏笔状态/顺序/导出：completed。
- Task 5 规则预览/缓存/before 补偿：completed。
- **Task 6 高频交互：in_progress，尚未完成，不能整体标记完成。**
- Task 7 完整验证/真实 Obsidian/性能：pending。
- Task 8 文档、最终矩阵、剩余风险与交付：pending。
- 独立 Review：未开始，`review.md` 尚未创建。

## 暂停前最后实测

- `npm test -- --reporter=dot`：19 个测试文件、262 项全部通过。
- 随后修复了 Task 6 的一个 TypeScript IME 事件类型错误。
- `npm run typecheck`：通过。
- `npm run build`：通过，`main.js` 372.6 kb。
- `git diff --check`：无 whitespace error；只有 LF→CRLF 提示。
- 这些结果不等于真实 Obsidian UI 已验证，也不等于 Task 6 已完成。

## 工作区与用户改动

- 初始已有 `example-vault/.obsidian/appearance.json` 修改，**不是本任务所改，不要回滚**。
- 根 `main.js` 被生产构建更新，属于预期构建产物。
- 本任务新增 `.trae/specs/2026-12-11-functional-audit/` 下：
  - `spec.md`：已批准需求与 AC。
  - `tasks.md`：任务队列与状态。
  - `feature-matrix.md`：完整功能矩阵初稿，最终验证状态仍待更新。
  - `RESUME.md`：本文件。
- `DESIGN.md` 已写入第十三轮需求口径；README 已更新侧栏 prior 和导出说明。
- **VALIDATION.md 尚未追加本轮记录**，不能把当前状态当作最终验收。

## Task 6 已完成的具体改动

1. `draft-guard.ts` 增加可选 `onDiscard`；属性 Modal 确认“放弃修改并关闭”时清空 dirty 并调用 `discardPropertyDraft(path)`，避免下次误恢复。
2. `property-modal.ts` 导出 `discardPropertyDraft`；关系输入在 `event.isComposing` 时不处理 Enter。
3. `view.ts` 新增 `bindSearchInput`，章节/大纲/设定/资料搜索在 composition 期间只更新查询、不重绘，compositionend 后重绘。
4. 章节卡父级 keydown 仅在 `event.target === event.currentTarget` 时打开，避免抢占内部按钮。
5. `modals.ts` ReorderModal 移动后按章节 path 和方向恢复焦点。
6. `modals.ts` ProjectModal 已接入初始值 dirty 检查和 `guardDraftClose`。

## 立即续作位置（按顺序）

1. **先检查 `modals.ts` 未完成的 ProjectModal 行为**：已加 guard，但 `saving` 仍恒为 `false`，创建请求进行中仍可触发关闭确认。需要增加 `saving` 状态并传给 guard，成功关闭/失败复位逻辑保持正确；确认初始 dirty 快照在 `autoPickChapterFolder()` 之前是否会导致“仅自动预选目录”被误判为用户修改，必要时把初始快照移到自动预选之后或记录自动基线。
2. ReorderModal 尚未接入 dirty 关闭保护与 saving 状态；需求见 Task 6。
3. ConfirmModal 取消/Esc/背景关闭的 Promise 尚未 settle。需要 `onClose` 一次性 resolve(false)，确认路径 resolve(true)，防止重复。
4. 异步失败反馈仍未统一：
   - `main.ts` 命令注册大量 `() => void this.xxx()`；导出 `exportManuscript` 会抛错，需要统一安全包装或在方法内 catch。
   - 状态菜单、arc 下拉、知识页操作等 `void` 调用需补 Notice；不要吞掉错误后假装成功。
   - 可复用 `isConcurrentModificationMessage`，但不要求所有错误都显示冲突面板。
5. 今日字数/目标仍只在 `trackWords` 写 localStorage，未轻量更新视图。增加统计监听/节点更新，不整树 render；注意 `trackWords` 当前 catch 吞错，至少不要把读取失败计为 0。
6. 复制 wikilink 仍先 Notice 成功；改为成功后提示、失败可理解。`copyTextToClipboard` 的文案是“当前草稿”，章节 wikilink 场景需允许自定义成功文案或单独处理。
7. 设置页 dailyGoal 非法输入仍静默；补即时/失焦反馈。
8. 修正低优先文案：欢迎页“新建作品即可获得目录”需以默认 scaffold 为条件；接管弹窗排序说明改为“完整唯一 order 时按 order，否则自然排序”；页脚“只写确认属性”在知识页不成立。
9. 可补的测试：放弃草稿状态、IME 事件包装、确认 Promise、reorder 结果等；真实 UI 项不能用单测冒充。

## Task 7 验证注意

- 先跑 `npm test`、typecheck、build。
- 真实 Obsidian 尚未开始；此前项目记录中的 Linux/Xvfb 环境不能假定当前 Windows 可直接复用。先探测本机 Obsidian、可用测试 vault 和现有自动化方式；不可用则逐项标 blocked。
- 若做 UI 改动，必须重新加载插件再验证，不能沿用旧 main.js 的 DOM 结论。
- 关键写路径用正文/YAML 前后哈希或 diff 证明；建议在隔离 vault 操作，不动用户真实稿件。
- 知识扫描改为每轮读取 Markdown，性能需重新测；附件仍复用二进制缓存，但移动前会重读哈希，报告中说明。
- 500 章性能需重新生成夹具，不沿用旧 249ms。

## 明确未解决/未纳入本轮完成承诺

- review decision 尚未绑定内容哈希；同路径删除重建可能继承旧授权。
- vocabulary 变化不提升规则版本，规则 provenance 仍不能完整复现分类行为。
- 规则多文件更新只有 before 指针补偿，不是完整事务日志；history 已保留。
- 文件移动检查与 rename 之间、Sync 双端并发仍无原子 no-clobber/CAS。
- 真实手稿流程、Sync、移动端、Minimal/Baseline 之外主题、长期使用均未验证。
- 不要在最终交付声称这些风险已经解决。

## 恢复命令

在仓库根目录：

```powershell
npm run typecheck
npm test -- --reporter=dot
npm run build
```

然后读本文件、`tasks.md` 的 Task 6 和 `spec.md` 的 AC-7，从“立即续作位置”第 1 项继续。
