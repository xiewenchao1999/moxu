# 功能—需求—实现—验证矩阵

> 日期：2026-12-11。代码行号以本轮审计开始时工作区为准，后续以函数名为准。
> 需求来源中的 README/DESIGN 是历史声明，不等同于实现或通过证据。
> 验证状态：`U` 仅源码确认/待验证；`T` 有自动测试；`R` 已真实 Obsidian 验证；`X` 发现缺陷。下表“测试 / 状态”保留审计发现时快照；**2026-12-12 最终状态以文末“实施后闭环”与 VALIDATION 第十三轮为准**，不把历史 X 当作仍未修复。
> 共同输入：vault Markdown/YAML、Obsidian metadataCache、文件/文件夹事件；共同输出：视图、Notice、`_moxu/` 派生物或明确列出的笔记属性。除单独说明外不写正文。

## A. 命令面板（35 个，全部位于 main.ts）

| ID / 功能 | 作者目标与需求来源 | 核心实现 | 输入 → 输出 / 数据 | 主要失败模式 | 测试 / 状态 |
|---|---|---|---|---|---|
| C01 打开写作台 | 进入主工作区；README 安装 | `activateView` 264；注册 72 | 当前作品 → 主区 MoxuView | leaf 创建/恢复失败 | interaction；U/R 待验 |
| C02 打开写作伴侣 | 写作时看本章；README 写作伴侣 | `openCompanion` 276；73 | 当前章 → 右侧视图 | 无右栏 leaf、焦点错误 | interaction；U |
| C03 写作模式 | 一步打开正文与伴侣；README 少命令 | `enterWritingMode` 369；74 | 活动章/首章 → 正文+侧栏 | 无项目/章节、布局失败 | U |
| C04 新建作品 | 建立作品索引；README 接入 | `createProject`/`writeProject` 416-440；75 | 名称、目录、scaffold → project YAML/目录/Bases | 重名、非法路径、部分创建 | automation/fresh-vault；X 路径校验 |
| C05 接管作品 | 旧稿零修改接入；README 接管 | `adoptProject`/`writeProject` 421-440；76 | 现有目录 → 仅新增索引 | 目录不存在、误扫非章节、路径非法 | repository-scan/fresh-vault；U |
| C06 新建章节 | 连续写作；README 章节 | `createChapter` 约 660-700；77 | 当前项目 → chapter Markdown/order | 无项目、重名、目录失败 | automation；U |
| C07 新建伏笔 | 登记线索；README 伏笔 | `createForeshadow`；78 | 标题 → foreshadow 笔记 | 无项目/重名 | U |
| C08 新建变化 | 记录选择与后果；README 变化 | `createChange`；79 | 可选章节/人物 → change 模板 | 无项目/重名/关系格式 | changes；T/U |
| C09 当前章变化 | 从正文快速记变化 | `createChangeForActiveChapter`；80 | 活动章节 → 预填 chapter 的 change | 活动文件不是章节 | changes；U |
| C10 整理顺序 | 预览后调整手稿顺序；README 整理顺序 | `openReorder` 860；`planReorder`；81 | 当前 order → 仅变化的 order | 版本冲突、复杂 YAML、部分成功 | continuity/frontmatter/repository-write-safety；X 哈希与部分失败 |
| C11 导出干净手稿 | 生成可投稿稿；README 导出 | `exportManuscript` 914；`assertExportable`/`compileManuscript`；82 | 章节正文 → 新 Markdown | 空章/坏 YAML/嵌入丢失/覆盖 | export/manuscript；X 嵌入与空章口径 |
| C12 生成 Bases | 可选原生表/看板；README Bases | `generateBases` 933；83 | 作品配置 → 4 个 `.base` | 已存在跳过、内容/筛选错误 | U |
| C13 初始化知识库 | 新库目录与审计文件；README 知识库 | `initializeKnowledgeBase`；84 | vault → 收件箱/素材/参考/附件/`_moxu` | review 缺失时误重置、部分初始化 | fresh-vault/knowledge-repository；X 取消 Promise |
| C14 扫描知识库 | 只读看归宿/指标；README 先扫描 | `scanKnowledge`；85 | 全库文件 → knowledgeResult/警告 | 坏规则/坏 review、缓存陈旧 | knowledge/knowledge-repository；X 同 mtime 缓存 |
| C15 重建索引与标记 | 重建可删除派生物；README 派生隔离 | `rebuildKnowledge`；86 | 扫描结果 → index/marks/shards/context 元数据 | 覆盖用户文件、并发、重复入日志 | knowledge-repository；T/U，重入未测 |
| C16 生成 Agent 上下文 | 给 Agent 本章原文与约束；README Agent 交接 | `generateKnowledgeContext`；`buildChapterContextMarkdown`；87 | 章节/人物/规则/伏笔/变化 → `_moxu/context` | 旧快照、未来信息、同名 prior、误链接 | knowledge/continuity/fresh-vault；X 多项 |
| C17 生成 AGENTS 契约 | 说明读序、写入三档；README Agent | `generateKnowledgeAgents`；88 | 固定契约 → `_moxu/AGENTS.md` | 覆盖手写文件、schema 漂移 | knowledge-repository；T/U |
| C18 安装 Trae 规则 | 项目级 Agent 约束；README Trae | `installKnowledgeTraeRule` 1014；89 | 固定模板 → `.trae/rules` | 覆盖手写规则、隐藏目录写入、取消挂起 | fresh-vault；X 取消 Promise |
| C19 清空派生标记 | 撤销 marks 而不动笔记/规则 | `clearKnowledgeMarks` 1107；90 | marks.json → 空标记 | 哈希冲突、误删审计 | knowledge-repository；T/U |
| C20 编辑/预览/保存归宿规则 | 作者控制分类；README 规则重放 | `editKnowledgeRules` 约 1114；91 | candidate/rules → 预览、历史、before、新版本 | 预览忽略决定、保存中途失败、版本不唯一 | knowledge-repository；X 决定/before 指针 |
| C21 重放规则差异 | 比较前后规则目标；README 规则重放 | `replayKnowledgeRules` 1161；656-662；92 | before/current + files → diff | 忽略作者决定、陈旧缓存 | knowledge；X |
| C22 回退上一版规则 | 生成新版本恢复行为；README 回退 | `rollbackKnowledgeRules` 1144；650；93 | before → candidate 预览/应用 | before 指针丢失、版本复用 | knowledge-repository；X 同一事务缺口 |
| C23 当前章全部属性 | 中文编辑章节；README 属性中心 | `editActiveChapter`/`openChapterEditor`；94 | 活动章 → 属性表单 → 局部 YAML | 无项目/章节、旧快照、复杂结构 | property-schema/repository-write-safety；X 正文假冲突 |
| C24 当前笔记属性 | 无英文属性名编辑任意笔记 | `editProperties` 820；95 | 当前 Markdown → 表单 | 读取后变化、无哈希、未知 YAML | property-schema；X 普通笔记哈希 |
| C25 当前作品属性 | 改前提/目录/目标 | `editProjectFromCurrent`/`editProject`；96 | project YAML → 表单 | 路径非法、无作品、并发 | property-schema；X 路径校验 |
| C26 设为伏笔埋设章 | 当前章链接到伏笔 | `linkCurrentChapter("planted")` 903；97 | 活动章 + 选择 → planted | 无章节/伏笔、旧版本 | U |
| C27 设为伏笔兑现章 | 当前章链接到伏笔 | `linkCurrentChapter("payoff")`；98 | 活动章 + 选择 → payoff | 同上；不自动改状态 | U |
| C28 编辑当前章纲 | 只写 outline；README 大纲 | `editActiveOutline` 615；99 | 活动章 → 属性/章纲保存 | 无活动章、旧快照、丢草稿 | automation/repository-write-safety；X 假冲突/取消保护 |
| C29 新建卷/故事弧 | 组织可选卷弧；README 数据契约 | `createArc` 622；100 | 标题/order → arc 笔记 | 重名/无项目 | planning；U |
| C30 新建人物 | 建欲望/恐惧等卡片 | `createEntity("character")` 643；101 | 名称 → character 笔记 | 重名/无项目 | U |
| C31 新建背景 | 建故事背景 | `createEntity("background")`；102 | 名称 → background 笔记 | 同上 | U |
| C32 新建世界规则 | 建规则/限制/代价 | `createEntity("rule")`；103 | 名称 → rule 笔记 | 同上 | U |
| C33 编辑故事前提 | 可选一句话前提 | `editPremise`/`savePremise` 761；104 | project.premise → YAML | 旧版本、慢保存切项目 | automation；T/U |
| C34 选区作为变化证据 | 不离开正文记 evidence | `createChangeFromSelection`；105-109 | 编辑器选区 → change.evidence 预填 | 空选区、来源章解析 | interaction/changes；T/U |
| C35 选区新建人物 | 从文本选区建卡 | `createEntityFromSelection`；110-114 | 选区首行/全文 → 名称/正文预填 | 空选区、重名 | interaction；T/U |

