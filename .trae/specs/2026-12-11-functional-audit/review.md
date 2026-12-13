# 墨序功能审计 - 独立复核记录

## 检查点

- [x] CP-R1: 35 个命令、主要视图/设置/隐式事件和 20 项后台能力均有矩阵记录；需求来源、代码、数据、失败模式和验证状态可定位。证据：`feature-matrix.md`。
- [x] CP-R2: YAML/正文分离版本、缺哈希 fail-closed、路径防护、重排预检与部分失败报告有回归测试。证据：`repository-write-safety`、`frontmatter`、`continuity`。
- [x] CP-R3: 正文代码/批注外的唯一链接才进入上下文；完整路径与 `.md` 短链歧义、prior 路径匹配、跨序标注和上下文哈希复核有测试。证据：`repository-scan`、`planning`、`knowledge`、`fresh-vault`。
- [x] CP-R4: 中文伏笔状态、统一排序、重复/缺失 order 与官方 Sync 冲突命名有测试。证据：`continuity`、`knowledge-adversarial`。
- [x] CP-R5: 导出阻止真实未知嵌入，保留代码中的链接/图片原文，清理普通媒体与图片，保留普通引用定义，按实际内容判空。证据：`export.test.ts` 17 项。
- [x] CP-R6: 规则预览应用 decisions；Markdown 扫描重算哈希；before 指针失败补偿有测试。证据：`knowledge`、`knowledge-repository`。
- [x] CP-R7: 草稿放弃/载入最新、IME、键盘、确认 Promise、错误反馈、复制、每日目标和字数更新已按代码路径修改；标题栏 X 绕过保护在实机复现后修复，草稿/确认/字数/IME/设置已实机主路径验证。证据：`draft-guard.test.ts`、`interaction-model.test.ts`、VALIDATION 第十三轮。
- [x] CP-R8: 最终主流程执行 `npm test`：20 files / **280 tests passed**；`npm run typecheck`、`npm run build`、`node --check main.js` 通过。
- [x] CP-R9: 真实 Obsidian 隔离 vault 的核心任务闭环已验证（新建/接管、正文+YAML、重排、导出、知识移动/撤销/规则/上下文、伏笔、草稿、主区六页、尺寸）。**状态: pass，AC-9 = 4/5（仅限已测核心任务与默认主题）**；不是“完整所有入口/真人系统 IME/视觉主题”验收，未测项逐行见 feature-matrix 与 VALIDATION。
- [x] CP-R10: 剩余风险与未验证环境写入 VALIDATION 和最终交付；未声称 Sync、移动端、真实手稿或长期试用通过。

## Review History

### Review R1
- **Result**: `fail`
- **Findings**: 独立复核提出 9 项：完整路径被 basename 化、缺哈希放行、代码/批注示例误阻导出、图片边界、reloadLatest 恢复快照、重排剩余路径、首末焦点、prior 重复、中文 open 计数，以及空泛路由测试。
- **处置**: 全部修复并补回归；`tasks.md` Issue I-R1 跟踪。

### Review R2
- **Result**: `fail`
- **Findings**: `.md` 短链歧义、代码中 Markdown 图片、普通引用定义误删、recovered 提示残留、代码/批注普通链接误注入。
- **处置**: 全部修复并补回归。

### Review R3
- **Result**: `fail`
- **Finding**: 代码中的 wikilink、Markdown 链接与图片仍被后续全局替换改写。
- **处置**: 使用代码占位符保护整段 fenced/inline code，恢复时原样放回。

### Review R4
- **Result**: `fail`
- **Finding**: 占位符还原把代码中的 `$&` 当替换模式；正文可能与占位符字面量冲突。
- **处置**: 动态选择未出现的 marker，使用函数式替换；新增 `$&` 与占位符样本文本回归。

### Review R8（独立复核与关系歧义收尾）
- **Result**: `pass-with-limits`
- **Finding**: 独立复核确认 X/地点/属性歧义修复无阻断，同时发现 `unresolved` 过滤把含 `[[ ]]` 的 `link.original` 与裸链接名匹配，导致断链漏报。
- **处置**: 改用 Obsidian `link.link` 目标并新增真实缓存形态回归；实机追加 `[[不存在的核对链接]]` 后正确进入 `unresolvedLinks`，随后恢复原文。伏笔/变化/卷的 `ambiguous:` 分支也统一为显式警告，不再伪装成缺失或有效路径。
- **Evidence**: 最终 20 文件 / 280 项测试、typecheck/build/node --check；实机无新增控制台错误。

