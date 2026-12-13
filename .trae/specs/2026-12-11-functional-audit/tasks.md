# 墨序功能审计与闭环修复 - 实施计划

## Issue I-R1: 独立复核 R1-R4 的 actionable findings
- **Status**: `completed`
- **Completion Evidence**: 9 项 R1 + 5 项 R2 + R3 代码链接改写 + R4 `$&`/marker 均已修复并有回归；最终 270 tests passed。详见 review.md R1-R5。
- **Priority**: high
- **Depends On**: Task 7
- **Discovered By**: Review R1（只读独立复核）
- **Description**:
  - 完整路径 wikilink 被 basename 化导致精确目标误判歧义。
  - 缺 metadata/content hash 的版本对象可能仅靠 mtime 或空对象放行。
  - 代码/行内代码/批注中的嵌入示例误阻导出；Markdown 图片边界不完整。
  - 冲突面板载入最新后未清恢复快照；重排剩余项只给数量；首末移动焦点丢失；prior 与当前变化重复；中文 open 状态不计页签数量。
- **Acceptance Criteria Addressed**: AC-2、AC-3、AC-5、AC-7
- **Test Requirements**:
  - `rule` TR-I-R1.1: `[[甲/旧印]]` 在两个同名文件存在时精确解析到甲；仅短链 `[[旧印]]` 歧义。证据：路径感知 metadata 测试。
  - `rule` TR-I-R1.2: 生产写入缺少必要哈希时 fail-closed；readError 章节不能重排。证据：缺哈希/空 expected 测试。
  - `rule` TR-I-R1.3: fenced/inline code、%% comment、HTML comment 内的笔记嵌入不阻止导出；真实 transclusion 仍阻止；嵌套括号和引用式图片不残留语法。
  - `rule` TR-I-R1.4: 其余 5 项各有明确代码/测试证据，最终全量测试通过。

## Issue I-R6: 实机验收发现的标题栏、地点与属性歧义
- **Status**: `completed`
- **Completion Evidence**: 标题栏 X 草稿拦截新增 2 项测试并实机验证；Agent 地点缺失与 YAML 同名短链猜测已修复，新增/扩展 4 项回归。最终 20 文件 / 280 项通过，真实 Obsidian 证据见 VALIDATION 第十三轮、review.md R6/R7。
- **Priority**: high
- **Description**: Obsidian 1.15 的 `.modal-header-button` 直接 close，绕过 onHistoryBack；章节 location 未进入 Agent；属性 resolveLink 相信 metadataCache 对同名短链的单一选择。
- **Acceptance Criteria Addressed**: AC-3、AC-7、AC-9

## Task 1: 建立基线与完整功能追溯矩阵
- **Status**: `completed`
- **Priority**: high
- **Depends On**: None
- **Description**:
  - 记录既有工作区改动、基线测试/类型/构建。
  - 枚举 35 个命令、视图、弹窗、设置、隐式事件和后台能力。
  - 按风险初审写路径、上下文、导出、知识规则与 UI。
- **Acceptance Criteria Addressed**: AC-1
- **Test Requirements**:
  - `rule` TR-1.1: 基线为 19 个测试文件、240 项通过，typecheck/build 通过；既有 appearance.json 改动保持不动。证据：首轮命令输出与 git status。
  - `rule` TR-1.2: 矩阵覆盖所有命令和主要入口，每项含代码、数据、失败模式和测试状态。证据：`feature-matrix.md`。
- **Completion Evidence**:
  - `npm test -- --reporter=verbose`：19 files / 240 tests passed。
  - `npm run typecheck`：exit 0；`npm run build`：exit 0，main.js 362.6 kb。
  - 唯一初始 tracked 修改为 `example-vault/.obsidian/appearance.json`；未回滚。
  - `feature-matrix.md` 已覆盖 C01-C35、B01-B12、V01-V23、D01-D09、E01-E20。