## B. 全局入口与隐式行为

| ID / 功能 | 目标 / 来源 | 入口与代码 | 数据与输出 | 失败模式 / 验证 |
|---|---|---|---|---|
| B01 Ribbon | 一键开写作台；main 69 | 书本图标 → C01 | 无数据写入 | U |
| B02 设置页 | 跟随/启动/阈值/目标/Bases；`settings.ts` | 设置 → `MoxuSettingTab` | data.json、项目 dailyGoal | 非法目标静默；X；U |
| B03 编辑器右键 | 选区建变化/人物；main 116-129 | 编辑器菜单 → C34/C35，空选区禁用 | 不改正文 | U/IME |
| B04 文件树文件夹菜单 | 就地新建/接管；main 133-137 | 文件夹右键 → C04/C05 预填 | 同 C04/C05 | U |
| B05 文件树笔记菜单 | 中文属性/接管父目录；main 139-146 | Markdown 右键 → C24/C05 | 同 C24/C05 | U |
| B06 文件打开 | 字数基线、跟随作品/章节；main 149；view 92 | `file-open` | localStorage、当前作品、焦点/侧栏 | 快照旧、切换竞争；SnapshotGate 有测试 |
| B07 文件修改 | 今日字数、相关视图刷新；main 153；view 98 | `vault.modify` | 字数/localStorage、防抖重绘 | 活动章跳过重绘导致快照旧/统计不刷新；X |
| B08 创建/重命名/删除 | 文件树与链接变化后刷新；view 105-107 | vault events → scheduleRefresh | 只重读，不自动改链接 | 外部重命名锁限制；U |
| B09 启动恢复 | 初始化项目/伴侣/规则扫描；main 156-171 | onLayoutReady | 自动打开侧栏、扫描 | 失败只 console；U |
| B10 卸载 | 清理视图；main 174-176 | onunload | detach Moxu leaves | 不删除文件；U |
| B11 容器尺寸观察 | 窄栏自适应且不重建 DOM；view 108-135 | ResizeObserver | compact/默认 tab | <180px/真机未验；旧 VALIDATION |
| B12 项目切换通知 | 多视图同步；main 201-229 | listener + SnapshotGate | 防止旧扫描覆盖新项目 | snapshot-gate/repository race 测试 |

## C. 主工作区与侧栏

| ID / 功能 | 目标 / 来源 | 入口与代码 | 输入 → 输出 / 数据 | 测试 / 失败 / 状态 |
|---|---|---|---|---|
| V01 作品选择与全局菜单 | 切换作品、写作模式、刷新、导出、Bases、设置、跟随；view 295-310、433-447 | 顶部下拉/更多 | 当前 project、设置、命令 | 异步错误反馈不足；X；interaction |
| V02 主区 8 页签 | 章节/写作/大纲/变化/设定/伏笔/知识/核对；view 340-346 | tab | 各领域视图 | interaction；U |
| V03 侧栏 3 页签与更多工具 | 本章/资料/更多，窄栏渐进展示；view 205-263 | companion tab、工具网格、返回 | 工具导航 | interaction 38 项；U |
| V04 欢迎/错误/空状态 | 新建、初始化、接管当前目录、重读；view 176-185、518-540 | 空项目/加载失败 | C04/C13/C05 | 文案过度承诺；X 低 |
| V05 章节列表 | 搜索、新章、详细/紧凑、排序、状态、细节、打开、右键菜单、加载更多；view 547-665 | 章节页 | 扫描快照 → 卡片；状态写 YAML | 键盘父级抢占、失败无 Notice、100 章分页；X |
| V06 章节右键 | 打开/伴侣/属性/分屏/复制 wikilink；view 629-641 | 卡片上下文菜单 | 导航/剪贴板 | 复制失败假成功；X 低 |
| V07 大纲页 | 前提、新章/卷、搜索、卷筛选、卷进度；view 674-751 | 大纲工具栏/列表 | 查询条件、arc 分组 | interaction 过滤测试；IME 重绘；X |
| V08 章节详情与字段编辑 | 打开正文、属性、状态、arc、目标/阻力/结果/信息/钩子/摘要；view 763-817 | 大纲详情 | 局部 YAML | 旧快照、失败反馈；X |
| V09 行内章纲编辑器 | 不显式打开表单即可保存；view 451-516 | 就地 textarea、保存/取消/复制、Ctrl+Enter/Esc | 仅 outline，空章可标 outlined | automation；X 取消保护/旧快照 |
| V10 变化页 | 新建、人物筛选、来源章/人物/prior/字段/属性/打开笔记；view 828-931 | 变化列表 | change 记录导航/编辑 | changes；prior 只展示已解析路径；U |
| V11 设定页 | 六类新建、搜索、分组折叠、打开、变化筛选/新建、要点编辑；view 940-1010 | 设定页 | character/location/background/faction/item/rule | property-schema；IME；U |
| V12 资料速查 | 全库关键词搜索、分类结果、展开/打开/分屏/编辑；view 1040-1045、1332-1422 | 侧栏资料 | 本地快照搜索，不联网 | IME/同名目标；X |
| V13 本章导航与状态 | 上/下一章、章节下拉、打开正文、属性、更多；view 1073-1127 | 写作页 | 章节定位/导航 | 排序非故事时间已声明；U |
| V14 本章计划字段 | 章纲/goal/conflict/outcome/information/hook；view 1135-1168 | 写作页就地/属性入口 | 计划 YAML，非事实 | 与 summary 分离；U |
| V15 前一章与实际摘要 | 排序前一章 summary，可补写；view 1181-1192 | 写作页 | summary 成稿事实 | planning/context；排序口径需统一验证 |
| V16 视角/地点/规则/关联设定 | pov、characters、location、正文链接；view 1203-1241；`planningContext` | 写作页卡片 | 只读要点/属性设置 | YAML 链接污染、同名误配；X |
| V17 本章伏笔 | 种植/兑现角色、状态、编辑；view 1244-1265 | 写作页 | threads | 中文状态显示/判断；X |
| V18 本章变化 | 当前章 planned/actual/unclassified、新建/编辑；view 1269-1299 | 写作页 | changes | 不显示 prior，需文案区分；X 需求 |
| V19 伏笔页 | 新建、标题/属性、状态菜单、种植/兑现章节选择/清除；view 1452-1478、1582 | 伏笔页 | YAML 状态与章节链接 | continuity；中文状态；X |
| V20 知识页操作 | 扫描、重建、上下文、AGENTS、Trae、规则、回退、清空；view 1487-1529 | 知识工具栏/菜单 | C14-C22 | 异步反馈/重入；X |
| V21 知识建议列表 | 打开、接受移动、手动目录、忽略、归档、撤销标记、恢复；view 1538-1576 | 知识条目 | review 决定、文件移动、日志 | knowledge-repository；作者决定/路径复用风险；X 部分 |
| V22 核对页 | 重扫、跳知识、问题文件/定位章节、排序入口（待补）；view 1600-1643 | 核对页 | continuity/change/YAML issues | continuity/changes；重复 order/导航；X |
| V23 页脚 | 作品设置、写入边界说明；view 382-385 | 全局页脚 | 导航 | 知识页文案不成立；X 低 |

