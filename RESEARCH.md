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
| [Longform](https://github.com/kevboh/longform) | 项目索引、可排序场景、字数目标、工作流编译；明确不修改场景正文，只写索引 | 采用“有序手稿 + 编译导出”；不使用集中式场景清单，避免索引与文件失联 |
| [WebNovel Assistant](https://github.com/HatanoChihiro/obsidian-webnovel-assistant) | 中文字数、章节导航、伏笔阶段、时间线、沉浸写作、校对等中文连载需求 | 只做中文字数和伏笔证据；不复制大型仪表盘、计时、OBS、校对和网络词库 |
| [NovelSmith](https://github.com/palchung/obsidian-novelsmith) | 强调 Markdown/文件树是真相、场景迁移、上下文 Wiki、编译清理 | 不采用隐藏场景 ID、合并稿同步和章内场景标记，降低旧稿锁定与同步风险 |
| [StoryLine](https://github.com/PixeroJan/obsidian-storyline) | 场景板、时间线、情节线、Setup/Payoff、Codex 双向引用、自定义字段 | 采用“埋设/兑现章节 + 未回收提醒”；不做复杂绘图、Subway Map、PDF/DOCX、Scrivener 导入 |
| [Word-Smith](https://github.com/Sadsnake1/word-smith) | 无账号、无 AI/遥测；普通笔记保存结构；导出与修订工作流 | 采用隐私边界和普通文件；不做 HTTP、修订分支、排版和多格式导出 |

这些项目的功能广度不是本项目的目标。共同风险是：私有索引、隐藏 ID、合并编辑同步、自动修改大量属性，以及卸载后结构难以还原。墨序选择更小的闭环。

## 专项：Snowflake Method 设计拆解（2026-12-09）

完整报告：[Snowflake Method 插件与使用设计拆解及墨序适配建议](docs/research/snowflake-method-analysis/snowflake-method-analysis.html)。

以 0.34.0、固定提交 `3a1a7d410d9c4bf582e7389d2f1254d5e49146e5` 的源码和官方文档为依据。确认其摘要/人物/场景使用普通 Markdown 与托管属性，修订、伏笔出现位置等工作状态使用按项目 JSON，实体索引与正文统计属于可重建缓存。建议优先研究同名链接消歧、上下文的章节时点语义、可点击证据、未链接提及、上游变更复核，以及章节密度、选区动作、伴生窗格复用、中文输入法和移动端弹层等使用设计；不复制十步门禁、连续合并编辑、关系图、录屏、本地 API 与完整统计平台。

报告中的建议尚未实施。任何引入 JSON 复核状态或正文漂移锚点的方案，先按本文件归档约定修改 `DESIGN.md`；没有复制其源代码。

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
- 插件 `minAppVersion` 设为 1.8.7；Bases 需要支持该核心功能的版本，旧版本可忽略 `.base` 文件，写作台主体不依赖 Bases。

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