## Task 2: 收紧写入版本保护与重排结果反馈
- **Status**: `completed`
- **Priority**: high
- **Depends On**: Task 1
- **Description**:
  - 在 DESIGN.md 先明确“YAML 指纹允许正文并发保存、拒绝 YAML 外部变化”的需求口径。
  - 为章节/普通笔记/order 统一读取版本与 SHA-256；生产调用不得退化为仅 mtime。
  - 重排先预检，提交中失败时报告已完成/未完成及旧 order 恢复信息；不声称跨文件原子事务。
  - 校验作品/导出/正文文件夹为 vault 内相对路径，再创建目录。
  - 补显式 YAML 文档结束符 `...` 的安全处理。
- **Acceptance Criteria Addressed**: AC-2、AC-8
- **Test Requirements**:
  - `rule` TR-2.1: 正文变化而 YAML 不变时属性保存成功，正文逐字保留；YAML 变化即使 mtime 不变也拒绝。证据：repository-write-safety 回归测试。
  - `rule` TR-2.2: updateOrder 和普通笔记表单均要求/传递 contentSha256；旧的仅数字 mtime 测试改为明确的兼容边界，不降低生产保护。证据：类型与测试。
  - `rule` TR-2.3: 多章重排第二章失败时，结果包含第一章已提交与剩余未提交；已有成功项不被误报为全部失败。证据：故障注入测试/可测试的结果汇总函数。
  - `rule` TR-2.4: `../outside`、盘符、绝对路径在 createFolder/writeProject 前被拒绝，合法 vault 相对路径可用。证据：自动化测试。
  - `rule` TR-2.5: 含 `...` 的合法 YAML 可安全新增属性，或明确拒绝且原文不变；不得生成多文档 YAML。证据：frontmatter 测试。

## Task 3: 修正正文链接、上下文新鲜度与 prior 匹配
- **Status**: `completed`
- **Priority**: high
- **Depends On**: Task 1
- **Description**:
  - 为章节增加正文链接的已解析路径信息；YAML 不参与规则/关联设定自动注入。
  - planning、侧栏、Agent 使用同一精确路径匹配；同名歧义不全收。
  - Agent prior 仅按路径去重和匹配，标注显式跨序前因；统一侧栏/文档能力边界。
  - 生成上下文前复核将嵌入的章节原文哈希，失败则停止并指出需刷新章节。
- **Acceptance Criteria Addressed**: AC-3、AC-8
- **Test Requirements**:
  - `rule` TR-3.1: 仅 YAML 出现规则链接时不注入；正文完整路径精确注入；同名短链歧义不注入全部。证据：repository-scan/planning/context 测试。
  - `rule` TR-3.2: 同名 change 的 prior 不按标题串线，重复 prior 不重复出现；显式排序后 prior 保留并带说明。证据：changes/knowledge 测试。
  - `rule` TR-3.3: 扫描后正文变化会使上下文生成失败且不写新包；未变化时生成结果确定。证据：fresh-vault/knowledge-repository 故障注入。
  - `rule` TR-3.4: 自动上下文仍不包含未来章节；既有计划/事实、空正文和缺失 evidence 测试不回归。证据：完整测试。

## Task 4: 统一伏笔状态/顺序并修复导出嵌入
- **Status**: `completed`
- **Priority**: high
- **Depends On**: Task 1
- **Description**:
  - 建立集中的伏笔状态归一化，只用于判断，不覆盖原始值。
  - continuity 复用 sortChapters；不完整 order 不产生确定倒序结论；重复 order 聚合、缺号定位正确并提供排序动作。
  - 同步官方 Sync 冲突命名识别。
  - 导出区分媒体与未知笔记嵌入，清理 Markdown 图片；按实际清理后内容判断可导出性。