## D. 弹窗、表单与设置

| ID / 功能 | 目标 / 来源 | 代码 | 数据 / 行为 | 测试 / 风险 |
|---|---|---|---|---|
| D01 名称输入弹窗 | 新建卷/人物等，Enter 提交、多行 Ctrl+Enter；modals 26-71 | TextPromptModal | 名称 → 创建回调 | 有草稿守卫/IME；U |
| D02 作品弹窗 | 名称/作品夹/正文夹、候选目录、目录选择、scaffold；modals 110-273 | ProjectModal | 创建/接管参数 | 无 dirty 保护、排序文案不全；X |
| D03 章节/文件夹/伏笔建议弹窗 | 从现有笔记/目录选择；modals 82-89、319-331 | SuggestModal | 选择路径 | 同名完整路径由 property-schema 处理；U |
| D04 排序弹窗 | 上移/下移、取消、确认；modals 275-315 | ReorderModal | ordered paths → C10 | 无 dirty 保护、焦点丢失；X |
| D05 规则差异弹窗 | 逐文件 oldTarget→newTarget、确认；modals 343-365 | RuleReplayModal | 只读 diff → 应用回调 | 预览真实性；X |
| D06 确认弹窗 | 移动/归档/初始化等危险操作确认；modals 369-381 | ConfirmModal | Promise/onConfirm | 取消 Promise pending；X |
| D07 中文属性表单 | 文本/数字/日期/枚举/开关/列表/单选/多选、高级旧字段；property-modal、property-schema | PropertyCenterModal | 差异 YAML 保存、草稿恢复、冲突重载 | 21 schema + 12+ write tests；X 放弃草稿/IME/哈希 |
| D08 草稿守卫 | Esc/历史返回/背景点击、IME；draft-guard | guardDraftClose | 脏检查 → 放弃确认 | 名称/属性接入；X 放弃后仍恢复 |
| D09 设置项 | 跟随、启动伴侣、overdue、dailyGoal、Bases；settings 13-64 | MoxuSettingTab | data.json/project YAML | 非法目标无反馈；X |

## E. 无界面领域与后台能力

| ID / 能力 | 保证 / 来源 | 代码 | 输入 → 输出 | 测试 / 缺口 |
|---|---|---|---|---|
| E01 章节扫描与识别 | 旧稿无 YAML、type、章节目录、导出排除、读取失败；repository 197-382 | loadSnapshot | Markdown+metadata → records/invalid | 9 scan tests；链接含 YAML；X |
| E02 YAML 局部更新 | 保留正文/注释/BOM/CRLF，拒绝复杂结构；frontmatter | updateScalarProperty/updateProperties | raw+values → raw | 19 tests + 12 write safety；显式 `...` 缺口 |
| E03 链接解析与唯一性 | 完整路径、别名、锚点、同名查重；repository 48-126；properties | resolveLink/assertUniqueLinkNames | wikilink → path/missing | property/repository tests；原生重命名/Sync 不经过锁 |
| E04 字数统计与今日增量 | 中文/拉丁、排除 YAML/标题/代码、只计正增量；manuscript 116-133；word-tracker | countWords/SessionWordTracker | raw → count/localStorage | 3 tracker + manuscript tests；代码块导出资格口径冲突 |
| E05 自然/order 排序 | 全部唯一数字 order 才用 order，否则路径自然排序；manuscript 23-40 | sortChapters | chapters → ordered | planning/continuity；continuity 另起排序；X |
| E06 卷分组与进度 | arc 链接唯一来源，缺失/未分卷；planning 61-90 | arcProgress | chapters+arcs → groups | 6 planning tests |
| E07 计划/事实/最小上下文 | outline 与 summary 分离、前章 summary、pov/rules；planning 92-116 | planningContext | chapter → 侧栏上下文 | planning tests；links 污染 |
| E08 变化关系图 | actual/planned/unclassified、显式 prior、环检测；changes | changeContext/analyzeChangeContinuity | changes → 当前/前因/issues | 11 tests；生产未调用 changeContext，Agent 另实现；X |
| E09 结构/伏笔/链接核对 | 缺重 order、缺实体、断链、伏笔；continuity | analyzeContinuity | snapshot → issues | 10 tests；排序/状态/聚合缺陷 |
| E10 导出清理 | YAML/callout/注释/block ID/链接/图片清理；manuscript/export | extractBody/compileManuscript | raw → 干净 Markdown | 8 export + 6 manuscript；嵌入 fail-closed 不足 |
| E11 作品/项目发现 | 新项目索引、fresh read、慢扫描保护；repository 154-195 | findProjects | project YAML → records | repository race/scan tests |
| E12 知识分类与指标 | 类型/目录/属性/冲突/重复/孤儿/限制；rules.ts | analyzeKnowledge | KnowledgeFile[] → scan result | 36 knowledge + 4 adversarial；官方 sync 命名缺口 |
| E13 知识移动与附件保护 | 哈希复核、目标存在检查、路径校验、附件禁入正文；knowledge-repository 432-454 | moveNote | path+hash+folder → rename | 30 repository tests；原子 no-clobber 平台限制 |
| E14 review 决定 | append-only、坏记录 fail-closed、newPath 映射；knowledge-repository 162-180；rules 283-404 | parseDecisions/latestDecisions | review.md → 状态/目标 | knowledge tests；决定未绑定内容哈希 |
| E15 规则 schema/版本/历史 | 条件校验、单调版本、history、before、回退；rules/rule-validation/repository | parse/applyRuleUpdate | candidate → rules + audit | 多测试；词汇变化不入指纹、before 中途失败 |
| E16 派生写入保护 | 只覆盖可信 generated 标记、JSON 顶层身份、CAS；knowledge-repository 280-309 | writeGenerated | generated file + content | repository tests；非原子平台限制 |
| E17 索引分片与确定性 | 作品/域 shard、稳定 JSON/Markdown、删除陈旧派生物；rules/repository/agent | rebuild/write artifacts | scan → `_moxu/index*` | byte-stability/fresh-vault tests |
| E18 Agent 契约与 CLI 词表 | 读序、写入档位、查询命令；agent.ts/vocabulary.ts | renderAgentsContract/renderTraeRule | 静态契约+词表 | schema/knowledge tests；文档需随行为更新 |
| E19 上下文文件命名/清理 | order/title/path hash，只删本目录生成文件；context.ts 108 | contextFileName | chapter → filename | knowledge/fresh-vault；旧快照问题 |
| E20 性能限制 | 5000 文件/20MB 停上下文，20000 建议外部搜索；rules 599-607 | limits | 文件规模/字节 → 能力开关 | 1 项阈值测试；500 章新基准未做 |

## 文档差异与复杂度标记

- `README` 说“写作页显示本章人物变化”，未明确侧栏不显示 prior；Agent 才显示显式前因。属于需求表达不完整，不应让两侧行为暗中分叉。
- `DESIGN` 已知 mtime 不是完整 CAS，但生产 order/普通笔记路径仍只传 mtime；实现未达到用户“所有写入 SHA-256 + 并发复核”的硬约束。
- `VALIDATION` 的 240 项测试与本轮基线一致，但不能证明真实 Obsidian 全流程；本轮开始时最新桌面验证也明确保留未测路径。
- `changeContext` 与 Agent 上下文存在两套 prior 匹配逻辑，属于重复实现；本轮统一路径匹配，但不扩张成新的关系图模块。
- 核对页、知识页存在重复“重扫/刷新”入口，暂不判定应删除；先修复反馈和可行动性，避免无证据削减入口。
- 未发现死命令或完全未注册的“幽灵 tab”；是否长期无人使用没有遥测或真实使用记录，不能下结论。

## 实施后闭环（2026-12-12）

代码定位改为函数名；测试数为最终 **20 文件 / 280 项**。`R-API/DOM` 指真实 Obsidian 中经 API 与 DOM 事件驱动，不等同真人长期试用。完整操作、环境和限制见 `VALIDATION.md` 第十三轮。

