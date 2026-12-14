# 调研与设计依据

调研日期：2026-12-05。以公开仓库源码/README 和 Obsidian 官方文档为主，不把二手整理的写作方法当成用户的私人资料。

## 专项 HTML 研究报告归档约定

- `docs/research/<report-slug>/` 保存自包含 HTML 报告及其 `assets/`、`_shared/`；目录和报告均使用小写 kebab-case。
- 临时克隆、API 响应、取证脚本与 `plan.md` 放在系统临时目录，不进入项目；报告中的外部结论注明访问日期、版本或固定提交。
- 报告只提供研究证据和建议。若建议改变 Markdown/YAML 数据边界、引入 JSON 状态或调整写入安全规则，先修改 `DESIGN.md` 并明确迁移、保留与回退方式，再实施。
- 报告被后续决策取代时保留原文，在 `RESEARCH.md` 标明替代结论，不把历史研究改写成当时已实施的事实。

## 同类项目：借鉴什么、避开什么

| 项目 | 一手材料中确认的优点 | 本项目的取舍 |
|---|---|---|
| [Longform](https://github.com/kevboh/longform) | 项目索引、可排序场景、字数目标、工作流编译；明确不修改场景正文，只写索引 | 采用“有序手稿 + 原生 Markdown”；不使用集中式场景清单，避免索引与文件失联 |
| [WebNovel Assistant](https://github.com/HatanoChihiro/obsidian-webnovel-assistant) | 中文字数、章节导航、伏笔阶段、时间线、沉浸写作、校对等中文连载需求 | 只做中文字数和伏笔证据；不复制大型仪表盘、计时、OBS、校对和网络词库 |
| [NovelSmith](https://github.com/palchung/obsidian-novelsmith) | 强调 Markdown/文件树是真相、场景迁移、上下文 Wiki、编译清理 | 不采用隐藏场景 ID、合并稿同步和章内场景标记，降低旧稿锁定与同步风险 |
| [StoryLine](https://github.com/PixeroJan/obsidian-storyline) | 场景板、时间线、情节线、Setup/Payoff、Codex 双向引用、自定义字段 | 采用“埋设/兑现章节 + 未回收提醒”；不做复杂绘图、Subway Map、PDF/DOCX、Scrivener 导入 |
| [Word-Smith](https://github.com/Sadsnake1/word-smith) | 无账号、无 AI/遥测；普通笔记保存结构；修订工作流 | 采用隐私边界和普通文件；不做 HTTP、修订分支、排版和多格式发布文件 |

这些项目的功能广度不是本项目的目标。共同风险是：私有索引、隐藏 ID、合并编辑同步、自动修改大量属性，以及卸载后结构难以还原。墨序选择更小的闭环。

## 专项：Snowflake Method 设计拆解（2026-12-09）

完整报告：[Snowflake Method 插件与使用设计拆解及墨序适配建议](docs/research/snowflake-method-analysis/snowflake-method-analysis.html)。

以 0.34.0、固定提交 `3a1a7d410d9c4bf582e7389d2f1254d5e49146e5` 的源码和官方文档为依据。确认其摘要/人物/场景使用普通 Markdown 与托管属性，修订、伏笔出现位置等工作状态使用按项目 JSON，实体索引与正文统计属于可重建缓存。建议优先研究同名链接消歧、上下文的章节时点语义、可点击证据、未链接提及、上游变更复核，以及章节密度、选区动作、伴生窗格复用、中文输入法和移动端弹层等使用设计；不复制十步门禁、连续合并编辑、关系图、录屏、本地 API 与完整统计平台。

报告中的建议尚未实施。任何引入 JSON 复核状态或正文漂移锚点的方案，先按本文件归档约定修改 `DESIGN.md`；没有复制其源代码。

## 第十一轮：知识库侧改造原始材料核查（2026-12-10）

本节记录实施前只读核查；研究报告见 `docs/research/obsidian-agent-vault/obsidian-agent-vault.html`。本轮没有把二手调研当作原始证据。

### 本机真实 vault 基线

只读扫描 `C:\Users\xiewe\Documents\Obsidian\Project-X\AI_Workspace\Novel`，脚本与完整 JSON 在临时目录 `%TEMP%\moxu-knowledge\`，未写入原库。

- 全部 112 个 Markdown、约 410 KB；排除 `_归档` 后活动范围 42 个、约 293 KB。`_模板` 14 个、`_归档` 70 个、`_共享资料` 12 个、`小说创作01` 14 个、`_工具` 1 个、`CLAUDE.md` 1 个。
- 47 个文件有可解析 YAML；0 个 YAML 解析错误。活动范围 42 个均无英文 `type`，这是中文属性 + 路径约定，不能据此判为缺陷。
- 全库 56 条 wikilink，按路径/basename/alias 模拟解析：9 个未解析、3 个歧义；按这一原始全库口径，未解析率为 **9/56=16.07%**。孤儿原始口径为 **14/21=66.67%**，分母是基线脚本的 `orphanDenominator=21`，不是全部 112 个 Markdown，也不是后来的“可孤儿活动知识条目”；两个口径不可直接相减。47/112 有 YAML，即 **65/112=58.04% 未检测到可解析 YAML**；这不是统一“必填属性缺失率”，因为模板、说明和中文旧稿的必填规则不同，原始脚本没有按类型计算缺项分母。`type` 缺失 112/112 也只表示没有英文 `type`，不能当作 112 个无效笔记。
- 10 组重名 basename，主要是跨书/归档/模板的 `人物.md`、`世界观.md`、`说明.md`、`总纲.md`；不是 10 个需要合并的实体。原始脚本没有单独输出全库“命名不一致率”。本轮按明确的窄口径补算：`章纲/` 与 `正文/场景/` 共 34 个文件，34 个文件均符合既有章节/场景或目录说明命名，即 **0/34 个该范围命名不一致**；其中 28 个是 `第0001章-名称.md` / `SC0001-名称.md`，6 个是目录 `说明.md`。这不覆盖资料命名、属性键名或链接别名。可复现的原始计数还有 10 组重名、47/112 有 YAML、0/112 YAML 解析错误；原始结果未给出涉及重名的文件总数，不能把“10 组”写成“10 个文件”。属性缺失率没有在原始脚本中按统一必填规则计算，后续当前值只能与明确分母一起报告。
- 最终分类器（排除系统/模板/归档口径）：26 个活动、74 个归档、23 个排除；0 待分流、13 filed、13 linked、3 orphans。早期版本曾报 6 个中文必填属性缺口；说明类前移为 `system` 后，2026-12-10 末次及 2026-12-11 使用最新使用状态算法复扫均为 **0 缺必填属性、0 词表越界**。覆盖率 100% 只表示有确定分类，不表示资料已被章节使用。最新结果 JSON：`%TEMP%\moxu-knowledge\novel-current-r16.json`；本次扫描本身耗时 23.72 ms，不含 Node 读盘/YAML 时间，也不是 Obsidian 端到端指标。基线 `novel-baseline.json` 的 112 个 Markdown 哈希与当前逐文件一致；用临时回放脚本 `scan-baseline-replay.mjs` 只保留这 112 个路径后，结果 `novel-baseline-same-algorithm-r16.json` 与当前同子集 `novel-current-md-subset-r16.json` 的 notes/metrics 完全相同（25 活动、100% 覆盖、3 孤儿、3 未解析、0 缺属性、0 词表越界）。这是基于未变字节的同算法回放，不是改造当时的历史运行记录；取证脚本按约定留在 `%TEMP%\moxu-knowledge\`，未进入项目。

`example-vault` 基线为 18 个 Markdown、13 个英文 `type`、5 个无类型、2 个未解析链接、0 个 YAML 错误。最终真实 Obsidian 验证时另有临时 E2E 笔记，已删除，不混入原始基线。

### Obsidian 官方原文

访问日期均为 2026-12-10；API 固定于 `obsidian-api@3dd534d82a0bba0cc383657c95d83fa351646d72`（package 1.16.0）。

- [Properties](https://help.obsidian.md/properties)：属性类型为 Text/List/Number/Checkbox/Date/Date & time/Tags；同名属性全库共用类型；YAML 键须唯一，链接文本需引号，不支持嵌套属性；没有独立 Link 类型。
- [Links](https://help.obsidian.md/links)、[Settings](https://help.obsidian.md/settings)、[getFirstLinkpathDest](https://docs.obsidian.md/Reference/TypeScript+API/MetadataCache/getFirstLinkpathDest)：重命名自动更新链接可关闭或改为提示；`getFirstLinkpathDest` 返回 best match 或 null，裸 basename 不是稳定全局 ID。
- [Bases syntax](https://help.obsidian.md/bases/syntax)：`.base` 是合法 YAML；默认包含全库，没有 SQL/Dataview 式 `from/source`；`note.x` 与 `file.x` 前缀不同。
- [Vault.process](https://docs.obsidian.md/Reference/TypeScript+API/Vault/process)、[FileManager.processFrontMatter](https://docs.obsidian.md/Reference/TypeScript+API/FileManager/processFrontMatter)、[renameFile](https://docs.obsidian.md/Reference/TypeScript+API/FileManager/renameFile)：`process()` 是原子 read-modify-save，但没有 expected-old-hash/CAS 参数，因此墨序在回调内自行复核 SHA-256；`renameFile()` 按用户偏好更新链接。
- [File recovery](https://help.obsidian.md/plugins/file-recovery)：默认定期快照、保留 7 天，位于库外、按设备本地保存且不随 Sync 同步；只恢复 `.md/.canvas`，不能替代 vault 外备份。
- [CLI](https://help.obsidian.md/cli) 需 1.12 installer 与运行中的桌面应用；本机实测为 1.15.1 / installer 1.15.0，CLI 命令集较旧，`files` 不存在，`eval` 可用。[Headless](https://help.obsidian.md/sync/headless) 为开放测试，需 Node 22+ 与有效 Sync 订阅；同一设备不应同时使用桌面 Sync 与 Headless。

### 同类项目固定版本与失败案例

- Longform `main=f732ef3414b9da76bee551902be199a3ddaf2734`：项目索引是带 `longform` frontmatter 的笔记，`scenes` 是不带 `.md` 的文件名、可嵌套数组；顺序与手稿编译依赖该索引。[INDEX_FILE](https://github.com/kevboh/longform/blob/f732ef3/docs/INDEX_FILE.md)、[MULTIPLE_SCENE_PROJECTS](https://github.com/kevboh/longform/blob/f732ef3/docs/MULTIPLE_SCENE_PROJECTS.md)。
- StoryLine `main=dbb6dddefd387ce4d835638245b277f6bc4f0238`：项目要求 `type: storyline`，场景要求 `type: scene`；归属/顺序读 `act/chapter/sequence`，`data.json` 只保存活动项目等 UI 状态。[MetadataParser](https://github.com/PixeroJan/obsidian-storyline/blob/dbb6ddd/services/MetadataParser.ts#L122-L139)、[Scene](https://github.com/PixeroJan/obsidian-storyline/blob/dbb6ddd/models/Scene.ts#L80-L89)。
- NovelSmith `main=9465f3c3e4b37dec2081cd6b9674e2a418931533`：一章一个 `.md`，场景是章内标题；隐藏 `data-scene-id` 与合并稿 `FILE_ID` 是同步锚点，`_Backstage/_Scene_Database.md` 由插件维护。本轮继续避开这种隐式契约。[README](https://github.com/palchung/obsidian-novelsmith/blob/9465f3c/README.md)。
- 真实 issue：StoryLine [#73](https://github.com/PixeroJan/obsidian-storyline/issues/73)（普通文件名字符串在重命名后使 setup/payoff 与人物关系失同步）；Longform [#212](https://github.com/kevboh/longform/issues/212)（启动/同步后场景遗忘与索引失同步）、[#309](https://github.com/kevboh/longform/issues/309)（标题换行破坏 YAML，导致项目不被识别，仍 open）、StoryLine [#176](https://github.com/PixeroJan/obsidian-storyline/issues/176)（外部同步后多份 act 文件、场景消失）。这些案例支持“链接优先、YAML 局部写入、冲突副本只提示、派生物可重建”的取舍。

### 现有工作流证据补核（2026-12-11）

对 `Novel` 原库的现行文件再次只读核查，未执行会写稿的装配脚本：

- `.trae/hooks.json`：`PostToolUse` 匹配 `Write|Edit`，依次调用 `hook场景检查.ps1`（30 秒）与 `hook章文检查.ps1`（60 秒）。两个 hook 脚本都从 stdin 取工具事件、只输出 `additionalContext`，且 `catch { exit 0 }`；**它们是提醒，不是可靠写入阻断或审计日志**，Agent 不能把“hook 没报错”当成校验通过。
- `_工具/体检书.ps1`、`查章文.ps1`：文件头明确只读，阈值包括正文 2500–3500 字、场景 700–1200 字、单卷 90–120 章等，并注明来源为项目 `CLAUDE.md` 或“经验值”。这些是作者项目规则，不是起点统一标准，也不能移植成所有新书的强制门禁。
- `_工具/装配章.ps1`：按 `SC0001` 文件名顺序装配，校验重号、所属章与定稿保护，成功时写 `02-正文/第0001章-*.md` 的 `卷/章/字数` 并更新章纲状态。它证明旧工作流存在“场景→合并稿”写入；墨序新知识库侧不复制第二套合并稿 ID、不自动执行装配，也不把计划状态当正文事实。
- `小说创作01/章节写法.md`：旧约定为正文 4 位章号、只保留 `卷/章/字数` 三行 YAML，正文没有 `状态`，进度只挂章纲；场景卡有 `所属章/地点/人物/时间/状态/钩子`。因此墨序的英文章节 `status` 只是自身作品模式字段，不能反向给所有旧正文补状态；新知识库扫描继续只读识别，不批量统一 YAML。
- `_共享资料/教练记忆.md`：当前只有跨书/书内事实/待办的空表与填写规则，没有实际书内条目。它是“证据锚点 + 生效范围”的契约样例，不能引用为已有剧情事实或历史复核结论。
- 在该 vault 内按 `**/*.{log,jsonl}` 未找到运行日志；本轮没有可核查的历史 hook/Agent 运行日志，不能声称历史失败率或 hook 实际命中率。

### 平台字数与发布口径

阅文作家专区帮助中心[新建作品问题](https://write.qq.com/about/help_center.html)（实读 2026-12-10，页面未标版本/日期）：标准小说正文分卷首章须满 1000 字进入待审，男频短篇 300 字；章节不能为空，单章建议 2000–6000 字、上限 20000 字；过审后更新时间与频率无硬性要求。未找到 `qidian.com` 域名下可明确代表起点作者后台的现行公开原文，因此不把上述内容冒充起点后台专属规则。

## 第三轮：属性编辑界面专项研究

- [Fileclass](https://mdelobelle.github.io/fileclass/fields/)（Metadata Menu 同作者的后继项目）：将 Input、MultiInput、Number、Select、Multi、File/MultiFile 按值类型区分；多选支持筛选、只看已选、全选计数；数字校验解释错误而不是静默吞掉输入；链接候选来自笔记，存储为普通 wikilink；空值可选，不把“必填”变成写作门禁。
- [Metadata Menu](https://mdelobelle.github.io/metadatamenu/general/)：字段设置可定义 Select/Multi 等类型与允许值，说明“字段名＋类型＋选项”比统一文本框更适合元数据编辑。
- [Obsidian Properties](https://help.obsidian.md/properties)：原生支持文本、列表、数字、复选框、日期、链接等类型；`aliases`、`tags` 等仍由 Obsidian 管理。墨序只覆盖小说工作流常用字段，不替代完整属性面板。

本轮借鉴的是交互原则，没有复制这些项目的源代码或引入其 schema 依赖。

## 第四轮：人物驱动与多种故事结构

- [Story Grid：How to Write Scenes](https://storygrid.com/articles/scenes)：作为一种编辑分析框架，场景可关注人物在压力/危机中的选择、行动、风险与代价，以及场景结束时的价值转变。墨序只把这些维度拆成可留空的记录，不把“五命令”当成每章必须齐全的表单。
- [UW-Milwaukee《Fiction Writing》Plotting](https://uwm.pressbooks.pub/fictionwriting/chapter/chapter-two/)：场景可以回答一个问题同时引出新问题，场景之间可形成因果链；教材同时介绍多种情节形状，说明不存在唯一故事结构。
- 人物驱动写法的公开资料常强调误判/错误信念、压力下的选择和结尾行为变化，例如 [NovelOS 的人物弧说明](https://novelos.studio/blog/how-to-write-a-character-arc/)。这类来源属于写作建议而非实证定律，因此没有据此制作“人物弧完整度”评分，也没有声称填写字段就能改善作品。
- 同类 Obsidian 项目 Longform、StoryLine 等此前已调研；本轮没有发现可直接证明“自动识别人物变化正确”的文件优先实现。没有复制源代码，也没有把 AI 推断引入插件。

本轮原始材料缺口仍在：没有用户真实正文、私人大纲或修改稿。使用的是示例《雾港》、旧稿夹具、现有 YAML 和公开方法资料；因此只能验证记录与检索机制，不能证明它适配某位真实作者的写作习惯或提升文学质量。

## Obsidian 官方能力

- [Properties](https://help.obsidian.md/properties)：原生 YAML 属性、类型与 wikilink。
- [Internal links](https://help.obsidian.md/links) / [Backlinks](https://help.obsidian.md/backlinks)：重命名、解析和反向链接由 Obsidian 负责。
- [Bases syntax](https://help.obsidian.md/bases/syntax)：使用 `file.inFolder()`、属性过滤、表格和看板。已在 Obsidian 1.15.1 实测 `chapters.base`、`outline.base` 与 `threads.base` 查询。
- [Plugin API](https://docs.obsidian.md/Reference/TypeScript+API/App)：使用 `vault.cachedRead/read/process`、`metadataCache`、`fileManager`、`ItemView`、`Modal`，未使用私有内部 API。
- 插件当前 `minAppVersion` 为 **1.15.0**（2026-12-13 起，不再以 1.8.7 为兼容目标）；Bases 需要支持该核心功能的版本，旧版本可忽略 `.base` 文件，写作台主体不依赖 Bases。

## 写作方法的位置

- Dwight V. Swain 的 Scene/Sequel 结构通常表述为 Goal–Conflict–Disaster 与 Reaction–Dilemma–Decision。参考材料包括 [Swain 方法概述](https://www.helpingwritersbecomeauthors.com/synw-ingermanson) 和 [Scene & Sequel 说明](https://deckle.studio/wiki/workflow/organization/scene-and-sequel/)。
- 长篇状态管理采用“上一章实际摘要、人物当前状态、已知信息、埋设/兑现证据”，而不是要求作家填满世界观百科。
- 筹备阶段补充故事前提、人物欲望/恐惧/误判/边界/语言、世界规则的限制与代价、卷目标/冲突/结果，以及章纲的信息变化。它们服务于具体选择，不是世界观完整度清单。
- 章纲是计划，`summary` 是成稿事实；写作上下文不注入未来章节，也不把上一章 `outline/hook` 当作实际发生的事实。
- 这些结构只作为可选提示字段。没有把目标—冲突—灾难、三幕式、英雄之旅或任何节奏比例做成强制评分，也没有自动生成情节或判定文风。

## 用户资料缺口

执行前 `/workspace` 为空；进一步检查可访问的 `/mnt`、`/tmp`、`/root` 浅层文件，未发现可确认属于用户的小说手稿、写作资料或流程文档。因此：

- 没有声称“综合了用户之前整理的资料”；
- 使用公开原始插件文档/源码与方法材料作为替代证据；
- 通过无 YAML、旧 YAML、数组属性和特殊文件名夹具保证可接入未知旧稿；
- 真正的私人资料接入仍需用户提供目录或 vault 后再做一次迁移验收。