- **Acceptance Criteria Addressed**: AC-4、AC-5、AC-8
- **Test Requirements**:
  - `rule` TR-4.1: `已回收/已收` 等状态参与 paid 判断，`未收` 为 open，`废弃` 为 abandoned，未知值不猜测；frontmatter 原值不变。证据：continuity/context/repository 测试。
  - `rule` TR-4.2: 非完整 order 不出现 payoff-before-plant；完整唯一 order 的倒序仍报警；重复 order 一条聚合全部路径，缺号 path 是实际缺号章。证据：continuity 测试。
  - `rule` TR-4.3: `name.sync-conflict-YYYYMMDD-HHMMSS.md` 进入 needs-review；既有冲突命名不回归。证据：knowledge-adversarial 测试。
  - `rule` TR-4.4: 未知 `![[片段.md]]` 阻止导出并指出章节；图片附件按策略移除；Markdown 图片不留下 `!alt`；普通 wikilink 保留显示文本。证据：export/manuscript 测试。
  - `rule` TR-4.5: 代码块/列表等实际正文不被“叙事字数=0”误拦，只有标题/YAML/作者备注仍为空；编译后逐章复核。证据：export 测试。

## Task 5: 修复知识规则预览、缓存与失败恢复
- **Status**: `completed`
- **Priority**: medium
- **Depends On**: Task 1
- **Description**:
  - previewRuleReplay 接收并应用有效 decisions，包括 newPath。
  - 知识扫描对内容哈希/YAML 使用可证明的新鲜度；不依赖 mtime+size 复用旧内容。
  - 规则更新在 rules.json 最终写入失败时恢复 rules.before.json 旧内容，保留 history 与错误原因；不宣称所有文件原子事务。
- **Acceptance Criteria Addressed**: AC-6、AC-8
- **Test Requirements**:
  - `rule` TR-5.1: dismissed/archived/routed 文件在规则更新、重放、回退预览中与实际扫描采用相同决定。证据：knowledge/repository 测试。
  - `rule` TR-5.2: mtime 与 size 不变但原文变化时，再次扫描得到新 sha256/frontmatter；链接仍重新解析。证据：knowledge-repository 测试。
  - `rule` TR-5.3: 注入 rules.json 处理中失败时，before 指针恢复为旧内容，rules.json 不被报告为成功；历史文件保留。证据：规则故障注入测试。

## Task 6: 修复高频交互、草稿与异步反馈
- **Status**: `completed`
- **Priority**: medium
- **Depends On**: Task 2、Task 3
- **Description**:
  - 统一命令/菜单异步错误反馈，避免导出、状态、卷归属等失败无提示。
  - 放弃属性修改清除恢复草稿；关系输入/搜索处理 IME；章节卡键盘事件限定事件源。
  - 行内章纲、作品弹窗、排序弹窗增加 dirty 关闭保护；排序重绘恢复焦点；ConfirmModal 取消 settle。
  - 字数变化轻量更新；复制失败反馈；非法 dailyGoal 提示；修正过度承诺文案。
- **Acceptance Criteria Addressed**: AC-7、AC-8、AC-9
- **Test Requirements**:
  - `rule` TR-6.1: 明确放弃后 draftRecovery 无该路径记录；意外关闭仍可恢复。证据：可测试的草稿状态模块/真实 UI。
  - `rule` TR-6.2: IME composing 时关系 Enter 不添加、搜索不重绘；compositionend 后正常工作。证据：交互逻辑测试，真实 IME 未测则明确标注。
  - `rule` TR-6.3: 子按钮 Enter 不触发父卡打开；排序移动后焦点在对应按钮；ConfirmModal 取消只 resolve false 一次。证据：交互测试/真实 Obsidian。
  - `rule` TR-6.4: 异步 action 失败调用 Notice；复制成功只在写入成功后提示；非法目标不保存并反馈。证据：可测试包装器/设置测试或真实操作。
  - `rule` TR-6.5: 字数更新只刷新统计节点，不触发整视图 render；正文编辑焦点与滚动不被打断。证据：代码路径与真实 Obsidian 操作。