### 命令与入口

| 范围 | 最终实现 / 证据 | 状态 |
|---|---|---|
| C01–C03 | `activateView`、`openCompanion`、`enterWritingMode`；命令注册和视图加载无错误，实机主/侧栏有两个 view leaf、写作页可切换 | R 部分；未逐项验证所有窗口布局 |
| C04–C06 | `ProjectModal`/`writeProject`/`createChapter`；新建项目+4 Bases+章节，接管无 YAML 旧稿且原文不变 | R；路径安全与校验另有 T |
| C07–C09、C26–C28、C33–C35 | 新建伏笔、planted/payoff、属性/章纲保存有实机或 T；选区与菜单只有源码/既有 automation/interaction 覆盖 | C07/C26/C27/C28 R；其余 T/U，未声称逐个实机 |
| C10、C11、C23–C25 | 重排预览/取消/确认、导出、属性保存与冲突均实机；版本预检/路径/YAML 边界 T | R + T；提交中失败为故障注入 |
| C12 | 新建项目生成 4 个 `.base`；已有文件跳过及失败提示由代码/T覆盖 | R 主路径 |
| C13–C22 | 知识扫描、重建、上下文、AGENTS、移动取消/确认/拒移、规则预览/保存/回退实机；Trae 规则安装、清空 marks、重放弹窗未逐项点击 | R 主链；C18/C19/C21 部分 T/U |
| C29–C32 | 卷/人物/背景/规则创建仍复用 TextPrompt+create+属性表单，未逐个实机；路径与 schema T | T/U |
| B01–B12 | 设置非法目标、字数、搜索 IME、文件刷新/项目竞争有 R 或 T；Ribbon、文件树/编辑器菜单、启动/卸载未逐项实机 | 部分 R/T；未全覆盖 |
| V01–V23 | 主/侧栏页签、章节卡、搜索、写作页、伏笔、核对与容器尺寸有实机/DOM 证据；其余按钮菜单未逐项点击 | 部分 R；完整视觉/鼠标验收仍有限 |
| D01–D09 | 作品/重排/属性/确认弹窗实机；标题栏 X 漏洞已修复；RuleReplay、Suggest、FolderSuggest 未逐项操作 | 主路径 R + T |

### 后台能力与数据保证

| ID | 最终状态 | 证据 / 剩余边界 |
|---|---|---|
| E01–E03 | 已修复并 T | YAML/正文分离版本、缺哈希 fail-closed、路径穿越、显式完整路径、正文与属性短链歧义；别名索引每轮重建。原生重命名/Sync 并发仍无原子 CAS |
| E04–E08 | 已修复并 T/R | 中文伏笔状态、统一排序、prior 路径去重、地点上下文；变化图仍有两套消费路径，未做新关系图模块 |
| E09–E11 | 已修复并 T/R | 不完整 order 不误报倒序、重复聚合、重排逐项预检和失败清单；旧稿接管与项目发现主路径 R |
| E12–E18 | 已修复并 T/R | 扫描重读 SHA-256、规则 decisions/newPath、before 补偿、移动哈希复核、审计与派生物保护；review 未绑内容哈希、vocabulary 版本指纹、跨文件事务仍是剩余风险 |
| E19–E20 | T/R + 新性能数据 | 上下文重复生成一致、陈旧正文拒绝；500 章纯函数基准与 5,005 Markdown 实机索引/扫描已重测，未测 500 章 UI |

### 改进项验收、影响与回退

| 批次 | 作者场景 / 可观察失败 → 修改后行为与验收 | 旧稿、原生交互、安全与性能影响 | 明确不做 / 回退 |
|---|---|---|---|
| 写入版本与重排 | 连续正文保存被旧哈希误拦，或 YAML 被旧表单覆盖；重排部分失败只报数量。→ YAML 前缀/正文分离校验，缺版本拒绝；重排预检并逐项报告。证据：write-safety/frontmatter/continuity，实机 YAML 冲突与三章重排 | 不迁移旧稿、不重写正文；增加元数据哈希与写前读取；非跨文件事务 | 不做自动合并/原子回滚。回退：还原本批 `repository/frontmatter/continuity/main` 与构建；无数据格式迁移 |
| 正文与上下文真实性 | 代码示例/同名短链/prior 串线污染 Agent，上下文可能使用旧正文，地点缺失。→ 只取真实正文证据，歧义停止猜测，prior 按路径，生成前复核 SHA-256，显式地点入包。证据：repository-scan/planning/knowledge/fresh-vault，实机地点/歧义/陈旧拒绝 | 原 YAML 不改写；每轮建立链接名索引，5,005 文件中位 10.9 ms；不注入全库设定 | 不做剧情推断/关系图重写。回退：还原 `repository/context/planning/changes` 等；`_moxu/context` 可删除重建 |
| 导出、顺序与伏笔 | 未知嵌入/缺失图片可能静默消失，代码链接被改，中文状态与不完整 order 误报。→ 真实未知嵌入和缺失附件阻止，存在媒体/图片按策略清理，代码原样；统一排序和状态归一化。证据：export 19 项、continuity 18 项与实机导出 | 导出只新增唯一文件，不覆盖；不改原稿；检查每章嵌入与附件解析 | 不展开 transclusion、不自动修伏笔状态。回退：还原 `manuscript/export/continuity/changes`；已生成导出文件由作者决定保留/删除 |
| 知识规则与恢复 | 预览忽略作者决定、同 mtime 旧缓存、before 失败丢指针。→ decisions/newPath 一致，实际读取重算哈希，失败补偿并保留 history。证据：knowledge 40、repository 32 项与实机移动/撤销/回退 | 不改作者笔记正文/YAML；扫描增加实际 I/O，5,005 文件完整扫描一次 1,827 ms；审计 append-only | 不做完整 WAL/Sync 原子锁。回退：还原 `knowledge/*`；保留 `_moxu/review/log/rules.history`，派生物可重建 |
| 高频交互 | X 关闭丢草稿、IME 误提交、焦点丢失、确认悬挂、错误无提示、字数不更新。→ 统一关闭确认与放弃清理，IME/焦点/Promise/Notice/设置/局部统计修复。证据：draft-guard 2、interaction 38 项与实机主路径 | 使用原生控件和主题变量；不改变正文自动保存；只更新统计节点 | 不重做视觉/不引入新 UI 框架。回退：还原 `ui/*`、`main.ts` 与构建；草稿仅存会话内存，不落第二份正文 |
| R6–R8 对抗补查 | 地点缺失、属性同名误配、缺失媒体、断链漏报。→ 地点入包，所有关键关系歧义显式警告，缺失附件阻断，按 `link.link` 恢复断链报告。证据：新增回归与真实 Obsidian 反例 | 每轮一次文件名/别名索引；原始 YAML 与链接不变；错误可见但不自动改名 | 不自动解决同名冲突、不猜目标。回退：还原对应批次；旧稿仍可由 Obsidian 原生属性面板手动修正 |

### 本轮问题清单（按优先级）

**已修复并有证据**

1. **数据安全/P0**：缺哈希或仅 mtime 可能放行旧表单；YAML 与正文共用哈希导致误冲突；重排缺少逐项预检，部分失败只报数量；项目/导出路径可越界。位置：`src/vault/repository.ts`、`src/domain/frontmatter.ts`、`src/domain/continuity.ts`。证据：`repository-write-safety`、`frontmatter`、`continuity`，实机 YAML 冲突与重排。
2. **上下文事实/P0**：正文代码/批注示例被当真实链接；同名短链或别名可能误收；prior 按标题串线/重复；上下文扫描后正文可变；地点完全缺失。位置：`repository.ts`、`knowledge/context.ts`。证据：`repository-scan`、`knowledge`、`fresh-vault`，实机地点与歧义样本。
3. **核心流程/P1**：导出误阻真实嵌入或误删图片/引用、代码链接被后续替换、空章误判；伏笔中文状态与 order 误报；规则预览忽略 decisions、缓存陈旧、before 指针失败无补偿。位置：`manuscript.ts`、`export.ts`、`changes.ts`、`continuity.ts`、`knowledge/rules.ts`、`knowledge-repository.ts`。证据：对应测试与实机导出/伏笔/规则流程。
4. **高频交互/P1–P2**：标题栏 X 绕过草稿保护；放弃后仍恢复；IME、键盘事件源、重排焦点、Confirm Promise、异步错误、复制成功提示、每日目标、今日字数局部刷新和文案问题。位置：`main.ts`、`ui/*`。证据：`draft-guard` 2 项、`interaction-model` 38 项及实机主路径。