### Review R7（对抗输入补查）
- **Result**: `pass-with-limits`
- **Finding**: `![[缺失.png]]` 仅凭扩展名被当成“可确认媒体”静默移除，违反“不静默丢内容”的口径。
- **处置**: 导出增加实际附件解析器；缺失/断链媒体指出章节并阻止，代码示例不参与；新增 2 项测试并在真实 Obsidian 验证缺失阻止、存在附件可导出。DESIGN 已先明确“扩展名 + 实际存在”两个条件。

### Review R6（2026-12-12 实机续作）
- **Result**: `pass-with-limits`（核心任务与最终自动化）；全入口、真实 IME、Sync、移动端与主题不作通过声明。
- **Findings**: 实机复现标题栏 `.modal-header-button` 绕过草稿保护；补充修复与 2 项测试。上下文复核发现地点未进入 Agent，以及 YAML 同名短链仍相信 metadataCache 选择；补齐地点关联、属性歧义 fail-closed、核对警告与 4 项回归。
- **Evidence**: 最终 280 tests、typecheck/build/node --check；真实 Obsidian 操作见 VALIDATION 表格；5,005 Markdown 链接索引中位 10.9 ms、完整知识扫描 1,827 ms。
- **Residual**: 平台并发原子性、review 内容绑定、词表版本指纹、规则完整事务、两套变化消费路径，以及全部未测环境继续保留。

### Review R5（最终定向确认）
- **Result**: `pass`（代码与自动验证范围）；真实 Obsidian UI 检查仍 `blocked`。
- **Evidence**: R4 的 `$&`/marker 修复后，`export.test.ts` 17 项通过，其中包含链接语法与特殊字符逐字保留；最终全量 270 项通过、typecheck/build/node --check 通过。
- **Residual**: 未进行新的真实 Obsidian 运行时复核，因此不把 UI 代码审查等同于实机验收；没有声称 AC-9 得分 >=4。

### Review R9（2026-12-12 原生能力与缓存）

- **Result**: `pass-with-limits`（定向缓存/YAML/写入边界）
- **Findings**: 独立只读评审先报 0 P0、2 P1、2 P2：异常 YAML 的原生回退未进知识签名；读取失败的元数据变化不能使快照失效；循环 YAML 引用使签名 JSON 抛错；`EventRef` 自身没有 `offref`。
- **处置**: 四项均修复并新增回归；同一评审复验 closed。另在实机发现项目可选哈希导致快照签名不稳定，修正为项目语义字段入签名、返回时保留最新项目哈希，并补章节数组复用回归。
- **Evidence**: 24 文件 / 314 项测试通过；5,007 条合成知识记录与 14 条对抗记录新旧扫描 0 差异；5,005 篇重复扫描 p95 275.9 ms、强制重分类 p95 883 ms、200 章刷新 p95 13.8 ms（31 次）。详见 VALIDATION 第十四轮。
- **Residual**: Obsidian 1.8.7 应用本体、移动端、Sync 双端、真实长期手稿、完整启动墙钟与 `freshReads=true` 磁盘路径未验证；后台 GC 长尾仍可能超过单次采样阈值。

## 未解决风险（不阻断代码审计收尾，但不得忽略）

1. review decision 未绑定内容 SHA-256，同路径删除重建可能继承旧授权。
2. vocabulary 变化不提升规则版本，规则 provenance 不能完整复现分类行为。
3. 规则多文件更新只有 before 指针补偿，不是完整事务日志。
4. 文件移动与 Sync 并发没有原子 no-clobber/CAS；mtime 不是跨端可靠版本。
5. 未做真实作者手稿、长期使用、Sync、移动端、本轮 Minimal/Baseline 及其他主题验证。
6. 真实 Obsidian 核心任务已在隔离库验证，但全入口、真人系统 IME、读屏、附件移动、真实磁盘故障与 500 章作品 UI 未覆盖；详见 `feature-matrix.md` 逐项索引。