## Task 7: 完整验证、性能复测与真实环境验收
- **Status**: `completed`
- **Completion Evidence**:
  - 最终 20 文件 / 280 项测试通过，typecheck/build/node --check 通过；性能数据与正文 SHA-256 证据已写入 VALIDATION.md 第十三轮。
  - 真实 Obsidian 隔离 vault 核心流程已执行：新建/接管、属性冲突、草稿、确认、重排、导出、知识移动/规则/上下文、伏笔、字数/IME/设置与容器尺寸。不是全入口/真人 IME/多主题验收；逐项状态见 feature-matrix，限制见 VALIDATION。
- **Priority**: high
- **Depends On**: Task 2、Task 3、Task 4、Task 5、Task 6
- **Description**:
  - 运行完整测试、typecheck、生产构建和必要的格式/语法检查（若项目已有）。
  - 在隔离 vault 的真实 Obsidian 重载插件，执行作者任务脚本、哈希保留和失败路径验证；记录控制台、版本、主题、窗口尺寸。
  - 复测 500 章扫描/核对及知识扫描，说明数据规模、环境、次数与限制。
  - 不能实测的 IME、Sync、移动端、其他主题明确 blocked/未验证。
- **Acceptance Criteria Addressed**: AC-2、AC-3、AC-4、AC-5、AC-6、AC-7、AC-8、AC-9
- **Test Requirements**:
  - `rule` TR-7.1: 完整命令输出记录测试文件/数量、typecheck/build 退出码，无弱化既有测试。证据：VALIDATION.md。
  - `rule` TR-7.2: 关键写路径提供前后正文/YAML 哈希或 diff；导出、上下文、规则预览各完成一次重复执行一致性检查。证据：验证记录与临时 work 数据（不提交私人内容）。
  - `rule` TR-7.3: 若真实 Obsidian 可用，完成新建/接管、连续正文+属性保存、上下文、伏笔、导出、知识移动/撤销/规则回退、重载持久化；不可用则逐项标 blocked。证据：操作记录/截图路径/控制台。
  - `rubric` TR-7.4: 原生任务闭环质量；scale 1-5；1=中断或内容风险，3=可用但明显摩擦，5=顺畅、可恢复、视觉原生；threshold >=4；证据为真实任务脚本与截图/DOM；无法运行则 blocked，不评分。**结果：4/5，仅限已测核心任务与默认主题；依据见 VALIDATION AC-9。**
  - `rule` TR-7.5: 性能报告含章节/文件/伏笔数量、原始字节、机器环境、测量方式和耗时；未测规模明确写出。

## Task 8: 更新需求/验证文档、矩阵与剩余风险
- **Status**: `completed`
- **Completion Evidence**:
  - DESIGN 第十三轮、VALIDATION 第十三轮、README 的 prior/导出/地点契约已更新；review.md 记录 R1-R6 与剩余风险。
  - `feature-matrix.md` 保留完整功能清单，并追加 C/B/V/D/E 逐项最终状态；未运行项标 T/U，未把核心任务实机结果扩大为全入口通过。
- **Priority**: medium
- **Depends On**: Task 7
- **Description**:
  - 将本轮 YAML 版本口径、正文链接、prior、伏笔状态、导出和预览决定写入 DESIGN.md。
  - 在 VALIDATION.md 追加本轮实际结果、未验证项与限制；更新 README 仅当用户可见行为/契约变化需要。
  - 更新 feature-matrix.md 每行实现/测试/运行状态，按严重度整理问题和“不做”的事项。
  - 将未实施风险列入剩余清单：路径复用授权、词汇版本指纹、规则跨文件事务、Sync 原子性、真实作者长期试用等。
- **Acceptance Criteria Addressed**: AC-1、AC-10
- **Test Requirements**:
  - `rule` TR-8.1: 每个已修复问题有代码位置、回归测试和验证证据；未修复项有严重度、影响、触发条件和未做理由。证据：最终矩阵/问题清单。
  - `rule` TR-8.2: DESIGN/VALIDATION 不把未测环境写成通过，不沿用旧性能数字。证据：文档 diff 与独立复核。