**未修复 / 进入待办（不宣称已解决）**

| 严重度 | 问题 / 代码位置 | 影响 / 触发条件 | 本轮为何不做 |
|---|---|---|---|
| 高（平台限制） | 文件移动检查与 rename、Sync 双端并发之间无原子 no-clobber/CAS；`src/vault/knowledge-repository.ts` `moveNote`，`src/vault/repository.ts` `assertVersion` | 双端同时移动/改同一笔记仍可能覆盖或冲突；mtime 非跨端可靠版本 | 不能用现有 Obsidian API 假装解决；本轮保留哈希复核与审计，未扩大为新同步系统 |
| 中 | review decision 未绑定内容 SHA-256；`knowledge-repository.ts` `appendDecision`/`parseDecisions`，`src/knowledge/rules.ts` 决定合并 | 同路径删除重建可能继承旧归档/忽略/route 授权 | 需设计迁移与作者可见确认，避免改变 append-only 审计语义 |
| 中 | vocabulary 变化不提升规则版本；`knowledge-repository.ts` `previewRuleUpdate`，`src/knowledge/rules.ts` provenance | 修改词表后旧 `ruleId@version` 不足以复现全部分类行为 | 需要词表指纹/版本契约和旧索引迁移，不属于本轮最小修复 |
| 中 | 规则多文件更新只有 before 指针补偿；`knowledge-repository.ts` `applyRuleUpdate`/`writePreviousRules` | 多文件写入中途磁盘失败仍需人工从 history 恢复 | 已覆盖最常见 rules.json 失败补偿；完整 WAL/恢复 UI 是独立工程 |
| 低–中 | `src/domain/changes.ts` `changeContext` 与 `src/knowledge/context.ts` 两套变化消费路径 | 未来修改可能再次出现展示口径分叉 | 本轮只统一路径匹配和 prior 边界，不做全量关系图重构 |
| 待证据 | `src/ui/view.ts` 知识/核对/章节/写作页重复刷新与属性入口 | 无遥测和真实使用记录，不能判定“无人使用”或应删除 | 不凭“看起来复杂”削减作者入口；需真实使用反馈 |

### 需求前后对照与“不做”

- 前：属性保存以整文件/mtime 为准。后：YAML 前缀与正文分离；旧正文保存不冲突，YAML 外部变化拒绝；缺版本 fail-closed。
- 前：链接解析可能相信缓存选择，prior 按标题匹配。后：正文/属性短链多命中均不猜测，完整路径精确；prior 只按已解析路径，跨序前因显式标注。
- 前：Agent 缺地点，规则只看正文链接。后：显式地点进入本章包，未关联地点和未链接规则不注入。
- 前：导出与伏笔状态/order 边界有误。后：未知笔记嵌入阻止、媒体清理与代码保护；中文状态归一化，不完整 order 不作确定倒序。
- 前：知识预览/缓存/失败恢复有缺口。后：decisions 一致、内容实际读取、before 失败补偿。
- 前：标题栏 X 等交互可丢草稿。后：统一确认、放弃清恢复、IME/焦点/错误反馈/字数更新闭合。

**明确不做**：AI 自动剧情推断、正文改写、运行时网络/遥测、私有剧情数据库、第二份正文存储、强制写作模板、复杂评分/dashboard、全量框架替换、无关模块拆分、自动批量移动/改名、自动改伏笔状态、跨文件原子事务的虚假承诺。回退方式：还原本轮源码与构建产物即可；新增审计数据只在 `_moxu`/review/history，测试隔离目录可直接删除，未迁移或重写真实手稿。

### 差异分类与对抗输入覆盖

| 审计分类 | 结论 |
|---|---|
| 文档有但代码没有 | 对照实际注册的 33 个命令面板命令 + 2 个编辑器回调、视图 tab、设置与后台模块，未发现完全未注册的“幽灵命令/tab”。历史文档中的旧性能数字和“真实 UI blocked”已被本轮 VALIDATION 明确取代，不再当作当前能力 |
| 代码有但文档未写 | 初审发现侧栏 prior 边界、导出真实嵌入/媒体策略等文档不完整，已更新 README/DESIGN；本轮新增地点入包、属性歧义、缺失附件阻断、标题栏 X 保护也已写入。其余内部函数不要求逐一向作者文档暴露，均在本矩阵定位 |
| 入口存在但流程走不通 | 已修复标题栏 X 绕过草稿、ConfirmModal 取消悬挂、错误 Promise 无反馈、断链漏报等实际问题。当前未发现已知完全不可达的主入口；标 `T/U` 表示本轮未逐项运行，不表示已证实损坏或已通过 |
| 重复入口 | 核对页/知识页的重扫、章节/大纲/写作页的属性与排序入口存在重复；它们服务不同作者位置，未发现可证明应删除的重复。保留并统一反馈，不以“功能多”为由擅自削减 |
| 长期无人使用/过度复杂 | 无遥测、真实使用频率或作者长期记录，不能判定“无人使用”。知识规则、分片、变化图的维护成本已标为待观察；未做无证据删除 |

| 要求主动覆盖的输入 | 证据位置 / 结果 |
|---|---|
| 无 YAML、非法/复杂 YAML、BOM/CRLF/注释/`...` | `repository-scan`、`frontmatter`、`knowledge-adversarial`；实机两篇无 YAML 旧稿接管原文不变；非法结构 fail-closed，未知复杂字段只读 |
| 重复/缺失 order、同名笔记、别名与特殊 wikilink | `continuity`、`planning`、`repository-scan`、`properties`、`property-schema`；实机同名地点歧义与完整路径恢复、断链恢复；别名/锚点保留原文 |
| 外部修改、重复执行、取消保存、草稿冲突 | `repository-write-safety`、`knowledge-repository`、`draft-guard`；实机 YAML 冲突、重复导出/上下文/移动/排序、取消移动/重排、X 继续编辑与放弃 |
| 导出目录嵌套、断链、缺失附件、未知嵌入、代码/批注 | `repository-scan`、`export` 19 项；实机未知嵌入与缺失 PNG 阻断、真实 PNG 清理、代码示例保留；嵌套导出目录不被再次吸入章节 |
| Sync 冲突副本 | `knowledge-adversarial` 覆盖官方 `name.sync-conflict-YYYYMMDD-HHMMSS.md` 与既有 conflicted copy/冲突副本；未做真实 Sync 双端同步 |
| 批量写入失败与恢复 | `continuity` 故障注入列出已完成/失败/未完成及旧 order；规则 before 写入失败补偿；移动前 SHA-256、目标存在与 review 审计检查。均非跨文件原子事务 |

### 逐项最终状态索引

`R`=真实 Obsidian 操作覆盖主路径；`R部分`=只覆盖该入口/能力的一部分；`T`=自动测试覆盖；`U`=本轮未做运行时逐项验收。每行对应上方同 ID 的目标、代码、输入输出与失败模式。

| ID | 状态 / 证据 | ID | 状态 / 证据 |
|---|---|---|---|
| C01 | R部分：视图加载/主区 leaf；未逐项点 Ribbon | C19 | T/U：一键清空 marks 有测试，未实机点击；单条 revoke/restore 已实机 |
| C02 | R部分：侧栏 leaf 与写作页 | C20 | R核心：预览不改盘、保存/history；非完整鼠标流程 |
| C03 | T/U：布局函数未逐项实机 | C21 | T/U：重放 preview 有测试，未点弹窗 |
| C04 | R：新建项目、目录与 Bases | C22 | R核心：拒绝缺失 before、保存与回退 |
| C05 | R：两篇无 YAML 旧稿原文不变 | C23 | R：章节属性保存与 YAML 冲突 |
| C06 | R：新建第一章并打开 | C24 | T/U：普通笔记哈希有测试，未单独实机 |
| C07 | R：新建“审计伏笔” | C25 | T/U：项目字段/路径测试，未单独操作表单 |
| C08 | R部分：合成 actual 变化进入上下文；创建 Modal 未实机 | C26 | R：登记 planted |
| C09 | T/U：同 C08 | C27 | R：登记 payoff |
| C10 | R：预览/取消/确认/无变化重执行 | C28 | R：章纲表单与草稿放弃 |
| C11 | R：重复导出、代码/批注/未知嵌入/缺失附件/真实附件 | C29 | U：复用创建弹窗，未逐项实机 |
| C12 | R：新项目 4 个 Bases | C30 | U：同 C29 |
| C13 | T/U：初始化/fresh-vault 测试，未重建知识库 | C31 | U：同 C29 |
| C14 | R：多次扫描与 5,005 文件扫描 | C32 | U：同 C29 |
| C15 | R：rebuildIndex 成功 | C33 | T/U：premise 自动化测试 |
| C16 | R：上下文一致、陈旧拒绝、地点/歧义 | C34 | T/U：选区与 changes 测试 |
| C17 | R：AGENTS.md 生成 | C35 | T/U：选区解析测试 |
| C18 | T/U：Trae 规则安装/防覆盖测试 |  |  |

| ID | 状态 / 证据 | ID | 状态 / 证据 |
|---|---|---|---|
| B01 | U：Ribbon 未点击 | B07 | R部分：modify 触发字数；活动章跳过整树刷新 |
| B02 | R：dailyGoal 错误/恢复 | B08 | T/U：事件刷新代码，未逐项模拟外部增删改名 |
| B03 | T/U：菜单注册/选区测试 | B09 | R部分：重启后插件与项目恢复；未验证自动侧栏选项组合 |
| B04 | U：文件夹菜单未点击 | B10 | U：未实机卸载 |
| B05 | U：笔记菜单未点击 | B11 | R：300/700/1400 px 与 compact |
| B06 | R部分：文件修改/字数；跟随切换未专项 | B12 | T/R：SnapshotGate 测试与实机项目切换 |

| ID | 状态 / 证据 | ID | 状态 / 证据 |
|---|---|---|---|
| V01 | R部分：项目/视图状态；未遍历菜单 | V13 | T/R：path 解析、边界、过期目标、队列与项目切换回归；1.15.1 双布局/连点/草稿/重启实测；当前兼容下限为 1.15.0，1.15.0 本体未单独实测 |
| V02 | R部分：章节/核对等页；非八页逐一点击 | V14 | T/U：计划字段与保存测试 |
| V03 | R部分：侧栏写作页/工具导航 | V15 | T：前章 summary/原文测试 |
| V04 | T/U：欢迎/错误/空状态未逐态制造 | V16 | T/R：地点与链接边界；侧栏卡片未逐项截图 |
| V05 | R：章节卡、搜索、排序入口 | V17 | T/R：伏笔状态与链接；页内操作未逐项 |
| V06 | T/U：键盘/复制逻辑，未实测剪贴板权限 | V18 | T/U：changes 测试 |
| V07 | R部分：大纲搜索 IME；筛选未逐项 | V19 | T/U：伏笔页本身未逐项点击 |
| V08 | T/U：详情字段与 YAML 写入测试 | V20 | R核心：知识动作 API；按钮未逐项 |
| V09 | T/U：行内编辑自动化；属性表单章纲保存已 R，行内 textarea 未单独实机 | V21 | R核心：接受移动/取消/审计、revoke/restore；忽略/归档未逐项 |
| V10 | T/U：变化关系测试 | V22 | R部分：核对页渲染；歧义警告为 T |
| V11 | T/U：设定 schema/搜索逻辑 | V23 | U：页脚文案代码审查，未逐页核对 |
| V12 | T/U：搜索逻辑；资料速查未专项 |  |  |

| ID | 状态 / 证据 | ID | 状态 / 证据 |
|---|---|---|---|
| D01 | R：新建章节/伏笔输入框 | D06 | R：取消与 X 均 resolve false |
| D02 | R：新建/接管与 dirty 基线 | D07 | R：属性保存、冲突、IME、草稿 |
| D03 | R：伏笔建议选择；其他 Suggest 未逐项 | D08 | R/T：X、背景/Esc 代码与实机 X |
| D04 | R：移动、焦点、取消、确认、重执行 | D09 | R：dailyGoal 行内错误 |
| D05 | T/U：差异预览逻辑；弹窗未点击 |  |  |

| ID | 状态 / 证据 | ID | 状态 / 证据 |
|---|---|---|---|
| E01 | T/R：扫描、旧稿、非法/复杂 YAML 测试 | E11 | T/R：项目发现与切换 |
| E02 | T/R：YAML 前缀/正文哈希与真实冲突 | E12 | T/R：分类、指标、Sync 命名与实机扫描 |
| E03 | T/R：完整路径、正文/属性歧义 | E13 | T/R：移动哈希、取消/重复/审计；原子性限制保留 |
| E04 | T/R：countWords/tracker 与今日字数 | E14 | T/R：decisions/newPath；内容绑定仍未做 |
| E05 | T/R：统一排序与重排 | E15 | T/R：版本/history/before 补偿；非完整事务 |
| E06 | T：卷分组与进度 | E16 | T：生成头/JSON/CAS 保护 |
| E07 | T/R：计划/事实、地点与边界 | E17 | T/R：确定性索引/分片 |
| E08 | T：变化/prior/环检测 | E18 | T/R：AGENTS 生成与契约测试 |
| E09 | T/R：顺序/伏笔/链接核对 | E19 | T/R：命名、清理、重复生成一致 |
| E10 | T/R：导出清理与真实阻断 | E20 | T/R：阈值测试与新规模实测；无 UI 性能承诺 |

### 原始需求来源、入口与失败模式补全

C01–C35 原表已在“作者目标与需求来源”列逐项给出 README/DESIGN 线索，并含入口、代码、输入输出、写入数据、失败模式和测试。以下补齐 B/V/D/E 的来源与入口；其“输入→输出、读写数据、失败模式、代码与测试”见原行，最终 R/T/U 见上一索引。来源是审计线索，不代表历史文档已被实现证明。

| ID | 原始需求来源 | 用户入口 / 触发 | 关键失败模式（原行未单列部分） |
|---|---|---|---|
| B01 | README 安装与写作台入口；DESIGN 第五轮少命令 | 左侧 Ribbon 书本图标 | 无 leaf、视图恢复失败 |
| B02 | README 设置；DESIGN 第八/九轮交互 | 设置 → 墨序 | data.json 保存失败、非法目标、下拉项目失效 |
| B03 | README“从正文选区建立记录” | 编辑器右键两项；C34/C35 | 空选区、非章节、来源解析失败 |
| B04 | README 文件树就地操作；DESIGN 第五轮 | 文件夹右键“新建/接管” | 预填路径错误、目录不存在、重复索引 |
| B05 | 同上 | Markdown 文件右键“属性/接管父目录” | 非 Markdown、无版本、父目录多作品 |
| B06 | README 字数与跟随；DESIGN 第七轮 | 打开文件、切换活动编辑器 | 读取失败、旧项目计数、跟随竞争 |
| B07 | README 今日目标；DESIGN 第十三轮轻量刷新 | vault.modify、正文自动保存 | 监听重入、旧快照、localStorage 不可用 |
| B08 | DESIGN 第七/十一轮自动刷新 | vault create/rename/delete | 防抖竞态、失效摘录、链接未及时更新 |
| B09 | README 启动自动打开伴侣；DESIGN 第七轮 | onLayoutReady | 项目丢失、侧栏恢复失败、启动扫描慢 |
| B10 | README“卸载不删除文件” | 禁用/卸载插件 | leaf 未 detach、监听器残留；不触碰笔记 |
| B11 | DESIGN 第九/十二轮桌面适配 | 窗格/容器 resize | ResizeObserver 缺失、宽度 0、重复 render |
| B12 | DESIGN 多作品与 SnapshotGate | 切换作品、后台扫描返回 | 旧请求覆盖新项目、扫描路径失效 |
| V01 | README 写作台；DESIGN 第五/七轮 | 顶部项目下拉、右上全局菜单 | 切换失败、导出/Bases/设置异步错误 |
| V02 | README 八个工作页；DESIGN 第三/七轮 | 主区 chapters/write/outline/changes/bible/threads/knowledge/checks | 页签状态丢失、计数错误、窄栏不可达 |
| V03 | README 写作伴侣；DESIGN 第七轮 | 右侧“本章/资料/更多”、工具网格、返回 | companionTool 状态错乱、窄栏默认页抢占 |
| V04 | README 从零开始/接管；DESIGN 第十三论文案 | 无项目、读取失败、空列表 | 错误被吞、欢迎语承诺不存在的 scaffold |
| V05 | README 章节列表与整理顺序 | 章节页搜索/新建/密度/排序/卡片 | 过滤状态、分页、状态写入失败、键盘抢占 |
| V06 | README 章节右键；DESIGN 第八轮 | 卡片右键菜单 | 复制失败仍提示、打开/分屏目标错误 |
| V07 | README 大纲与卷；DESIGN 第二/六轮 | 大纲页搜索、卷筛选、章节列表 | 筛选遗漏、arc 路径歧义、IME 重绘 |
| V08 | README 章纲到正文；DESIGN 第六/十三轮 | 大纲详情字段、属性按钮 | 计划/事实混写、旧快照、保存失败 |
| V09 | README 行内章纲；DESIGN 第八轮 | 写作页/大纲 textarea、保存/取消/Ctrl+Enter/Esc | 未保存关闭、空章状态、保存竞争 |
| V10 | README 人物变化链 | 变化页筛选、新建、来源/人物/prior | 同名 prior、缺来源、环、状态误判 |
| V11 | README 设定与六类笔记 | 设定页分组、搜索、新建、要点编辑 | 类型遗漏、折叠状态、复杂 YAML |
| V12 | README 资料速查；DESIGN 第七轮 | 侧栏“资料”搜索与结果 | IME、同名歧义、过期摘录、打开目标错误 |
| V13 | README 本章导航 | 上/下一章、章节下拉、打开正文；reveal 后显式激活 leaf；按 path 解析相邻章；首末章提示与位置；脏章纲禁止重建；过期 path 提示 | 顺序口径、活动章不在快照、无章节、堆叠标签 activeLeaf 陈旧、连点、改名/删除后点击；1.15.0 本体与多窗口未单独实测 |
| V14 | README 计划字段表 | 写作页章纲/目标/阻力/结果/信息/钩子 | 把 plan 当 summary、局部写入失败 |
| V15 | README 前一章实际摘要；DESIGN 第十三轮 | 写作页前一章卡、补 summary | 缺摘要时误用 outline、跨序误解 |
| V16 | README 地点/人物/规则边界 | 写作页 pov/characters/location/rules 卡 | YAML 链接污染、同名误配、把 state 当历史 |
| V17 | README 伏笔登记/兑现 | 写作页伏笔卡与状态操作 | 中文状态、错误章节路径、自动改状态 |
| V18 | README 本章变化 | 写作页 planned/actual 列表、新建/编辑 | planned 当事实、prior 展示差异 |
| V19 | README 伏笔页 | 伏笔列表、状态菜单、种植/兑现选择/清除 | 清除关联无确认、旧 expected、链接歧义 |
| V20 | README 知识库操作 | 知识页扫描/重建/上下文/AGENTS/规则/回退菜单 | 重入、部分成功、错误 Notice、派生物误覆盖 |
| V21 | README“再决定” | 知识建议卡接受/选目录/忽略/归档/恢复/撤销标记 | 取消悬挂、移动后审计失败、路径复用、重复移动 |
| V22 | README 核对问题清单 | 核对页重扫/排序/问题定位/知识跳转 | 重复/缺失 order 误报、无效章节导航 |
| V23 | README 数据边界；DESIGN 第十三论文案 | 所有工作台页脚 | 知识页仍显示“只写确认属性”等不成立文案 |
| D01 | README 新建卷/人物/伏笔/变化 | 各创建命令的名称 Modal | 空名称、重名、保存中关闭、IME Enter |
| D02 | README 新建/接管作品 | C04/C05、文件树/设置入口 | 路径非法、目录不存在、自动预选造成脏基线 |
| D03 | README 选择章节/人物/目录 | 章节、伏笔、目录 FuzzySuggest | 同名、空列表、取消后 Promise 不 settle |
| D04 | README 整理顺序 | C10 → ReorderModal → 确认写入 | 移动越界、焦点丢失、脏关闭、部分失败 |
| D05 | README 规则重放/回退 | C20–C22 差异 Modal | 差异不应用 decisions、空差异误导、重复提交 |
| D06 | DESIGN 危险操作确认 | 移动、归档、清关联、初始化缺 review | 取消/Esc/X/背景 Promise 悬挂、重复 resolve |
| D07 | README 中文属性中心 | C23–C25、实体/伏笔/变化/卷编辑 | 复杂 YAML、旧版本、草稿恢复/放弃、关系歧义 |
| D08 | DESIGN 第八/十三轮草稿保护 | Modal 取消、Esc、历史返回、背景、标题栏 X | 绕过关闭、IME 中关闭、保存中误关、恢复残留 |
| D09 | README 设置与每日目标 | 设置页 | 非法值静默、失焦恢复错误、保存失败 |
| E01 | README 旧稿兼容；DESIGN 数据契约 | 启动/刷新/切换作品/扫描 | 无 YAML、非法/复杂 YAML、导出目录嵌套、读取失败 |
| E02 | README“只改指定 YAML”；DESIGN 第十三论 | 所有属性/order/前提保存 | BOM/CRLF/注释/`...` 破坏、旧表单覆盖、并发 |
| E03 | README 链接名查重；DESIGN 第十三论 | 链接解析、新建/aliases、上下文与核对 | 同名文件/别名、特殊 wikilink、断链、原生重命名绕过锁 |
| E04 | README 今日字数；DESIGN 第十三论 | 文件 modify、打开章节 | YAML/代码误计、负增量、localStorage 异常 |
| E05 | README 排序与旧稿自然顺序 | 章节列表、连续性、导出、上下文 | 重复/缺失 order、数字字符串、自然排序不一致 |
| E06 | README 卷弧与进度 | 大纲页、arc 字段 | 多 arc/断链、缺卷、进度分母错误 |
| E07 | README 计划/事实/前章/关联设定 | 写作页与 Agent 上下文 | 计划当事实、YAML 注入、全库设定噪声、state 时间误读 |
| E08 | README 变化链与 explicit prior | 变化页、核对、Agent | 同名串线、环、缺来源、跨序 prior 误导 |
| E09 | README 结构核对 | 核对页、伏笔页、页签计数 | 顺序/状态/链接/变化误报或漏报 |
| E10 | README 干净导出 | C11 | 未知嵌入、图片/引用、代码占位符冲突、空章、覆盖 |
| E11 | README 多作品与自动跟随 | 启动、项目下拉、文件打开 | 项目索引缺失、旧请求覆盖、路径漂移 |
| E12 | README 知识分类/体检 | C14、自动扫描 | 坏规则/词表/review、Sync 命名、缓存陈旧、规模限制 |
| E13 | README 单条移动与附件保护 | C20/V21 接受或手动选目录 | 哈希变化、目标存在/越界、附件入正文、审计缺失、rename 竞争 |
| E14 | README 作者决定 append-only | 忽略/归档/恢复/route/revoke | 坏记录、伪造 newPath、同路径重建继承、决定丢失 |
| E15 | README 规则版本/历史/回退 | C20–C22 | 非法 schema、版本复用、history 损坏、before 丢失、非原子多写 |
| E16 | README 派生数据可删除重建 | 所有 `_moxu` 写入 | 覆盖手写文件、伪造生成头、JSON 身份不符、并发替换 |
| E17 | README 索引/分片确定性 | C15、扫描后自动刷新 | 时间戳破坏确定性、陈旧分片未删、计数不一致 |
| E18 | README Agent/Trae 契约 | C17/C18、Agent 读取 | 覆盖根 AGENTS/手写规则、schema 漂移、指令越权 |
| E19 | README 上下文包 | C16 | 文件名冲突、旧包残留、误删非生成文件、正文哈希陈旧 |
| E20 | README 大规模保护；DESIGN 第十一论 | 扫描与上下文生成 | 超 5000 文件/20MB 仍全量上下文、性能退化 |

## 第十四轮性能与原生能力复核（2026-12-12）

仅更新只读扫描/刷新、缓存与写入边界，不新增命令或作者功能。详细环境、原始数据和未验证项见 `VALIDATION.md` 第十四轮。

| 能力 | 实现变化 | 失效/安全边界 | 验证 |
|---|---|---|---|
| C14/E12 知识扫描 | 原文寻址 YAML/SHA/摘要缓存；简单标量使用原生 `parseYaml`；只读异步 SHA-256 使用 Node `crypto`；规则/作用域预计算；输入签名不变时复用分类结果 | 每轮仍读 Markdown；复杂/异常 YAML 回退；摘要调用或探测结果异常回退纯 JS；链接目标、歧义、原生回退 frontmatter、review、规则、词表和收件箱年龄桶进入签名；删除路径清理 | 315 项全量测试；5,007 条真实合成库新旧逐字段 0 差异；Node `crypto` 构建重复扫描 p95 332.9 ms、清 YAML 缓存 p95 436.5 ms |
| B08/E03 链接与改名 | `getFirstLinkpathDest` 仍每轮解析；正文提取按原文缓存；快照签名覆盖全库名称、原生链接、项目记录及全部解析/表单字段 | 不把跨文件链接结论绑定到单篇原文；显式关系目标消失会使整份快照失效 | 新增原生目标消失、同名歧义、review 失效回归；实机删除/修改/重测 |
| C23–C25/E02 属性写入 | 写入函数与字节变换未改；继续同步计算写入 CAS 哈希；禁止 `processFrontMatter` | Node `crypto` 只用于只读扫描；原生解析不参与改写；旧 YAML 版本仍拒绝保存 | `process-frontmatter-guard`；实机 summary 保存正文 SHA-256 不变、旧版本冲突被拒 |
| B09/B10 启动与卸载 | 注册 changed/deleted/rename 失效监听；卸载注销并清缓存；清单为 `isDesktopOnly: true`、`minAppVersion: 1.15.0` | 事件不是新鲜度唯一来源；启动仍全量读取和首次分类，未证明完整启动墙钟改善；移动端不再支持 | 实机重载无错误，监听数不累积；1.15.0 本体未对最终构建复测 |
| 200 章刷新/E20 | 原文缓存字数/正文链接提取；输入与解析结果签名不变时复用整份快照 | `freshReads=true` 不复用整份结果；读取期间 mtime 变化仍拒绝一致哈希；第三方直接修改返回对象不在兼容范围 | Node `crypto` 构建两轮 31 次 p50 8.2/9.1 ms、p95 27.1/28.7 ms，未稳定达到 20 ms 目标；强制磁盘读取仍约 0.35–0.96 s |

## 第十五轮启动、交互与写入竞争（2026-12-13）

不新增作者功能，只修复已复现的可靠性缺口。证据见 `VALIDATION.md` 第十五轮。

| 能力 | 实现变化 | 失效/安全边界 | 验证 |
|---|---|---|---|
| 项目选择与工作台恢复 | 项目索引读取期间 mtime 变化时取消刷新并保留旧快照，不再误判项目删除 | 真正删除仍需重新扫描确认；瞬时竞争提示重试，不清空当前作品 | 新增 `repository-scan` 回归；实机注入后 project/snapshot 均保留 |
| Trae 规则安装 | 未索引隐藏文件用 `wx` 独占创建；已存在隐藏文件用 `adapter.process` 在回调内复核 hash+生成头；`EEXIST`/变化即停止 | 不覆盖检查后并发出现的作者文件；已索引文件继续 marker/hash/CAS；最低版本 Esc 草稿保护未闭环 | 创建与更新两个竞争回归；实机创建、重复执行和清理通过 |
| 规则更新与回退指针 | `rules.json` CAS 成功后才写 `rules.before.json`；主提交失败不碰指针 | 失败的并发更新不能删除/覆盖成功方指针；指针失败明确报告主规则已保存，history 保留 | 并发 A 成功/B 失败回归；既有失败测试断言指针零写入；正常预览/回退套件通过 |
| 设置加载 | `loadData` 失败以默认值继续；字段类型/范围规范化；提示但不自动覆盖原文件 | 坏设置不再阻断 onload；只有主动保存才写规范化值 | 7 项设置测试；实机 reject 注入后插件/视图加载、提示出现，恢复后原项目设置回来 |
| 章节上下文清理 | 删除旧派生前重读并校验 SHA-256 + 生成标记 | 转为作者内容后停止删除；最后一次重读后的平台替换竞态仍存在 | 新增 `fresh-vault` 回归，旧实现删除、新实现拒绝 |
| 启动/视图/属性交互 | 设置失败可降级；其余 UI 结构未改；验证错误页重试、草稿关闭、资源注销和视图恢复 | 未覆盖全部弹窗、读屏、高对比、1.15.0 本体和所有操作系统 | 5 次重载 + 完整重启、8 个主标签、冲突/草稿/缓存实机检查；328 项自动化通过 |
| 派生索引与源数据 | 本轮未改索引格式；补源笔记与作者文档字节不变回归 | `log.md` 追加审计事件属于设计；派生物可重建不代表跨文件事务 | 自动化源文件不变测试；实机重建后 5,007 个非索引条目 hash 变化 0 |

## 第十七轮 1.15.0 兼容审计增量（2026-12-14）

本轮产品修复仅涉及项目切换时的脏章纲守卫及调用方停止条件；完整证据与版本边界见 `VALIDATION.md` 第十七轮。下表是当前状态覆盖，不回改上方各轮历史结论。

| ID | 当前状态 |
|---|---|
| V13/B12 | 1.15.0 应用本体已实测重复打开、上下章、末章、连点、下拉、非章节活动文件与项目保持；pending=0。多窗口、极端并发和所有改名/删除时序仍以既有自动化及 1.15.1 证据为限 |
| B09/B10 | 1.15.0 插件禁用/启用后知识事件监听保持 3；1.15.1 完整重启后 1 个工作台 leaf、3 个监听、35 个命令。未做系统卸载或长期运行 |
| D07/D08 | 1.15.0 与 1.15.1 均验证 Esc 关闭后会话草稿逐字恢复、dirty=1、文件不变；X 先显示放弃确认。会话恢复不跨插件重载/应用退出，不能当作持久草稿 |
| E02/E16 | 1.15.0 实测旧 YAML 哈希拒绝覆盖、外部正文保留、最新版本局部保存成功；隐藏规则创建与重复安装通过，最后的平台级替换竞态仍存在 |
| E12/E20 | 1.15.0 知识扫描/重建通过；200 章热快照 p50 5.4 ms、p95 28.7 ms，强制读取 p50 318.1 ms、p95 362.9 ms；不代表启动、UI 或 5,000 章性能 |
| 项目切换草稿 | 修复前实测可绕过并残留旧项目 textarea；最终 `selectProject` 返回 boolean，所有工作台 leaf 均接受脏检查，属性/新建接管调用方在 false 后停止。1.15.0/1.15.1 实测通过，独立复核 P2 closed |
| 自动化 | **26 文件 / 351 项通过**；新增关闭视图迟到失败及 5 项项目切换回归，关键断言做过变异验证。精确 1.15.0 官方声明全量 tsc 退出 0；独立复核非全量逐行审计 |
