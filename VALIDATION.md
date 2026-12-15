# 验证记录

## v0.4.0：FR-26～28 界面集成（2026-12-15）

### 基线与范围

- 领域交接：`v0.4.0-domain`，HEAD `80983887515e879da5b0d9ed83b43fa65544a6d06ca2ece226fde929b3a136b5`；界面分支 `v0.4.0-ui` 从该提交创建。
- 输入：需求设计 v4.2、UI 设计 v4.1（169 条断言，其中 L 组 60 条）、进化点清单 v4.1。
- 本轮只接 FR-26、FR-27、FR-28；未实现 FR-25，未新增第六页、侧栏第四段、复核中心或质量中心。
- 领域层已有 61 个测试文件 / 644 条用例全部通过；界面新增 2 个测试文件、8 条集成用例，并补 1 条 fields-only 正文保存回归。最终全量 **63 files / 653 tests passed**。
- `npx tsc --noEmit` 通过；`npm run build` 通过。最终 `main.js` 大小以交付时 `stat`/SHA 记录为准。

### 自动化覆盖

| 范围 | 本轮证据 |
|---|---|
| FR-26 | 同章 pov/characters/body-link 合并为一条；location 与裸名不归入人物；读取/解析失败 N 与引用 R 分离；AND 可跨字段、选定字段后限定同字段；人物关系筛选与名称元数据命中不同；501 条结果稳定可到达 |
| FR-27 | 回执签发前完整原文哈希与局部 `data.json` 合并；未知顶层字段保留，回执不含字段原文；整体 JSON 损坏禁写、修复重读后解除；actual→planned 隐藏，改回 actual 且最终字段/正文一致时沿用原 `reviewedAt`；既有领域测试另覆盖五态、ctime、算法版本、正文变化、空内容和并发 |
| FR-28 | 250 条文本首批 200、继续后 250 个不同结果；1105 条敏感词真实 T=1105 并可全部渲染；当前章 complete 与全作品范围分开；词表缺失为 partial；忽略键可由 `proofreadIgnores` 独立恢复；既有领域测试覆盖新鲜读取、稳定游标、歧义、跨页恢复和失败模型 |
| 回归 | 原有交互、草稿保护、项目切换、属性、连续性、敏感词、提及、性能夹具等测试未删除；旧视图测试桩通过可选控制器保护继续工作 |

性能夹具本次输出约 `index=11.0ms open=13.3ms search=20.0ms currentMentions=1.4ms currentSensitive=5.5ms`。这是当前 Linux 沙箱的工程夹具记录，不是 Obsidian 实机结果，也不宣称已满足打开 ≤500 ms / 搜索 ≤300 ms 或 60 万字 ≤3 s 的实机预算。

### 尚未完成的实机与设计验收

以下项目**没有**被上述 Node/happy-dom 测试证明，需测试工程师与 UI 设计师在 Obsidian 桌面端复验：

1. 真实 Obsidian `TFile.stat.ctime` 在普通正文/YAML 保存、Sync、同路径重建后的稳定性，以及 fields-and-body 来源章读取。
2. 三处复核弹窗的焦点陷阱、Esc/取消、保存中、版本冲突、关闭后焦点归还；设置页两项清除的实际点击与数量。
3. 从引用/变化/核对打开章节、属性字段或变化弹窗后返回，滚动位置、查询、筛选、展开实体和已加载批次的恢复。
4. 手动重扫在真实 `cachedRead` 与磁盘不一致时的最新读取；扫描中停止、继续、重试、切章和外部修改的竞态。
5. S0–S3、380/700/1100/1600 px 与 S1/S2 侧栏导致的窄容器、明暗主题、Minimal/Baseline 抽检、文字对比度和横向溢出。
6. 169 条设计断言中 A–K 的实机截图基线，以及 L1–L60 的逐项验收；本轮只声明自动化与构建通过，不声明 169 条全部通过。
7. 全作品继续扫描目前按章重算缺失/失败/变化章；未计算章在覆盖模型中保持 pending/partial，不宣称全作品 complete，也不宣称所有章节的所有规则已达到生产性能目标。

## 第十七轮：Obsidian 1.15.0 兼容与性能审计（2026-12-14）

本节只记录本轮新增证据；第十六轮及更早数字属于各自构建，不回改历史结论。基线为 `07efc9ecd65c40cf0fc1fcf44a8b3de3459044ec80f248da501a4b28861dc125`（`fix(ui,navigation,manifest): 修复章节切换与边界反馈并调整兼容下限`，分支 `main`，领先 `origin/main` 3 个提交）。本轮未提交、未推送，未修改 git config。

### 结论与问题

- 未发现 1.15.0 API 缺失、1.16+ 专属调用或性能回退证据；发现并修复 **1 个 P1 项目切换草稿守卫绕过**，以及独立复核指出的 **2 个同类 P2 调用方误继续**。除此之外未改运行时行为，未做依赖升级、视觉改版或性能重构。
- 1.15.0 应用本体已实际运行并加载当前最终 `main.js`，不再只是“相邻版本 + 类型声明”。证据仅覆盖 Windows 11、隔离临时 vault 与本记录列出的流程，不证明所有平台、所有插件组合或未来版本。
- 1.15.0 的属性表单 Escape 直接关闭后，会话草稿可在重开时逐字恢复；这符合第八轮已记录的设计，不是“Escape 必须弹确认”的新缺陷。X、遮罩与“取消”仍走放弃确认。草稿只存在当前插件进程内存，插件禁用、退出或崩溃后不保留。
- 独立只读复核先指出“关闭视图后迟到失败”缺少专门用例，已补；随后发现 P2 调用方问题，已补返回值契约与回归，复核结论 **closed**。复核不是全量逐行审计，未验证极端并发和所有入口。

### 本轮新发现问题与修复

| 级别 | 触发条件 | 修复前证据 / 根因 | 修复 | 回归与残余风险 |
|---|---|---|---|---|
| P1 | 行内章纲有未保存输入时，从“切换作品”下拉选择另一作品；跟随当前笔记也可触发 | 1.15.1 实测：活动项目已变为 `雾港/雾港.md`，但 `inlineEditingPath` 仍是 `__parity_drafts__/正文/a.md`，旧 textarea 和标题 `a` 留在已删除项目上；后续刷新也不重建。根因是 `canLeaveCurrentChapter` 只用于章节导航，`selectProject` 直接清空快照并通知 project-switch，而监听器在 `inlineEditingPath` 非空时跳过 render | 插件级 `canLeaveProject()` 检查所有工作台 leaf；`selectProject` 仅在目标与当前项目不同且守卫拒绝时返回 `false`，不清理旧快照、不保存新项目；当前项目重选不拦截。主视图与设置下拉在拒绝后恢复实际 `currentProject` | `project-switch-draft.test.ts` 旧实现第一项实际失败（B 覆盖 A），修复后通过；1.15.0 与 1.15.1 最终 bundle 均实测“项目不变、下拉回退、textarea 与值保留”，取消后可切到目标作品。外部直接调用其他未检查的异步入口仍需遵守 `selectProject` 返回值 |
| P2 | 跨项目打开属性时被草稿守卫拦截 | 旧 `selectProject` 正常 resolve，`editProperties` 会继续从旧 `snapshot` 查找并可能打开错误笔记表单 | `selectProject(): Promise<boolean>`；`editProperties` 收到 `false` 立即返回 | 变异为忽略 `false` 后，测试精确观察到旧章节 `editChapterProperties` 被调用 1 次；恢复后通过 |
| P2 | 新建/接管作品后立即被脏章纲阻止切换 | 旧流程会继续为旧作品创建剩余目录、生成 Bases、激活视图并提示成功 | `writeProject` 在 `false` 时明确提示“作品索引已创建/接管，但暂未切换”，停止 scaffold、Bases、激活和原成功提示；已落盘的新作品索引保留，不做跨文件回滚 | 变异为忽略 `false` 后，`createFolder` 由预期 2 次增至 11 次；恢复后测试通过。索引已创建但未进入该作品是显式状态，不是创建失败 |

### 版本与构建身份

| 项目 | 实际值 |
|---|---|
| 1.15.0 运行时 | UA `obsidian/1.15.0 Chrome/150.0.7871.250 Electron/43.8.4`；`Obsidian.exe` 文件版本 1.15.0；隔离复制的 1.15.0 exe/runtime + 1.15.0 应用 asar。仅在临时副本把 CLI 管道名改为 `obsidian-parity1150-` 以避开现有实例，未修改插件；该实例用 CDP 取证据，不使用官方 CLI |
| 1.15.1 相邻回归 | CLI `1.15.1 (installer 1.15.0)`，窗口标题 `Obsidian 1.15.1`；同一 Electron/Chrome UA |
| 精确 API 声明 | 官方 `obsidian-api` 在 1.15.0 发布前最后一次 `obsidian.d.ts` 提交 `9abd9605ce081383674aae1ed111c456edde0688`（2026-10-05，`Add FrontmatterValue.`），blob `10b31c4787fbc3ee4b228ca403165bbf865eb165`；306,430 bytes，SHA-256 `97C86417C893DB691E401FDFFD9026E348DC96DA6BFCFA5D49A301D7FE7542A0` |
| npm 类型包 | 仓库仍为 `obsidian@1.16.0`，锁文件同为 1.16.0；临时比较包为 `obsidian@1.14.4`。npm 无精确 1.15.0 类型包，两者都不冒充 1.15.0 声明 |
| 官方 asar | 1.15.0 `obsidian.asar` 24,553,884 bytes，SHA-256 `0E6383301078A798F0F3BDB42BDB606D904ADA77EAB8C8FC89DA533573979248`；与 `C:\Program Files\Obsidian\resources\obsidian.asar` 相同。只能说明当前 1.15.1 的渲染应用包与 1.15.0 相同，不能把 1.15.1 主进程/installer 当成 1.15.0 |
| Node / 构建 | Node v22.14.0、npm 10.9.2、esbuild 0.28.x、TypeScript 5.8.3；`target: es2022`、CJS、`platform: browser`；外部模块仅 `obsidian`、`electron`、`@codemirror/*`、`node:crypto`、`node:fs/promises` |

### API / 运行时审计

用临时 `%TEMP%\moxu-parity-1.15.0\tsconfig.json` 继承仓库配置，将 `paths.obsidian` 覆盖为上述精确 1.15.0 声明，并把 `typeRoots` 指向仓库 `node_modules/@types`、`types: ["node"]`；对 `main.ts`、`src/**/*.ts`、`tests/**/*.ts` 执行 `tsc --noEmit -p ...`，**退出码 0**。未跳过文件、未降低 strict、未改断言。与 `obsidian@1.14.4` 声明比较仅 5 行注释差异，全部是 `sidedock` → `sidebar`，无签名变化。

AST 清单共 **74 个条目**（按对象/成员/访问或调用归并，不是 74 个不同 API 的穷尽证明），覆盖：

| 调用/能力 | 1.15.0 证据 | 1.15.0 实测 | 结论与失败影响 |
|---|---|---|---|
| `Workspace.revealLeaf`、`setActiveLeaf`、`getMostRecentLeaf`、`getLeaf`、`createLeafBySplit`、`getRightLeaf`、`getLeavesOfType`、`on`、`onLayoutReady` | 精确声明存在 | 均为 function；重复打开、上下章、下拉、非章节文件、空 leaf 通过 | `revealLeaf` 后仍显式 `setActiveLeaf(...,{focus:true})`；否则堆叠标签可能只改可见页而不改活动文件 |
| `Vault.read/cachedRead/process/create/createFolder/delete/append/getFileByPath/getAbstractFileByPath/getMarkdownFiles/getFiles/getAllLoadedFiles/on` | 精确声明存在 | 均为 function；真实读取、创建、删除、`process` 与事件路径通过 | 读取失败保留 `readError`；`process` 内复核 YAML/正文版本，不吞掉写入冲突 |
| `Vault.adapter.read/exists/process/getFullPath/write/rename/remove/rmdir/mkdir` | 精确声明及 DataAdapter 声明 | 关键方法为 function；隐藏规则重复安装、知识扫描通过 | `getFullPath` + `node:fs/promises.open(..., "wx")` 只用于隐藏文件独占创建；`adapter.process` 复核 hash/生成头，缺失时停止 |
| `MetadataCache.getFirstLinkpathDest/getFileCache/on("changed"/"deleted")`、`FileManager.renameFile` | 精确声明存在 | function；知识扫描、链接解析与 3 个事件监听正常 | 事件只作缓存失效提示；每轮仍读原文并比较，不把事件丢失当成内容未变证明 |
| `ItemView.registerEvent/register`、`Modal.onHistoryBack`、`Setting`、`TextComponent`、`Menu`、`FuzzySuggestModal`、`Plugin.loadData/saveData/registerView/addCommand` | 精确声明存在 | 视图、属性表单、设置、命令与加载链路实际运行；重载后监听不累积 | X/遮罩/取消由现有捕获与 `requestMoxuClose` 守卫；Esc 由原生路径关闭，属性中心靠会话草稿恢复兜底 |
| `parseYaml` | 精确声明存在；源码保留不可用时回退 | 插件正常读取 YAML，章节 `frontmatter.title` 与哈希存在；未直接在渲染进程 `require("obsidian")` | 不能把全局没有 `parseYaml` 或 `Modal` 误判为缺失；它们是模块对外暴露/构建期导入 |
| `node:crypto.createHash`、`node:fs/promises.open` | esbuild 保留外部内置模块，桌面专用清单 | 均为 function；摘要与独占创建路径可用 | 仅限桌面；模块加载失败不属于纯 JS 摘要回退范围 |
| 1.15.1 弃用/变化 | 官方发布说明：`Array#contains`/`String#contains` 弃用；`trashFile`/`promptForDeletion` 返回值变化 | 源码未调用这些数组/字符串方法或删除 API；`.contains(` 仅 DOM `classList`/节点关系 | 未发现由这些变化引入的问题；不据此声称所有第三方插件不受影响 |
| 1.16+ 能力 | `FileManager.createNewNote`、`Plugin.registerPropertyType`、`property-menu`、新的 `Node#instanceOf` 用法等 | 源码检索未使用；类型包中的新声明未被调用 | 构建产物未发现把高版本专属 API 带入运行时；未做所有历史版本 API 的穷举证明 |

#### 逐项调用清单

标记：**D**=精确 1.15.0 声明存在；**T**=main/src/tests 全量 tsc 退出 0；**F**=1.15.0 运行时探测为 function；**R**=1.15.0 实际加载/读写/导航/表单等路径覆盖。R 不表示该成员的所有调用点都逐按钮点击。位置按文件归并，“等 N 处”是 AST 条目数，不是省略未检查的调用；全部源码均在 tsc 范围内。

| 调用与位置 | 1.15.0 证据 / 实测 | 1.15.1 | 失败影响与验证边界 |
|---|---|---|---|
| `App.fileManager`<br>src/vault/knowledge-repository.ts:555 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 F | 代表路径 | 入口对象缺失会使对应仓库/布局能力不可用；初始化或相关命令失败。 |
| `App.metadataCache`<br>src/vault/repository.ts:41<br>src/vault/knowledge-repository.ts:84<br>main.ts:980 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 入口对象缺失会使对应仓库/布局能力不可用；初始化或相关命令失败。 |
| `App.vault`<br>src/vault/repository.ts:40<br>src/vault/knowledge-repository.ts:83<br>src/ui/view.ts:214 等 6 处<br>main.ts:142 等 10 处 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 入口对象缺失会使对应仓库/布局能力不可用；初始化或相关命令失败。 |
| `App.workspace`<br>src/vault/repository.ts:651<br>src/ui/view.ts:139 等 9 处<br>main.ts:105 等 24 处 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 入口对象缺失会使对应仓库/布局能力不可用；初始化或相关命令失败。 |
| `DataAdapter.exists`<br>src/vault/knowledge-repository.ts:145 等 2 处 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 隐藏规则读取/独占更新失败时必须停止，不得覆盖作者内容。 |
| `DataAdapter.process`<br>src/vault/knowledge-repository.ts:594 等 2 处 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 隐藏规则读取/独占更新失败时必须停止，不得覆盖作者内容。 |
| `DataAdapter.read`<br>src/vault/knowledge-repository.ts:569 等 2 处 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 隐藏规则读取/独占更新失败时必须停止，不得覆盖作者内容。 |
| `FileManager.renameFile`<br>src/vault/knowledge-repository.ts:555 | 精确 1.15.0 d.ts 存在；D+T；未逐项实机 | 未逐项 | 知识移动/链接更新不可用；本轮未执行真实移动，只有声明与类型证据。 |
| `Menu.addItem`<br>src/ui/view.ts:595 等 19 处<br>main.ts:108 等 6 处 | 精确 1.15.0 d.ts 存在；D+T；未逐项实机 | 未逐项 | 对应右键/更多菜单不可用；本轮未逐项打开并点击菜单。 |
| `Menu.addSeparator`<br>main.ts:107 | 精确 1.15.0 d.ts 存在；D+T；未逐项实机 | 未逐项 | 对应右键/更多菜单不可用；本轮未逐项打开并点击菜单。 |
| `Menu.showAtMouseEvent`<br>src/ui/view.ts:589 等 6 处 | 精确 1.15.0 d.ts 存在；D+T；未逐项实机 | 未逐项 | 对应右键/更多菜单不可用；本轮未逐项打开并点击菜单。 |
| `MetadataCache.getFileCache`<br>src/vault/repository.ts:66 等 6 处<br>src/vault/knowledge-repository.ts:314 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 链接、别名与缓存失效判断退化；扫描仍读原文，事件不是唯一新鲜度来源。 |
| `MetadataCache.getFirstLinkpathDest`<br>src/vault/repository.ts:106 等 3 处<br>src/vault/knowledge-repository.ts:246<br>main.ts:980 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 链接、别名与缓存失效判断退化；扫描仍读原文，事件不是唯一新鲜度来源。 |
| `Modal.close`<br>src/ui/draft-guard.ts:20 等 3 处 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 影响弹窗关闭、草稿保留与生命周期；替换 close 的旧清理问题不再引入。 |
| `Modal.containerEl`<br>src/ui/draft-guard.ts:51 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 影响弹窗关闭、草稿保留与生命周期；替换 close 的旧清理问题不再引入。 |
| `Modal.contentEl`<br>src/ui/draft-guard.ts:33 等 3 处 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 影响弹窗关闭、草稿保留与生命周期；替换 close 的旧清理问题不再引入。 |
| `Modal.modalEl`<br>src/ui/draft-guard.ts:25 等 2 处 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 影响弹窗关闭、草稿保留与生命周期；替换 close 的旧清理问题不再引入。 |
| `Modal.onClose`<br>src/ui/modals.ts:78 等 2 处<br>src/ui/property-modal.ts:134 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 影响弹窗关闭、草稿保留与生命周期；替换 close 的旧清理问题不再引入。 |
| `Modal.onHistoryBack`<br>src/ui/draft-guard.ts:46 | 精确 1.15.0 d.ts 存在；D+T；未逐项实机 | 未逐项 | 影响弹窗关闭、草稿保留与生命周期；替换 close 的旧清理问题不再引入。 |
| `Setting.addButton`<br>src/ui/settings.ts:19 等 2 处 | 精确 1.15.0 d.ts 存在；D+T；未逐项实机 | 未逐项 | 影响设置或属性表单对应控件；声明/类型通过不等于逐控件鼠标验收。 |
| `Setting.addDropdown`<br>src/ui/settings.ts:13<br>src/ui/property-modal.ts:255 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 影响设置或属性表单对应控件；声明/类型通过不等于逐控件鼠标验收。 |
| `Setting.addExtraButton`<br>src/ui/modals.ts:180 等 2 处<br>src/ui/property-modal.ts:309 等 2 处 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 影响设置或属性表单对应控件；声明/类型通过不等于逐控件鼠标验收。 |
| `Setting.addSlider`<br>src/ui/settings.ts:39 | 精确 1.15.0 d.ts 存在；D+T；未逐项实机 | 未逐项 | 影响设置或属性表单对应控件；声明/类型通过不等于逐控件鼠标验收。 |
| `Setting.addText`<br>src/ui/settings.ts:47<br>src/ui/modals.ts:167 等 3 处<br>src/ui/property-modal.ts:244 等 5 处 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 影响设置或属性表单对应控件；声明/类型通过不等于逐控件鼠标验收。 |
| `Setting.addTextArea`<br>src/ui/property-modal.ts:326 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 影响设置或属性表单对应控件；声明/类型通过不等于逐控件鼠标验收。 |
| `Setting.addToggle`<br>src/ui/settings.ts:25 等 2 处<br>src/ui/modals.ts:226<br>src/ui/property-modal.ts:319 | 精确 1.15.0 d.ts 存在；D+T；未逐项实机 | 未逐项 | 影响设置或属性表单对应控件；声明/类型通过不等于逐控件鼠标验收。 |
| `Setting.controlEl`<br>src/ui/property-modal.ts:242 等 3 处 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 影响设置或属性表单对应控件；声明/类型通过不等于逐控件鼠标验收。 |
| `Setting.setDesc`<br>src/ui/settings.ts:13 等 8 处<br>src/ui/modals.ts:180 等 3 处<br>src/ui/property-modal.ts:237 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 影响设置或属性表单对应控件；声明/类型通过不等于逐控件鼠标验收。 |
| `Setting.setName`<br>src/ui/settings.ts:13 等 8 处<br>src/ui/modals.ts:167 等 4 处<br>src/ui/property-modal.ts:237 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 影响设置或属性表单对应控件；声明/类型通过不等于逐控件鼠标验收。 |
| `Setting.settingEl`<br>src/ui/property-modal.ts:240 等 2 处 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 影响设置或属性表单对应控件；声明/类型通过不等于逐控件鼠标验收。 |
| `TextComponent.getValue`<br>src/ui/settings.ts:55 | 精确 1.15.0 d.ts 存在；D+T；未逐项实机 | 未逐项 | 影响文本值读取、回填或变更；保存仍经独立 YAML 版本校验。 |
| `TextComponent.inputEl`<br>src/ui/settings.ts:54<br>src/ui/modals.ts:183<br>src/ui/property-modal.ts:246 等 9 处 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 影响文本值读取、回填或变更；保存仍经独立 YAML 版本校验。 |
| `TextComponent.onChange`<br>src/ui/settings.ts:64<br>src/ui/modals.ts:170 等 3 处<br>src/ui/property-modal.ts:278 等 4 处 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 影响文本值读取、回填或变更；保存仍经独立 YAML 版本校验。 |
| `TextComponent.setPlaceholder`<br>src/ui/settings.ts:51<br>src/ui/modals.ts:169 等 3 处<br>src/ui/property-modal.ts:276 等 2 处 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 影响文本值读取、回填或变更；保存仍经独立 YAML 版本校验。 |
| `TextComponent.setValue`<br>src/ui/settings.ts:51 等 2 处<br>src/ui/modals.ts:169 等 3 处<br>src/ui/property-modal.ts:245 等 5 处 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 影响文本值读取、回填或变更；保存仍经独立 YAML 版本校验。 |
| `TFile.basename`<br>src/vault/repository.ts:66 等 15 处<br>src/vault/knowledge-repository.ts:268 等 2 处<br>main.ts:133 等 4 处 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 路径、扩展名、父目录或 mtime/size 用于分类、定位和写入保护；错误会导致读错文件或拒绝写入。 |
| `TFile.extension`<br>src/vault/knowledge-repository.ts:199 等 8 处<br>main.ts:128 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 路径、扩展名、父目录或 mtime/size 用于分类、定位和写入保护；错误会导致读错文件或拒绝写入。 |
| `TFile.name`<br>src/vault/knowledge-repository.ts:553 等 2 处 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 路径、扩展名、父目录或 mtime/size 用于分类、定位和写入保护；错误会导致读错文件或拒绝写入。 |
| `TFile.parent`<br>src/vault/repository.ts:246 等 2 处<br>src/ui/view.ts:709 等 3 处<br>main.ts:132 等 2 处 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 路径、扩展名、父目录或 mtime/size 用于分类、定位和写入保护；错误会导致读错文件或拒绝写入。 |
| `TFile.path`<br>src/vault/repository.ts:151 等 32 处<br>src/vault/knowledge-repository.ts:112 等 24 处<br>src/ui/view.ts:215 等 4 处<br>main.ts:130 等 18 处 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 路径、扩展名、父目录或 mtime/size 用于分类、定位和写入保护；错误会导致读错文件或拒绝写入。 |
| `TFile.stat`<br>src/vault/repository.ts:258 等 12 处<br>src/vault/knowledge-repository.ts:285 等 4 处<br>main.ts:882 等 2 处 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 路径、扩展名、父目录或 mtime/size 用于分类、定位和写入保护；错误会导致读错文件或拒绝写入。 |
| `TFolder.name`<br>src/ui/view.ts:713<br>main.ts:124 等 2 处 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 用于目录识别与候选目录；误判会使目录创建/文件菜单目标错误。 |
| `TFolder.path`<br>src/vault/repository.ts:239<br>src/ui/view.ts:709 等 2 处<br>main.ts:124 等 2 处 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 用于目录识别与候选目录；误判会使目录创建/文件菜单目标错误。 |
| `Vault.adapter`<br>src/vault/knowledge-repository.ts:145 等 7 处 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 读取、扫描、创建、追加或删除失败应显式报错；不得绕过哈希与生成标记。 |
| `Vault.append`<br>src/vault/knowledge-repository.ts:516 等 2 处 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 读取、扫描、创建、追加或删除失败应显式报错；不得绕过哈希与生成标记。 |
| `Vault.cachedRead`<br>src/vault/repository.ts:331<br>src/vault/knowledge-repository.ts:295<br>src/ui/view.ts:1650 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 读取、扫描、创建、追加或删除失败应显式报错；不得绕过哈希与生成标记。 |
| `Vault.create`<br>src/vault/repository.ts:177<br>src/vault/knowledge-repository.ts:177 等 5 处 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 读取、扫描、创建、追加或删除失败应显式报错；不得绕过哈希与生成标记。 |
| `Vault.createFolder`<br>src/vault/repository.ts:138<br>src/vault/knowledge-repository.ts:149 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 读取、扫描、创建、追加或删除失败应显式报错；不得绕过哈希与生成标记。 |
| `Vault.delete`<br>src/vault/knowledge-repository.ts:506 等 2 处 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 读取、扫描、创建、追加或删除失败应显式报错；不得绕过哈希与生成标记。 |
| `Vault.getAbstractFileByPath`<br>src/vault/repository.ts:113<br>src/vault/knowledge-repository.ts:142 等 2 处 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 读取、扫描、创建、追加或删除失败应显式报错；不得绕过哈希与生成标记。 |
| `Vault.getAllLoadedFiles`<br>src/vault/repository.ts:237<br>main.ts:542 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 读取、扫描、创建、追加或删除失败应显式报错；不得绕过哈希与生成标记。 |
| `Vault.getFileByPath`<br>src/vault/repository.ts:118 等 6 处<br>src/vault/knowledge-repository.ts:134 等 24 处<br>src/ui/view.ts:1647<br>main.ts:155 等 7 处 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 读取、扫描、创建、追加或删除失败应显式报错；不得绕过哈希与生成标记。 |
| `Vault.getFiles`<br>src/vault/knowledge-repository.ts:199 等 4 处 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 读取、扫描、创建、追加或删除失败应显式报错；不得绕过哈希与生成标记。 |
| `Vault.getMarkdownFiles`<br>src/vault/repository.ts:65 等 7 处<br>src/vault/knowledge-repository.ts:265 等 2 处 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 读取、扫描、创建、追加或删除失败应显式报错；不得绕过哈希与生成标记。 |
| `Vault.on`<br>src/ui/view.ts:214 等 4 处<br>main.ts:142 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 读取、扫描、创建、追加或删除失败应显式报错；不得绕过哈希与生成标记。 |
| `Vault.process`<br>src/vault/repository.ts:619 等 2 处<br>src/vault/knowledge-repository.ts:407 等 4 处 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 读取、扫描、创建、追加或删除失败应显式报错；不得绕过哈希与生成标记。 |
| `Vault.read`<br>src/vault/repository.ts:142 等 5 处<br>src/vault/knowledge-repository.ts:136 等 13 处<br>main.ts:1166 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 读取、扫描、创建、追加或删除失败应显式报错；不得绕过哈希与生成标记。 |
| `Vault.readBinary`<br>src/vault/knowledge-repository.ts:292 等 2 处 | 精确 1.15.0 d.ts 存在；D+T；未逐项实机 | 未逐项 | 读取、扫描、创建、追加或删除失败应显式报错；不得绕过哈希与生成标记。 |
| `Workspace.createLeafBySplit`<br>main.ts:396 | 精确 1.15.0 d.ts 存在；D+T；未逐项实机 | 未逐项 | 影响打开、激活、侧栏和布局；重点防止 reveal 后 activeLeaf 仍旧、旧请求覆盖新项目。 |
| `Workspace.detachLeavesOfType`<br>main.ts:166 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 影响打开、激活、侧栏和布局；重点防止 reveal 后 activeLeaf 仍旧、旧请求覆盖新项目。 |
| `Workspace.getActiveFile`<br>src/ui/view.ts:139 等 7 处<br>main.ts:410 等 7 处 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 影响打开、激活、侧栏和布局；重点防止 reveal 后 activeLeaf 仍旧、旧请求覆盖新项目。 |
| `Workspace.getLeaf`<br>src/vault/repository.ts:651<br>main.ts:289 等 4 处 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 影响打开、激活、侧栏和布局；重点防止 reveal 后 activeLeaf 仍旧、旧请求覆盖新项目。 |
| `Workspace.getLeavesOfType`<br>main.ts:151 等 6 处 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 影响打开、激活、侧栏和布局；重点防止 reveal 后 activeLeaf 仍旧、旧请求覆盖新项目。 |
| `Workspace.getMostRecentLeaf`<br>main.ts:313 等 3 处 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 影响打开、激活、侧栏和布局；重点防止 reveal 后 activeLeaf 仍旧、旧请求覆盖新项目。 |
| `Workspace.getRightLeaf`<br>main.ts:301 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 影响打开、激活、侧栏和布局；重点防止 reveal 后 activeLeaf 仍旧、旧请求覆盖新项目。 |
| `Workspace.on`<br>src/ui/view.ts:213<br>main.ts:105 等 3 处 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 影响打开、激活、侧栏和布局；重点防止 reveal 后 activeLeaf 仍旧、旧请求覆盖新项目。 |
| `Workspace.onLayoutReady`<br>main.ts:145 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 影响打开、激活、侧栏和布局；重点防止 reveal 后 activeLeaf 仍旧、旧请求覆盖新项目。 |
| `Workspace.revealLeaf`<br>main.ts:292 等 4 处 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 影响打开、激活、侧栏和布局；重点防止 reveal 后 activeLeaf 仍旧、旧请求覆盖新项目。 |
| `Workspace.rightSplit`<br>main.ts:306 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 影响打开、激活、侧栏和布局；重点防止 reveal 后 activeLeaf 仍旧、旧请求覆盖新项目。 |
| `Workspace.rootSplit`<br>src/ui/view.ts:235<br>main.ts:313 等 4 处 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 影响打开、激活、侧栏和布局；重点防止 reveal 后 activeLeaf 仍旧、旧请求覆盖新项目。 |
| `WorkspaceLeaf.getRoot`<br>src/ui/view.ts:235<br>main.ts:320 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 影响笔记装载、视图恢复与主/侧栏归属；失败会表现为空白、重复标签或焦点不一致。 |
| `WorkspaceLeaf.openFile`<br>src/vault/repository.ts:651<br>main.ts:347 等 3 处 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 影响笔记装载、视图恢复与主/侧栏归属；失败会表现为空白、重复标签或焦点不一致。 |
| `WorkspaceLeaf.setViewState`<br>main.ts:290 等 2 处 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 影响笔记装载、视图恢复与主/侧栏归属；失败会表现为空白、重复标签或焦点不一致。 |
| `WorkspaceLeaf.view`<br>src/ui/view.ts:1335<br>main.ts:413 等 2 处 | 精确 1.15.0 d.ts 存在；D+T；1.15.0 R | 代表路径 | 影响笔记装载、视图恢复与主/侧栏归属；失败会表现为空白、重复标签或焦点不一致。 |
| `Workspace.setActiveLeaf(leaf,{focus:true})`<br>`src/ui/interaction-model.ts:156`；`main.ts:353` | D+T；1.15.0 F/R；1.15.1 R | 代表路径/未逐项已在证据中区分 | 堆叠标签中显式激活目标；缺失会导致可见页与 activeFile 不一致。 |
| `Plugin.registerView/addRibbonIcon/addSettingTab/addCommand/registerEvent/loadData/saveData`<br>`main.ts:50-161,169-181` | D+T；1.15.0 R/F；1.15.1 R | 代表路径/未逐项已在证据中区分 | 插件入口、命令、视图、设置与事件注册；失败会导致功能不可用或设置不保存。 |
| `ItemView.getViewType/getDisplayText/getIcon/onOpen/onClose/register/registerEvent/contentEl/leaf`<br>`src/ui/view.ts:188-229,1908-1915` | D+T；1.15.0 R；1.15.1 R | 代表路径/未逐项已在证据中区分 | 工作台装载、事件注册、渲染和关闭清理；关闭后迟到导航不得再报错/重绘。 |
| `Modal.open/app/titleEl/scope`、`Notice`<br>`src/ui/modals.ts`、`src/ui/property-modal.ts`、`src/ui/draft-guard.ts` | D+T；1.15.0 R；1.15.1 R | 代表路径/未逐项已在证据中区分 | 弹窗与反馈；未逐项覆盖所有 Prompt/Confirm 文案和键盘路径。 |
| `normalizePath`、`setIcon`、`setTooltip`<br>`src/vault/repository.ts`、`src/vault/knowledge-repository.ts`、`src/ui/icons.ts`、`src/ui/view.ts` | D+T；1.15.0 R（路径/图标/提示随视图渲染） | 代表路径/未逐项已在证据中区分 | 路径规范化、图标与按钮提示；`setTooltip` 会改 aria-label，调用后需重设导航标签。 |
| `parseYaml`<br>`src/domain/native-yaml.ts:10` | D+T；1.15.0 间接 R（章节 YAML 正常读取） | 代表路径/未逐项已在证据中区分 | 原生 YAML 加速/兼容解析；异常或形状不符时回退原解析器，不用于放宽写入校验。 |
| `MetadataCache.offref`、`Vault.offref`（通过窄接口）<br>`src/vault/knowledge-repository.ts:92-127` | D+T；1.15.0/1.15.1 重载后监听数为 3 | 代表路径/未逐项已在证据中区分 | 注销错误会积累监听；本轮观察数量，不证明极端重载下全部 emitter 类型均无竞争。 |
| `DataAdapter.getFullPath`<br>`src/vault/knowledge-repository.ts:605-612` | D+T；1.15.0 F/R（隐藏规则） | 代表路径/未逐项已在证据中区分 | 把 vault 相对路径交给桌面独占创建；非桌面或不支持时停止，不越界拼接任意路径。 |
| `node:crypto.createHash`、`node:fs/promises.open`<br>`src/knowledge/sha256.ts`、`src/vault/knowledge-repository.ts:70,612` | 1.15.0 F/R；1.15.1 R | 代表路径/未逐项已在证据中区分 | 只读摘要与隐藏文件 `wx` 创建；加载失败不落入纯 JS 摘要回退，独占创建 EEXIST 不覆盖。 |
| DOM/平台：`ResizeObserver`、`localStorage`、`navigator.clipboard`、`window.confirm`<br>`src/ui/view.ts`、`main.ts`、`src/ui/draft-guard.ts` | D（DOM lib）；1.15.0 视图 R；剪贴板/确认框未逐项实测 | 代表路径/未逐项已在证据中区分 | 宽度监听、今日字数、复制草稿与放弃确认；API 不可用时按现有降级/错误提示处理，不等同 Obsidian 版本声明。 |

| `FuzzySuggestModal`：`getItems/getItemText/onChooseItem`<br>`src/ui/modals.ts:82-95,342-354` | D+T；1.15.0 仅类加载，未逐项打开全部选择器 | 未逐项 | 章节/伏笔/目录选择；未覆盖每个 Suggest 的键盘、空列表和取消路径。 |
| `PluginSettingTab.display/containerEl`<br>`src/ui/settings.ts:9-103` | D+T；1.15.0 设置窗口曾打开，未逐项操作全部控件 | 未逐项 | 设置页渲染和修改；加载失败降级另有 7 项设置测试。 |
| Obsidian DOM 扩展：`createDiv/createEl/createSpan/empty/addClass/toggleClass/setText/setAttr/appendText`<br>`src/ui/view.ts`、`property-modal.ts`、`modals.ts`、`draft-guard.ts`（522 处相关 DOM 成员匹配） | 精确 1.15.0 d.ts 与 DOM lib；T；1.15.0/1.15.1 表单和视图 R | 代表路径 | 这些是 Obsidian 对 HTMLElement/Document 的声明扩展，不是 1.16+ 专属调用；本轮没有逐元素验证所有页面。 |
| `activeWindow/activeDocument` 全局运行时用法<br>UI 以显式 `window/document` 与元素 `ownerDocument` 为主 | 精确 d.ts/DOM lib；T；1.15.0 单窗口 R；多窗口未测 | 未测多窗口 | 多窗口/弹出窗口的事件归属和焦点仍未闭环；不声称已验证。 |

### 真实行为与数据安全

仅使用 `%TEMP%\moxu-parity-1.15.0\instance\vault`，原始内容只有 `书/书.md` 与两章；未打开或写入私人 vault。1.15.0 初次直接打开未登记临时库时停在启动页，登记临时库并选择“信任仓库作者并启用插件”后正常加载；先前的进程退出与 CLI 管道冲突属于隔离启动配置问题，不是插件异常。

| 流程 | 1.15.0 结果 |
|---|---|
| 初始化 | 识别 `书/书.md` 与 2 章，`readError=null`，两章均有 `contentSha256`；初始无工作台 leaf，随后主区域与右侧栏均成功打开 |
| 导航 | A→B→C、末章提示、A 连点两次到 B、章节下拉到 C 均通过；重复打开 A 前后 markdown leaf 均为 1；切到非章节 `书/书.md` 后当前作品不切换；完成后 pending=0 |
| 属性草稿 | X 显示“放弃尚未保存的修改？”；继续编辑保留输入；放弃后关闭且文件不变。Esc 后直接关闭，重开显示恢复横幅且标题值逐字一致，文件 SHA-256 不变 |
| YAML CAS | 合成章在读取后同时修改 YAML 标题与正文，旧 `metadataSha256` 保存被“属性区在读取后已变化”拒绝，外部 YAML/正文均保留；载入最新版本后只更新目标标题，外部新增正文仍保留 |
| 知识库 | 初始化、扫描、索引重建与 `_moxu/AGENTS.md` 生成通过；本轮临时项目使扫描数为 7，二次扫描同为 7；无解析中断 |
| 隐藏规则 | `.trae/rules/moxu-knowledge.md` 首次创建与重复安装通过；该目录被 Obsidian 索引隐藏，后续清理同时使用磁盘检查 |
| 插件重载 | 禁用/启用后重新加载 200 章项目，3 个知识事件监听保持为 3；没有累积。视图在重载时按既有布局恢复，本轮不把测试中主动开关视图造成的 leaf 数变化当成泄漏 |

1.15.1 / Windows 11 / `example-vault`：

- 重载当前基线 bundle 后，重复打开同一目标前后 markdown leaf 均为 1；非章节活动文件不切项目；空白 leaf 不导致异常；注入 `cachedRead`/`read` 失败后该章保留在 3 章快照且 `readError="injected cached read failure"`，解除注入后恢复。
- Esc 草稿恢复：唯一标记逐字恢复、保存按钮为“保存修改（1）”、文件不变；随后 X→“放弃修改并关闭”成功，无残留 Modal。
- 完整应用重启后：插件加载、当前项目 `雾港/雾港.md`、3 章、3 个知识事件监听、1 个工作台 leaf、35 个 `moxu-writing:` 命令；知识扫描 22 条、22 active、2 needsReview、`knowledgeWarning=null`。`dev:errors` 为 **No errors captured**。
- 26 篇 example-vault Markdown 在本轮 1.15.1 回归前后 SHA-256 集合完全一致：**0 changed / 0 missing / 0 added**；测试只主动修改过临时 1.15.0 合成章。插件 `data.json` 因测试调用 `selectProject` 被补写默认值，已恢复到 HEAD；用户原有 `example-vault/.obsidian/appearance.json` 改动保持原样。
- 长 CLI 脚本第一次因超过 Windows 命令行传参范围而无回传，改为从临时文件读取后又发现测试项目目录重叠触发自动跟随；这些失败均不计为产品缺陷。改用互不嵌套的合成项目并关闭 `followActiveNote` 后，最终取得以下有效证据：
  - 慢打开 + 项目切换：切换前 `pending=1`，切到 project-two 后释放旧请求，`pending=0`、项目保持 two、旧 focus 不恢复；随后 `renderWriteHero` 按 two 的当前章节回填 confirmed，不是旧请求写入。
  - 打开失败 + 重试：首次注入失败后停留 A、focus/confirmed=A、pending=0、报告 1 次；再次点击成功到 B，pending=0。
  - 正文草稿：A 的编辑器写入唯一未保存标记，切到 B 后再回 A，文本逐字保留；这是 Obsidian 编辑器 leaf 保留，不写入文件。
  - 行内章纲：脏 textarea 存在时点击下一章，`openChapter` 调用 0 次、活动文件仍为 A、textarea 和值保留并显示提示。项目切换入口的同类绕过则被实际复现并修复，见上表。
- “改名/删除后旧邻居”在本轮一次未正确隔离的脚本中出现过 `calls=0`，但活动项目已被测试跟随切到其他目录，**该次不作为独立通过证据**；现有判据仍由 `interaction-model` 回归和第十六轮真实改名/删除记录支撑。变化/问题/前一章卡片等入口本轮只核对共享 `navigateToChapter` 调用链，未逐按钮重新点击。

### 性能测量（不混用口径）

| 环境与样本 | 缓存/读取条件 | p50 | p95 | max | 说明 |
|---|---|---:|---:|---:|---|
| 1.15.0，200 章合成项目，9 次 | `reloadSnapshot(false)`，首次预热后走 `cachedRead` 与精确原文/hash 复用 | **5.4 ms** | **28.7 ms** | 28.7 ms | Obsidian 渲染进程内墙钟；包含项目发现与快照刷新，不是磁盘强制读取、UI 渲染或启动 |
| 同上，5 次 | `reloadSnapshot(true)`，每轮 `vault.read` 强制读取 | **318.1 ms** | **362.9 ms** | 362.9 ms | 强制读取/重解析路径，不能与热缓存数字比较或宣称同样达标 |
| Node v22.14.0，200 章 / 202,406 bytes，9 次 | 真实 `NovelRepository` + 内存 vault/read mock，热缓存 | **2.13 ms** | **3.02 ms** | 3.02 ms | 仅算法/缓存参考，不含真实 metadataCache、磁盘、Electron JIT 或 UI |
| 同上，5 次 | 同一内存 mock 的 `freshReads=true` | **2.04 ms** | **2.20 ms** | 2.20 ms | “强制读取”仍只是内存读取，不代表真实磁盘的 318 ms；本轮热/强制样本差异很小，不据此推断读取优化收益 |
| 1.15.1，`雾港` 3 章，9 次 | `tests/benchmarks/obsidian-runtime.mjs snapshot`，热缓存 | **2.4 ms** | **7.0 ms** | 7.0 ms | 仅 3 章，不与 200 章样本比较 |
| 1.15.1，启动分解一次 | CLI `dev:startup` | `communityPlugins.moxu-writing` **94.2 ms**；`communityPlugins` 97.3 ms；报告 total 1,939.6 ms | — | — | 单次插件初始化/启动分解，不是完整首屏可交互墙钟；`total` 与 paint 时间戳口径不能自行相减成结论 |

本轮没有发现可复现的性能异常或有依据的优化收益，因此**没有修改缓存、哈希、读取或渲染策略**。200 章热缓存样本的长尾与历史一样存在，不能用单次 max 推断稳定帧时间；未测 5,000 章 UI 滚动、大章编辑、真实网络盘/杀毒软件、冷启动到可交互。

### 新增回归与独立复核

- `tests/interaction-model.test.ts` 新增“ignores a late open failure after the view was closed”：进行中的章节打开未决时关闭视图，随后 reject；断言不调用 `reportError`、不在关闭后 `render`。
- 变异验证：临时删除 catch/then 中的 `if (!this.closed)` 后，该测试按预期失败（render 多调用 1 次）；恢复两处守卫后通过。单独删除 `onClose` 中的 `navigationGeneration++` 时，`closed` 与 `projectGeneration` 仍能阻断该场景，测试通过；因此该用例证明的是关闭后副作用防护，不声称单独覆盖每一代 generation 的必要性。
- 既有 pending 测试可在删除 finally 归还时失败；项目切换、旧点击失败、render 二次异常也有定向覆盖。YAML CAS 由 `repository-write-safety.test.ts` 的正文变化/YAML 变化/缺哈希回归和本轮 1.15.0 故障实测共同支撑；`repository-race.test.ts` 只覆盖 `SnapshotGate`，不能说成它覆盖了 CAS。
- `tests/project-switch-draft.test.ts` 最终 **5 项**：脏项目切换阻止、干净切换允许、当前项目重选不拦、跨项目属性调用方停止、新建/接管被拦后的显式提示与停止后续工作。`tests/_obsidian-stub.ts` 只补测试所需 Plugin/Modal/Setting 等基础类；`vitest.config.ts` 的 `resolveId` 只在测试导入 `../main` 时选择 `main.ts`，不进入 esbuild 生产配置。
- 独立复核最初“未见可证实 P0/P1/P2”的结论只覆盖其当时抽查范围；随后同一复核发现上述 P2，已逐项证实、修复并确认 closed。最终结论仍不是全量无问题证明，未覆盖极端并发、所有测试有效性、移动端/Sync/长期使用。

### 清理、最终门禁与未实测

- 1.15.0 临时库中的 `__parity1150_flow__`、`__parity1150_perf__`、`_moxu`、测试生成的 `.trae/rules/moxu-knowledge.md`、早期失败脚本留下的空 `正文/` 及空知识目录均已删除；`app.vault.getFiles()`/`getAllLoadedFiles()` 与文件系统双重检查无残留，只剩原始 3 篇 Markdown，且 SHA-256 与实验前一致。
- 所有 asar 解包均在 `%TEMP%\moxu-parity-1.15.0` 下；曾误删仓库根 `main.js` 的事故已在基线阶段用 Git 恢复，最终 blob 与基线一致。临时实例、运行时副本和证据文件不属于仓库交付物。
- 最终门禁（2026-12-14）：`npm test -- --reporter=dot` 退出码 0，**26 个测试文件 / 351 项通过**；`npm run typecheck`、精确 1.15.0 声明的全量 `tsc --noEmit -p %TEMP%\moxu-parity-1.15.0\tsconfig.json`、`npm run build`、`node --check main.js`、`git diff --check` 均退出码 0。diff 检查只有既有 LF→CRLF 提示，无 whitespace error。
- 最终生产 `main.js`：**406,390 bytes**，SHA-256 `DEEBB29F66297D92C5491E1E9D51392D7B48D2454231BDA992E4A78677B1C775`；根目录与 `example-vault/.obsidian/plugins/moxu-writing/main.js` 的字节数、SHA-256 和 Git blob 全部一致，blob 为 `d001b1fc73fa111f05009c15650f8165aa1a032dadcdb7f94ece7f4088b890c1`。`manifest.json` 两处均为 358 bytes、SHA-256 `DD9CEEB28B52ECC3C369B0EDE95748E09CD8E1A78C4295BC3CB43B84504EDCC0`、blob `150ce9ae976b43c0e7234e6e44b6511d79ca1fa84a2c57db7cbd260559a4eecb`，`minAppVersion=1.15.0`。`main.js` 与 example-vault 副本已在最终构建后同步；相对基线的变化仅为本轮项目切换守卫及调用方处理。
- 未实测：macOS/Linux 的 1.15.0、Windows 其他版本、其他主题/第三方插件组合、多窗口/弹出窗口完整流程、移动端（明确不支持）、Obsidian Sync 双端冲突、真实作者手稿、网络盘/权限故障、杀毒软件、长期运行与极端并发、所有命令弹窗的逐按钮端到端遍历。完整重启通过不等于长期无竞争证明，1.15.1 通过也不代表所有更新版本已验证。

## 第十六轮：右侧栏章节导航（2026-12-13）

### 根因与修复

| 级别 | 已复现问题 | 修复 | 独立判据 |
|---|---|---|---|
| P1 | Obsidian 1.15.1 的堆叠标签组中，`workspace.revealLeaf(target)` 只把目标标签设为可见，`activeLeaf`/`getActiveFile()` 仍指向隐藏的旧章。侧栏以活动文件判定当前章，导致标题、下拉和后续上/下一章停在旧章，表现为“点击不切换/乱跳” | `openNote`、`openChapter`、`openNoteInSplit`、写作模式已有 leaf 分支统一在 reveal 后调用 `setActiveLeaf(target, { focus: true })` | 实机修复前记录到“第1章 leaf 可见、activeLeaf 仍是第2章、file-open 无事件”；修复后 activeLeaf、活动文件、侧栏 hero 与 focus path 一致 |
| P1 | 内联章纲未保存时，`file-open` 触发 `render()`，直接移除 textarea；`inlineEditingPath` 还会残留。实测输入“未保存的导航草稿”后点下一章，编辑器消失且章节切换 | 所有视图内章节跳转统一经 `navigateToChapter`，**在调用 opener 之前**检查脏草稿；`render()` 也有同一守卫。脏编辑器存在时不打开目标、不重建并提示“先保存、取消或复制草稿”；未修改的编辑态可离开并清理 | 初次补丁只在 `render()` 拦截，独立复核发现会先把正文切到 B、侧栏留 A；已改为前置守卫。最终实机确认脏草稿点击后 activeFile 仍是原章、hero 不变、textarea 与文本完整；随后重载丢弃仅存内存的测试草稿，未写文件 |
| P2 | 首/末章只用 disabled 按钮，无提示；边界无位置文本。按钮 index 来自渲染期对象 `indexOf`，快照变化后可能过期 | 按 path 在最新排序快照中解析相邻章；边界改为可聚焦的 `aria-disabled`，点击提示“已经是第一章/最后一章”，显示 `n / N · 第一章/最后一章`；导航串行化避免连点竞争 | 实机首章/末章提示与位置文本正确；第1→2→10章、连续 3 次上一章、章节下拉均通过，markdown leaf 数保持 4，无重复标签 |
| P2 | 渲染后目标章被改名/删除时，旧 path 仍可能用于导航；第一次修复尝试回退 activeFile，实测会相对另一章跳转 | 点击以最新排队焦点为当前位置，渲染章仅在旧焦点失效时兜底；当前章或原邻居在最新快照消失时明确提示，不回退隐藏旧叶、不跳错误章 | 纯逻辑回归覆盖当前章/邻居删除；实机确定性移除快照，分别确认“重新选择”和“目标已改名/删除”提示且 activeFile 不变；随后恢复快照 |

### 导航契约

1. 显示章：`focusChapterPath` 命中当前排序快照时优先；否则按 `getActiveFile()?.path` 命中；再退回第一章。章节列表与大纲共用这一解析。非章节活动文件不会把侧栏带到项目外。
2. 方向导航：点击时按 path 重新解析最新排序快照，并从最新排队选择推进；不依赖对象身份或渲染期 index。按钮保留渲染时邻居 path；若该邻居已改名/删除，明确提示“目标章节已改名、删除或不在当前作品中”，不静默改跳新邻居。
3. 直接入口：`navigateToChapter` 与 `openChapter` 均拒绝不在当前章节快照中的 path；章节属性“打开原笔记”、章节列表新分屏也使用同一快照边界。普通笔记 `openNote` 不套用章节限制。
4. 边界：首/末章按钮可聚焦、保留固定 `aria-label`，以 `aria-disabled`、`title`/`aria-description`、位置文本和点击 Notice 反馈；单章显示“唯一章节”；0 章显示空态“还没有可写的章节”。`setTooltip` 会改写 `aria-label`，调用后必须重设。
5. 并发：导航串行打开；点击后立即显示目标章和“导航中…”。只有最新 generation 可以回滚焦点；中间章 `file-open` 不覆盖更新的排队目标；项目切换作废旧请求并清空 pending/focus。已确认章与排队目标分开记录，失败回到实际已打开章。
6. 草稿：所有会换章的视图入口在调用 opener 前检查脏章纲；脏编辑器保留 textarea、焦点和原活动文件。未修改编辑器可直接离开。

### 同类入口覆盖

| 入口 | 判定 | 依据 |
|---|---|---|
| 写作页上一章/下一章 | 已修，共享方向控制器 | `navigateChapterDirection`；path 重解析、渲染邻居校验、边界反馈、队列 |
| 章节下拉 | 已修，共享 `navigateToChapter` | 同一快照校验、队列与草稿守卫；守卫失败恢复原 select 值 |
| 写作页/大纲页/资料中“打开正文” | 已修，共享 `navigateToChapter` | view.ts 三个按钮均调用同一控制器 |
| 章节列表卡片、键盘打开、右键“打开章节” | 已修，共享 `navigateToChapter` | 列表 open 闭包；高亮改用 `resolveDisplayChapter` |
| 章节右键“在新分屏打开” | 已修，增加章节快照校验 | `openNoteInSplit` 仅用于章节调用；reveal 后显式激活 |
| 前一章卡片链接 | 已修，共享 `navigateToChapter` | 使用 planning 给出的 path，点击时重新校验 |
| 变化来源章、核对“定位章节” | 已修，共享 `navigateToChapter` | 失效/缺失 path 不再直接交给 opener 静默打开 |
| 大纲章节选择行 | 不受正文导航影响 | 只改变大纲详情选择，不打开正文；`resolveOutlineChapterPath` 按 path 回退 |
| 变化“打开原笔记”、核对问题文件、设定/知识/卷笔记 | 保持通用 `openNote` | 目标可能不是章节，不能套用章节快照限制；统一 reveal+activate 修复同样适用 |
| 章节属性弹窗“打开原笔记”、`onWrite` | 已修/共享 opener | 打开时按 `target.kind` 或章节快照成员身份识别章节（覆盖无 `type` 章节），走 `openChapter`；其他笔记走 `openNote`。无 `type` 章节实机计数确认 |
| 命令“打开章节属性”/“编辑当前章纲” | 不受上/下一章 index 缺陷影响 | 按活动文件或显式章节记录定位；表单写入有独立版本校验；其“打开正文”走上述章节分支 |
| 新建章节后打开、进入写作模式 | 共享 opener | `createChapter` 调 `openChapter`；`enterWritingMode` 复用同一 leaf 激活逻辑 |

### 自动化与真实运行证据

- `tests/interaction-model.test.ts` 现有 **53 项通过**：path 身份、首/末/单章/空列表/过期 path、显示章优先级、reveal 后激活、直接失效入口、打开失败回滚、B 成功/C 失败回到 B、reveal 异常但文件已激活、中间 `file-open`、慢请求连点、项目切换作废旧请求。`tests/repository-scan.test.ts` 另有内存 Markdown 与真实临时磁盘 UTF-8/CRLF 字节夹具，验证缺 order + 重复 order 时整体按文件名排序，测试结束删除临时目录并复核原文未变。
- 新增控制器回归先在旧实现上实际失败 3 项（直接失效 path 仍调用 opener、打开失败不回滚、旧失败阻断新点击），修复后通过；后续新增断言分别覆盖邻居消失、项目切换与中间事件。未删除或弱化既有断言。
- 真实 Obsidian **1.15.1 / Windows 11**、`example-vault`：3 章顺序切换、2 章作品切换、首/末提示、A 连点两次到 C、重绘后继续、慢打开时立即显示 C/“导航中”并最终到 C、章节下拉、章节搜索过滤后直接打开、资料搜索态返回、刷新进行中点击、设定/变化/项目索引等非章节活动文件、项目外活动文件（关闭跟随切换后，侧栏仍停在雾港第 2 章）、真实空白 leaf 导致 `getActiveFile()=null`、单章 `1 / 1 · 唯一章节`、0 章空态、缺/重复 order、非法 YAML 与真实注入 `cachedRead`/`read` 异常（`readError` 有值、章节仍在快照）均复测；重复打开同一目标前后 markdown leaf 数均为 1；脏草稿阻断、项目间切换、完整重启均复测。主区域与右侧栏的标题、位置、焦点和活动文件一致；固定 `aria-label` 为“上一章/下一章”。
- 真实改名/删除后的旧按钮已单独复测：在同一合成项目内改名原下一章后 `openChapter` 调用 **0** 次，提示“目标章节已改名、删除…”；删除当前章并关闭测试期“跟随当前笔记”后，`openChapter` 同样 **0** 次，当前项目不变，提示“当前章节已不在最新章节列表…”。删除活动章时 Obsidian 会激活旧叶并可能触发既有跟随切项目，因此该场景必须隔离 `followActiveNote`；这不是方向按钮跳转。另有确定性内存快照与自动化回归覆盖相同契约。
- 导航零写入：本轮开始前记录 53 个文件 SHA-256；结束时除主动同步的插件 `main.js` 外，保留的 Markdown、配置与其他采样文件 **0 changed / 0 missing**。最终又对 example-vault 全部 **26 个 Markdown** 做了一次导航前后 SHA-256 对比：**0 changed / 0 missing / 0 added**；另一次对 vault 内除 `.git` 外 **50 个文件**（含 `.obsidian` 配置）做完整哈希，导航往返并等待 2.5 秒后同样 **0 changed / 0 missing / 0 added**。测试仅创建/修改 `__nav_audit__` 合成目录，结束后经 `vault.delete(folder, true)` 删除，磁盘与 `getFileByPath` 均确认不存在；`activeProject` 恢复为 `雾港/雾港.md`。测试期间未保存脏 textarea，重载丢弃，未写正文或章纲。
- `dev:errors` 最终为 **No errors captured**；截图：`%TEMP%\moxu-navigation-20261213\final-static.png`、`final-main-sidebar.png`、`final-first-boundary.png`；结构化结果：同目录 `runtime-results.json`、`runtime-edge-results.json`、`runtime-main-delete-results.json`。CLI 截图可能拍到与 `activeLeaf` 不同的可见标签；首章截图中的空白新标签页即属此情况，活动文件与 Notice 以同次 eval/DOM 为准。这些是临时证据，不入库。
- **当前兼容下限为 Obsidian 1.15.0**（2026-12-13 按用户要求调整，不再以 1.8.7 为兼容目标）；两个 manifest 均已改为 `minAppVersion: 1.15.0`。`setActiveLeaf(leaf, { focus: true })`、`revealLeaf` 以及本项目使用的 `getFullPath`、`vault.process`、`onHistoryBack`、`parseYaml` 已在相邻的 `obsidian@1.14.4` 类型声明中核对，并用临时 tsconfig 将 `obsidian` 类型指向该包，对 main、src、tests 全量执行 `tsc --noEmit`，退出码 0；未改依赖。这不是精确的 1.15.0 声明包（npm 未发布该版本）或 1.15.0 应用本体实测，也不证明所有更新版本。当前导航最终构建只在 **1.15.1** 实测；更早轮次的 1.15.0 验收不自动等同于本构建通过。
- 未实测：macOS/Linux、其他主题/插件组合、多窗口/弹出窗口、Sync 双端、真实作者手稿、网络盘/权限故障、长期使用。未做所有命令弹窗的逐按钮端到端遍历；入口表依据调用链与共享 opener 判定。完整重启通过，但不等同于长期运行无竞争。独立只读复核发现的“旧 generation 不归还 pending”和“完成重绘异常导致二次递减”均已补回归并经同一代理复核 closed；正文编辑器草稿在一次性合成章输入后切走再返回，内容逐字保留，随后删除合成章。
- 最终门禁：**25 个测试文件 / 345 项通过**；`npm run typecheck`、`npm run build`、`node --check main.js`、`git diff --check` 通过（仅仓库既有 LF→CRLF 提示，无 whitespace error）。
- 最终生产 `main.js`：**405,734 bytes**，SHA-256 `6B45CDBD51BA837DDCFDC4C2AA4692E2F56F45FF609EC1DF6FF9405B2852FC74`；根目录与 `example-vault` 的 Git blob 均为 `6a454334115547ef36c5140134f4106ab739fb8bb771b675025d24782e5a0666`，`manifest.json` blob 一致。最终 bundle 重载后在雾港第 1→2 章冒烟通过，`dev:errors` 无错误。未提交、未推送；HEAD `8909b98`，仍领先 `origin/main` 2 个提交。

## 第十五轮：启动、交互与写入竞争整备（2026-12-13）

本节只记录当天对当前工作区新增修复的证据；前一轮性能数字属于对应构建，不冒充本轮复测。延迟完成的独立复核又发现 2 个 P1，已补修；早先“3 个 P1”只是当时已证实集合，不是全量审计结论。

### 已证实并修复

| 级别 | 问题与触发时序 | 修复 | 独立判据 |
|---|---|---|---|
| P1 | 项目索引在 `findProjects([activePath])` 读取期间发生 mtime 变化时被 `continue` 跳过，`reloadSnapshot` 把“暂时竞争”当成项目删除，清空 `currentProject` 与快照，工作台可能回到空状态 | 明确抛出“读取期间发生变化，请重试”；不把 mtime 变化解释为删除，旧 `currentProject`/`snapshot` 在失败刷新中保留 | `repository-scan` 回归在旧实现返回 `[]`、新实现拒绝；真实 Obsidian 注入确认两者均保留 |
| P1 | 未被 Obsidian 索引的隐藏 `.trae/rules/moxu-knowledge.md` 在 `read` 确认不存在后、`adapter.write` 前被其他进程创建，旧实现会直接覆盖作者内容 | 桌面端通过 `getFullPath` + `node:fs/promises.open(..., "wx")` 独占创建；`EEXIST` 转为停止覆盖提示；已索引文件仍走 marker + hash + `process` 路径 | 真实临时目录在首次读取后写入作者文件，旧测试证明会覆盖，新测试确认拒绝且字节不变；实机验证创建与重复执行幂等 |
| P1 | 旧章节上下文清理只在第一次读取时检查生成标记，随后直接 `delete`；若文件在读取后被改成作者内容，仍可能被删除 | 删除前重新获取文件、读取并复核 SHA-256 与生成标记；变化即停止整个清理，不再继续删除 | `fresh-vault` 回归在旧实现返回成功并删除，新实现报错且作者内容保留 |
| P1 | 两个规则更新并发通过同一 base 预检；A 成功后，B 在主规则 CAS 失败，旧回滚逻辑会删除或覆盖 A 已写入的 `rules.before.json` | 先提交 `rules.json`，成功后才更新 `rules.before.json`；主规则失败完全不碰指针。指针更新失败明确报告“主规则已保存、指针失败”，历史副本仍在 | 新增并发回归：A 成功、B 失败后指针保持 A 写入的 base；既有失败测试改为断言指针零写入 |
| P1 | 已存在的隐藏规则在 hash 预检后、`adapter.write` 前被改成手写内容，仍可能被覆盖 | 改用 `adapter.process`，在原子读取—修改—写入回调内复核 hash 与生成头；不支持 process 时停止 | 新增回归在 process 前注入手写内容，旧实现覆盖，新实现拒绝且不调用 write |
| P2 | `loadData()` reject 会中断 onload；非法 JSON 虽由 Obsidian 兜底，但权限/读取异常仍会使插件不加载；字段级坏类型也会污染设置控件或新建项目默认值 | 设置读取失败时记录错误并以默认值继续注册，布局就绪后提示且不自动覆盖原文件；已知字段按类型/范围规范化 | 新增 `settings.test.ts` 7 项；实机包装插件原型让新实例 `loadData` reject，插件和视图仍加载、提示出现，恢复后原 activeProject 回来 |

`node:fs/promises` 与 `node:crypto` 一样由 esbuild 保留为桌面运行时内置模块。Obsidian 没有 CAS delete，最后一次重读后的瞬间替换仍是平台级残余竞争，不宣称已彻底消除。

### 自动化与真实运行证据

- 基线：24 文件 / 315 项通过；后续新增项目竞争、隐藏规则创建/更新竞争、上下文删除竞争、派生源文件不变、规则并发指针、设置规范化等回归，**25 文件 / 328 项通过**（新增 `settings.test.ts`）。`npm run typecheck`、`npm run build`、`node --check main.js`、`git diff --check` 通过，VS Code 诊断为 0。
- 最终生产 `main.js`：**399,906 bytes**，SHA-256 `8161505F1777C1B9A9E4701DE4F89FC05B27EB5A08D479BB9F847A31120CE2B1`。
- 损坏 `data.json`：写入非法 JSON 后重载，Obsidian 1.15.1 仍启用并加载插件，未复现启动阻断；原配置随后恢复。另通过原型注入 `loadData` reject，确认新实例使用默认值继续加载并显示“原 data.json 未被覆盖”的提示；恢复原型后原 activeProject 正常读取。
- 真实 Obsidian 1.15.1 / Windows 11：连续 5 次重载后 1 个工作台 leaf、3 个知识事件监听；完整应用重启后自动恢复 1 个 leaf、当前项目和 5,000 章快照，`dev:errors` 无错误。启动面板本次 `communityPlugins.moxu-writing` 为 **169.1 ms**（另一次重载采样 487.7 ms）；不是完整首屏可交互墙钟。
- 5,000 章合成项目的章节、大纲、变化、设定、伏笔、知识、核对、写作八个主标签均渲染，无横向溢出或“暂时无法读取”；章节列表按上限显示 100 条。
- 属性表单：未保存输入触发关闭确认，“继续编辑”保留，“放弃并关闭”后文件字节不变；外部修改 YAML 后旧表单保存被拒绝，外部新值保留、旧草稿仍可复制；允许正文新保存并保留该正文，同时只更新授权属性与既有自定义字段。专用测试章已删除。
- 缓存：等长修改后 hash/summary 更新，改名后旧路径消失且新路径存在，删除后条目消失。项目读取故障显示错误页与“重新读取”，解除注入后重试成功。
- 性能（同一合成库、最终构建、9 次）：5,006 个 Markdown / 5,008 条知识结果的热重复扫描 p50 **5.5 ms**、p95 **7.5 ms**；5,000 章 `reloadSnapshot(false)` p50 **39.3 ms**、p95 **63.7 ms**。这两个数字均为热缓存，不代表启动、强制磁盘读取、UI 滚动或 200 章项目；200 章本轮未重新采样。
- 派生索引重建测试确认源 Markdown、`rules.json`、`vocabulary.json`、`review.md` 字节不变；`log.md` 仅按设计追加审计事件。

### 本轮未验证 / 后续

- 未在 Obsidian 1.8.7 应用本体、macOS、Linux、其他主题、Sync 双端、真实作者手稿、磁盘权限故障、杀毒软件/网络盘或长期使用中验证；桌面专用清单不覆盖移动端。已核对 1.8.7 类型声明包含 `getFullPath`、`vault.process`、`loadData`、视图注册与 `detachLeavesOfType`，但不含当前类型包中的 `Modal.onHistoryBack`；因此旧版 Esc/历史返回是否经过草稿保护仍未闭环，列为 P2 兼容风险。1.15.1 的标题栏、背景和取消按钮关闭保护已实测。
- 未做真实跨文件原子回滚；重排、规则更新和批量派生写入仍是部分成功后报告与人工恢复路径。移动成功但 route 审计失败的 UI 补偿路径有源码提示，本轮未做真实故障注入。
- 未完成所有模态框的纯键盘、读屏、200% 缩放和高对比验证；本轮只做了关键属性表单关闭路径和主区域溢出检查。
- 私人 vault 未用于测试；启动实验仅涉及公开/临时合成库。一次全写入链只读复核延迟报告了规则并发指针和隐藏规则复检两个 P1，均已补修并新增回归；此前四个定点片段复核“未见 P0/P1”只覆盖指定范围，不能代表完整 diff。新增规则顺序与设置补丁的定点复核结论为“未见 P0/P1”，但仍未覆盖 `saveData` 全部调用、回退消费和完整 diff，不宣称全量独立评审通过。

## 第十四轮：原生能力、内容寻址缓存与热点复测（2026-12-12）

本节记录当前实现证据；第十三轮及更早数字只代表对应历史版本，不与本轮最终构建混用。

### 原始 API 与运行时核对

- 本机 npm 临时解包 `obsidian@1.8.7` 声明：`parseYaml(yaml: string): any`、`CachedMetadata.frontmatterPosition`、`metadataCache.on("changed", (file, data, cache))`、`on("deleted")`、`on("resolved")`、`getFileCache` 与 `fileManager.processFrontMatter` 均存在。1.8.7 的 `parseYaml` 声明早于本轮安装的 1.16.0 类型包；未在 1.8.7 应用本体上实测，最低版本运行时行为仍未闭环。
- Obsidian 1.15.1（installer 1.15.0）/ Electron 43.8.4 / Windows 11 实机：`parseYaml` 可直接解析当前 YAML 字符串；普通标量、日期字符串、重复键抛错、非法 YAML 抛错与 `yaml` 库一致。复杂键会变成 `"[ a, b ]"` 字符串键，锚点/别名会展开，顶层 `null`/数组可返回非对象，因此不能无条件替代 fail-closed 解析。
- 社区插件提交规范要求 Node/Electron API 仅限桌面。2026-12-12 按用户确认的桌面专用范围，`manifest.json` 与示例库清单均改为 `isDesktopOnly: true`；只读扫描优先使用 `node:crypto` 的 `createHash("sha256")`，esbuild 将 `node:crypto` 保留为外部内置模块。保留已知向量探测及 `createHash`/摘要调用异常或结果不一致时的纯 JS SHA-256 回退；模块加载失败不在该回退范围内，未新增运行时依赖。
- `processFrontMatter` 的既有实测结论再次由代码审查确认：写入仍走 `updateProperties`/`updateOrderProperty` 的原文局部变换；新增源码回归测试扫描 `main.ts`、`repository.ts`、`knowledge-repository.ts`、`property-modal.ts`，出现该调用即失败。

### CPU 归因

- 真实 Obsidian CDP Profiler 对 5,005 篇合成库采样：首轮扫描约 2.6–2.9 s 时，`yaml` 解析/compose 约 0.9–1.26 s，JS SHA-256 约 0.2–0.55 s，摘要/规则分类约 0.45–0.58 s，GC 最高约 0.6 s；`vault.cachedRead` 5,003 次累计墙钟约 4–20 ms，`getFirstLinkpathDest` 在该语料调用为 0（无正文链接），不是主因。
- 优化后冷 YAML profile：原生 `parseYaml` 自身在 1,000 篇样本约 8.9 ms p50；扫描剩余主要是分类、对象分配、签名 JSON 与偶发 GC/长任务。二次 profile 的 `scan` inclusive 约 514 ms，其中 `analyzeKnowledge` 约 494 ms；后续通过属性值记忆化、作用域/规则预编译、kind 复用及完整结果签名消除重复全量分类。
- 结论：此前 Node 侧 0.77 s 与运行时 2.6 s 的差值主要来自 Node 与 Electron JIT/GC 差异、yaml 文档对象构建、逐文件正则/数组分配和 GC，不是磁盘读取或链接解析。未声称精确归因到每一个 VM 内部帧；`(program)`/GC 无法映射到源码行。

### 自动化、构建与差分

- Node `crypto` 切换后完整 `npm test -- --reporter=dot`：**24 个测试文件、315 项通过**；覆盖 Node `crypto` 默认路径及字符串/字节输入、平台实现一致/不一致/调用失败、原文精确相等缓存、等长替换、复杂键/重复键/非法 YAML、原生解析拒绝与形状不符、链接全库依赖、review 决定失效、快照原文复用、`processFrontMatter` 禁用。
- `npm run typecheck`、`npm run build`、`node --check main.js`、`git diff --check` 均通过；后者只有仓库既有的 LF→CRLF 提示，无 whitespace error。未删除或弱化既有断言。
- 新增 `tests/reads-differential.test.ts` 直接从 UTF-8 字节构造 BOM/CRLF、注释引号、复杂键、锚点、重复键、非法 YAML、无结束 `---`、开头水平线、空映射、顶层标量、flow map、日期/前导零；逐项比较“原生辅助读取”和原 `parseFrontmatter` 的值/错误。链接样本覆盖代码块、行内代码、`%%`、HTML 注释、YAML 链接、别名与 `.md` 短链；可写夹具逐一验证属性修改前后正文完全相等。
- 真实 Obsidian 端到端新旧差分：同一 `moxu-scale-vault` 5,005 个 Markdown、扫描结果 5,007 条，临时切换到 HEAD 旧 `main.js` 与本轮构建，剔除 `updated`、`inboxAgeDays`、`shard` 后逐 note 比较：**0 missing、0 added、0 changed，metrics 完全一致**。
- `.tmp-fresh-vault/审计差分` 从磁盘构造 13 个 Markdown + 1 个附件，包含同名地点/别名、同名旧印、`.md#锚点`、缺失链接、Sync 冲突副本和上述 YAML/链接异常；新旧 bundle 各扫描一次，14 个条目同口径比较 **0 changed**。这不是所有可能 YAML/Markdown 语法的穷尽证明。

### 性能（真实 Obsidian 1.15.1，Windows 11）

固定语料：`%TEMP%\moxu-scale-vault`，5,005 个 Markdown 文件、扫描 5,007 条（含附件/索引差异），约 3.73 MB；`.tmp-fresh-vault/性能200章` 为 200 章。均为合成数据，不是作者手稿。脚本：`tests/benchmarks/obsidian-runtime.mjs`，通过官方 CLI 调用真实插件；`tests/benchmarks/reload-cache.mjs` 仅为 Node 微基准，不冒充 Obsidian 扫描。

| 场景 | 旧 HEAD 同环境 | WebCrypto 构建（Node `crypto` 切换前） | 判定 |
|---|---:|---:|---|
| 5,005 篇知识扫描，9 次，含签名与读取 | p50 1,591.6 / p95 1,680.8 / max 1,680.8 ms | **最终构建 p50 44.8 / p95 275.9 / max 275.9 ms**（过程构建 p95 曾为 139–177 ms） | p95 < 1 s，通过（相同输入复用完整结果） |
| 强制全量重分类，15 次 | 同上历史量级 | **p50 706.0 / p95 883.0 / max 883.0 ms**；早期 9 次采样曾出现一次 2.7 s 长任务 | 最终采样 p95 < 1 s；后台 GC/其他任务仍可能造成长尾，不承诺每次 < 1 s |
| 清 YAML 原文缓存，9 次 | 同上 | **p50 766.0 / p95 796.7 / max 796.7 ms**（早期采样 p50 582.3 / p95 760.5） | 冷 YAML 重算 p95 < 1 s |
| 200 章 `reloadSnapshot(false)`，31 次 | 第十三轮记录约 892 ms（条件不完全相同） | **最终构建 p50 7.8 / p95 13.8 / max 18.2 ms**（11 次过程采样曾因项目哈希导致未命中，修复后以 31 次为准） | p95 < 20 ms，通过 |
| 200 章 `reloadSnapshot(true)`，3 次抽样 | 磁盘读主导 | 346.8–964.1 ms | 未优化，不声称 < 20 ms；强制磁盘读取路径仍可能阻塞 |

切换为 Node `crypto` 后，同一台 Windows 11 / Obsidian 1.15.1 环境复测：5,005 篇重复扫描 9 次 p50 **68.0 ms**、p95 **332.9 ms**；每轮清 Markdown 原文缓存、强制重新解析和哈希 9 次 p50 **385.8 ms**、p95 **436.5 ms**，均低于知识扫描 1 s 目标。200 章常规快照两轮各 31 次分别为 p50 8.2 / 9.1 ms、p95 **27.1 / 28.7 ms**、max 45.1 / 87.9 ms；p95 未稳定达到 20 ms 目标，不能沿用切换前的达标结论。该快照路径使用同步 `sha256Hex`，不调用本轮修改的异步 Node 扫描哈希，长尾不能归因于 `createHash`；本轮未继续定位这些后台抖动。

采样期间 Obsidian 后台存在 GC/其他任务，单次 max 不能当作稳定帧时间；以上数字可由仓库脚本复现，但第三方机器、主题、插件与库内容会改变结果。未测启动到可交互的完整墙钟，也未证明“启动全量校验不劣于现状”的精确阈值；插件启动仍执行全量读取与首次分类，后续重复扫描才命中结果签名。

### 故障注入、写入与实机回归

- 事件：真实 Obsidian 中连续修改合成笔记（含正文等长变化）后扫描，kind/摘要/hash 更新；删除后条目消失；rename/delete 清理缓存；插件 `onunload` 注销 3 个监听，重载后仍为 3 个而非累积。事件只作失效提示，即使丢弃也会因每轮读原文和链接签名而重算。
- 外部写入：通过 Obsidian vault/adapter 路径写入后重新扫描，原文与摘要更新；未把 mtime/size 当作 Markdown 新鲜度证据。Sync 冲突副本、同名文件与缺失附件在差分语料中保持独立条目/警告，未合并。
- 链接依赖：新增/删除同名地点或重命名后，下一轮重新执行目标与歧义判断；全库名称索引和原生 `cache.links` 纳入快照签名。自动化另有“源原文不变、原生目标从存在变缺失”导致结果对象与 unresolved 指标更新的回归。
- 写入字节：真实 Obsidian 合成章 `审计原生/写入.md` 保存 `summary` 后，YAML 后正文逐字相等，正文 SHA-256 `912f0246cd8c36952b48d3437255bd5ac62ca77cd27614356c0eb9b370b82b7b`；用旧 YAML 版本再次保存被“属性区已变化”拒绝，外部新值未覆盖。
- 实机插件重载、完整应用重启后加载正常，`dev:errors` 无错误。本轮只对属性保存、扫描/刷新、链接与删除做了定向回归；第十三轮的重排、知识移动/撤销、规则回退、完整 UI 与中文 IME 结果不自动等同于本轮已重新全测。

### 独立复核

- 独立只读评审首次报告 0 P0、2 P1、2 P2：异常 YAML 的原生回退 frontmatter 未进知识签名；读取失败时快照可能复用旧元数据；循环 YAML 引用会让签名序列化抛错；事件 `offref` 调错对象。均已修复并新增定向回归，同一评审复验 **4 项 closed，未见新增可证实 P0/P1**。
- 实机通过包装 `metadataCache.offref`/`vault.offref` 观察到一次重载发生 5 次注销调用（含旧实例与重载过程），新实例保留 3 个监听，`dev:errors` 无错误。
- 评审未覆盖移动端、Sync、真实长期使用与全量 UI；上述结论仅限缓存/签名/YAML 定向范围。

### 未验证与限制

- Node `crypto` 版本生产 `main.js`：**397,674 bytes**，SHA-256 `1670BB86F483A69A4F771EBA82AC9F3930BB789389BB5B23E879BDC3360BD0C4`；已同步到 `example-vault` 与临时测试库的插件目录，两处 bundle 哈希一致。
- **未在 Obsidian 1.8.7 应用本体验证**；仅核对了该版本 API 声明。Node `crypto` 已在 Obsidian 1.15.1 / Electron 43.8.4 / Windows 11 实机确认可用：故障注入包装 `createHash` 后，一次清缓存扫描观察到 257 次调用，摘要与纯 JS 实现一致，`dev:errors` 无错误；但最低版本运行时与 YAML 实现差异仍未闭环。当前为桌面专用，不再验证或承诺 iOS/Android 移动端。
- **未做 Sync 双端并发、真实冲突恢复、长期作者使用、真实手稿性能、磁盘故障/权限错误、杀毒软件或网络盘压测**。
- 未测完整启动墙钟、UI 长列表滚动与大章编辑延迟；`freshReads=true` 的强制磁盘读取仍为数百毫秒级，不属于已达标的保存后常规刷新。
- 知识结果签名包含 mtime 作为变化信号，但实际正确性仍由原文/hash/链接内容保证；mtime 异常本身不会授权复用旧 Markdown 解析。附件仍保留原有 mtime+size 快速路径，其字节变化若两者被外部精确伪造，不在本轮威胁模型内。
- 复用同一 `KnowledgeScanResult` / `VaultSnapshot` 对象要求调用方只读；仓库内现有 UI/上下文路径未发现原地修改这些对象，UI 知识列表排序已改为不修改 `result.notes`。第三方若通过非公开插件 API 直接修改返回对象，不在兼容承诺内。
- 本轮为性能与只读语义优化，不构成跨文件事务、Sync 冲突解决或端到端数据安全证明。

## 第十三轮：功能审计、真实性与数据安全（2026-12-12）

### 自动化与构建

- 最终完整 `npm test -- --reporter=dot`：**20 个测试文件、280 项全部通过**；新增 40 项回归，覆盖 YAML/正文分离版本、缺哈希 fail-closed、路径穿越、重排结果、正文与属性链接歧义、prior、上下文地点/新鲜度、中文伏笔状态、顺序误报、代码保护、规则决定/缓存/失败补偿、标题栏草稿拦截。
- `npm run typecheck`、`npm run build`、`node --check main.js` 均通过；最终生产 bundle 的字节数与 SHA-256 在最后一次构建后重新记录于本节末尾，避免使用过程快照。
- 最后一次完整命令（2026-12-12 17:40 后）：`npm test -- --reporter=dot` **20/20 文件、280/280 通过**；`npm run typecheck` exit 0；`npm run build` exit 0；`node --check main.js` exit 0。最终 `main.js` **390,551 bytes / 381.4 kb**，SHA-256 `0d46ff290460d3148796547d431a3d7eb89cacb1a837c1af9fb928f25422cfc6`。`git diff --check` exit 0，只有仓库既有 LF→CRLF 提示，无 whitespace error。未删除或弱化原测试断言；`example-vault/.obsidian/appearance.json` 的用户原改动保持未回滚。

### 关键写路径保留证据

- 内存 vault 回归：原始 YAML 前缀不变、正文从“旧正文”变为“自动保存的新正文”后，属性保存成功且新正文保留；YAML 前缀被外部改变时拒绝旧表单，外部内容不变。
- 对正文 `自动保存的新正文，不能丢` 的局部属性变换，正文区 SHA-256 前后均为 `1d294c951a43d7c714e147d142854d0de12da222d62f3b3ee781cbc4cad21eeb`，`summary` 正常写入。该证据来自实际 `updateProperties`/`updateScalarProperty` 转换，不是真实 Obsidian 编辑器保存链路。
- 重排增加写前逐项版本预检；若提交中失败，返回已完成、失败、未完成列表及旧 order。明确不声称跨文件原子回滚。三章真实 Obsidian 重排前后，正文区（去掉 YAML 分隔区）SHA-256 一致：出发 `4c052f598b830d11ca67eb4da00f5c0b1c04162a6834bd115cc5a6fa6365da7a`、重排乙 `6b3f5947b7d054ad480f2d10b68d19a47aec4fad60651d7089e55259a5285f15`、重排丙 `2d522408d645fb3ef357fefc5bc1339dc27a3e6929cb37fd121e2a1dd063741e`；变化仅为 order 标量与整文件哈希。
- 规则最终写入失败的故障注入：`rules.json` 保持原内容，`rules.before.json` 恢复原内容，history 保留。

### 性能（本轮重新测量）

环境：Node `v22.14.0`、Windows 11；均为内存/纯函数测量，**不是 Obsidian vault 扫描或 UI 首屏基准**。

- `npm run benchmark:knowledge -- 500`：500 章 + 20 人物，共 520 文件、950,726 UTF-8 字节；最终 9 次分类采样中位 **21.99 ms**，最小 16.77、最大 32.94。该 benchmark 不读盘、不解析 YAML、不取 metadataCache。
- 500 章 + 100 伏笔的领域函数 7 次采样：`sortChapters` 中位 **0.08 ms**（0.07–0.24）；`analyzeContinuity` 中位 **2.04 ms**（1.23–3.21）；单章 `buildChapterContextMarkdown` 中位 **0.60 ms**（0.53–2.33）。
- 真实 Obsidian 1.15.0 / `moxu-scale-vault`：5,005 篇 Markdown、知识扫描总字节 3,729,869；新增全库链接名索引 5 次为 **9.2–14.1 ms，中位 10.9 ms**；完整 `scanKnowledge()`（实际读 Markdown、解析、分类）一次 **1,827 ms**，0 parse error，因 `files>5000` 正确关闭全量上下文。该库作品索引未指向压力生成章节，因此没有伪报“500 章作品首屏/扫描”数据；未测 UI 滚动与大章编辑延迟。
- 知识 Markdown 扫描改为每轮实际读取并重算 SHA-256，不再仅凭 mtime+size 复用；上述分类数字不能代表真实磁盘扫描耗时。未重新做 Obsidian 内 500 章首屏、滚动或 10 MB 单章测试。

### 真实 Obsidian 验证（2026-12-12 续作，替代此前 blocked 状态）

环境：Obsidian CLI 报告 **1.15.1（installer 1.15.0）**；Windows 11；仅操作仓库内 `.tmp-fresh-vault`、临时 `moxu-scale-vault`，以及只读取命令清单的 `moxu-scale-vault`。未打开或写入 `Project-X`、`XWC`、`MyVault`、`XN`、`XvvC`、`X-2026`、`X-99`、`M`、`TestForDev` 等私人库。最新 `main.js`/`styles.css` 已复制到测试库并执行 `plugin:reload id=moxu-writing`；最终 `dev:errors` 无新增错误。33 个命令面板命令加 2 个编辑器选区回调与矩阵 C01–C35 对应。

以下为真实 Obsidian 运行时通过 `obsidian eval` 调用插件 API、触发 DOM click/input/composition 事件及 CLI 文件读取得到的结果。**不是真人长期鼠标/键盘试用，也不等于系统中文 IME 实测。**

| 流程 | 实际操作与结果 | 证据边界 |
|---|---|---|
| 连续正文/章纲保存 + YAML 冲突 | 正文“运行时正文保留检查。”存在时更新 summary 成功；属性表单修改章纲并保存成功、Modal 关闭、正文逐字保留，测试章纲随后清空；外部改 YAML 后旧表单更新抛“属性区在读取后已变化（YAML SHA-256 不一致）”，外部值保留 | 通过；回归另覆盖正文变化而 YAML 不变 |
| 属性草稿 | 修改章纲使按钮显示 `（1）`；标题栏 X 先显示放弃确认；继续编辑保留；再次 X → 放弃并关闭；重开无“已恢复上次未保存的输入”，丢弃文本不存在 | 通过；测试覆盖 X 拦截，实机还覆盖继续/放弃 |
| 确认框 | 移动确认点取消、另一确认框点 X，Promise 均 resolve `false`，无残留 Modal | 通过；未逐项测试所有 ConfirmModal 文案 |
| 新建/接管 | 新建“审计新建”生成索引与 4 个 Bases，随后新建第一章 order=10 并打开；接管“审计旧稿”两篇无 YAML 旧稿，按文件名排序，原文逐字不变，只新增索引且不生成 Bases | 通过；路径均为合成隔离目录 |
| 重排 | 三章预览、下移后焦点为“下移 出发”、X/放弃不写盘；确认提示“修改 2 个，1 个不变”；order 变为乙 10、出发 20、丙 30，正文与标题保留；再次保存无变化时不弹确认 | 通过；提交中失败清单由故障注入测试覆盖，未在真实文件系统制造竞争 |
| 今日字数/IME/设置 | 追加 16 个有效汉字后今日 `20→36`、stat 与 aria-valuenow 同步；搜索 composition 期间原 input 不替换，compositionend 后“重排”筛出 2 章；关系输入 isComposing Enter 不添加，随后 Enter 添加 1 项；dailyGoal=0/-5 显示行内错误且不保存，失焦恢复 1000 | DOM 合成事件通过；真实系统输入法、读屏和完整键盘 Tab 顺序未测 |
| 知识移动/撤销/防重/审计 | 新建合成素材后取消移动，原路径存在；确认移动到 `雾港/素材/审计移动回归.md`，内容/YAML 不变，review.md 记录旧 path、target、newPath；旧 SHA-256 拒移，重复移动报“文件不存在或已移动”。另一条合成素材 `revoke-mark` 后为 needs-review/mark-revoked，restore 后仍按当前素材路径为 needs-review（未被错误标回 filed），两条审计各 1 条 | 通过；未测附件移动、Sync 双端竞争和移动后审计盘满 |
| 规则预览/保存/回退 | 无 before 指针时回退明确拒绝；仅内存改 priority 预览时 rules.json 不变；保存后生成 history；回退预览/应用恢复规则行为并生成新版本，before 指针保留上一版，history 共 2 份 | 通过；未通过真人点击 RuleReplayModal 全流程，未注入真实写入磁盘故障 |
| 索引/上下文/AGENTS | rebuildIndex、AGENTS 成功；CLI 实际读取 `_moxu/AGENTS.md`、`index.md` 与当前章上下文，确认读序、分片、SHA-256、地点与正文可由外部 Agent 读取；同一快照两次生成上下文逐字一致；扫描后追加正文再生成被 SHA-256 新鲜度检查拒绝，恢复原文后成功；地点修复后上下文包含“灯塔/灯室潮湿”；另在同一章验证人物、地点、正文明确链接的规则和 actual 变化（choice=登船）同时入包，未来章正文不出现；同名短链为 `ambiguous:同名地点` 且两份错误状态均不注入，改完整路径后恢复 | 通过；同名样本由 vault API 直接构造以绕过新建防重名保护；核对页警告有自动测试，实机未保留歧义状态截图 |
| 伏笔/断链 | 新建“审计伏笔”，在重排乙登记 planted、重排丙登记 payoff，属性表单将 open 改 paid；重载后路径和中文/英文状态正确，正文未改。独立复核后实机追加不存在的正文 wikilink，`unresolvedLinks` 正确出现该名称，随后原文恢复 | 通过；未验证所有中文旧状态值的真实表单往返 |
| 主区页面/布局 | 主区大纲、变化、设定、伏笔、核对、章节六页均实际渲染，无控制台错误、无横向溢出；容器 300/700/1400 px 三档 `scrollWidth===clientWidth`，当前实例 `syncWidth()` 在 300 px 进入 compact，恢复宽度后退出 | 通过的是核心页面与容器压力检查；资料/知识按钮等未逐一点击，未测真实窗口拖拽、移动端、Minimal/Baseline/其他主题、高对比和读屏 |

**AC-9 评分：4/5（仅限已测核心作者任务与默认主题隔离库）**。理由：从新建/接管、写作与属性、排序、伏笔到知识交接的主路径可完成，关键失败有阻止、提示和恢复路径，未发现未处置的本轮高严重度实现缺陷；未给 5 分是因为仍有未逐一点击的入口、真实系统 IME/键盘/多主题/长期使用未验证，且部分验证由 API/DOM 驱动而非真人完整鼠标流程。该分数不是全环境体验评分。

调试过程中曾用脚本向 disabled 的“上移”按钮强行派发 click，产生一次预期外的 `undefined.title` 控制台错误；改用真实可点击按钮后流程正常，该错误不是正常用户路径的复现，也未据此修改产品。另曾手动移除残留 Modal 容器导致后续弹窗异常，重启隔离 Obsidian 后恢复；这是调试脚本副作用，不计为插件缺陷。

未验证：真实作者手稿与长期使用、Obsidian Sync/双端并发、移动端、Minimal/Baseline 本轮回归、其他第三方主题、系统中文 IME/读屏、附件移动、真实磁盘故障、跨文件原子回滚、500 章作品 UI 首屏/滚动。不得把上述结果扩大为这些环境已通过。

### 实际代码变更索引（第十三轮）

- 写入/扫描：`main.ts`、`src/vault/repository.ts`、`src/vault/knowledge-repository.ts`、`src/domain/frontmatter.ts`、`src/domain/types.ts`。覆盖版本与哈希、路径、链接歧义、重排、知识缓存/审计。
- 正文/顺序/变化：`src/domain/manuscript.ts`、`continuity.ts`、`changes.ts`、`planning.ts`。覆盖代码保护、伏笔状态、排序、prior 与卷边界。
- 上下文/规则：`src/knowledge/context.ts`、`rules.ts`、`types.ts`。覆盖地点、路径/prior、规则 decisions。
- 交互：`src/ui/draft-guard.ts`、`property-modal.ts`、`modals.ts`、`view.ts`、`settings.ts`、`interaction-model.ts`。覆盖 X/取消/草稿、IME、焦点、确认、错误反馈、字数与设置。
- 测试：`tests/` 下 12 个既有测试文件修改，新增 `tests/draft-guard.test.ts`，并扩展 `_obsidian-stub.ts`；未删除测试文件或弱化既有断言。完整文件级差异以 `git diff --stat` 与 `git status --short` 为准；根 `main.js` 为生产构建产物。

### 本轮修正的用户可见契约

- 正文保存不再使未打开表单的 YAML 版本失效；YAML 被外部修改仍要求刷新。
- 自动规则/关联设定只依据正文普通 wikilink；同名短链歧义不全收，YAML 属性短链歧义也停止猜测并提示完整路径。`prior` 只按已解析路径匹配；显式跨序前因会标注。
- Agent 上下文补齐作者显式登记的本章地点；不会注入全库地点。
- 中文伏笔状态参与提醒/上下文但不改原值；不完整 order 不再产生确定的倒序结论。
- 规则预览应用作者决定；知识 Markdown 缓存重新校验。
- 放弃属性修改会丢弃恢复草稿；搜索/关系输入处理 IME；键盘、确认 Promise、错误 Notice、复制反馈、非法每日目标、字数轻量刷新和若干文案已修正。


日期：2026-12-05；第二轮筹备/大纲加固、第三轮中文属性中心与第四轮人物变化闭环完成于 2026-12-06；第五轮“少命令、自动化入口”与第七轮“写作侧栏与页面优化”完成于 2026-12-07；第八轮“A+B 写作交互与草稿保护”与第九轮“桌面多尺寸适配与视觉现代化”完成于 2026-12-10；第十一轮知识库生命周期、确定性标记与 Agent 交接完成于 2026-12-10。

## 第十二轮：桌面端 Obsidian 原生融合（2026-12-11 上午）

- **范围**：只改桌面端视觉与 `moxu-view-sidebar` 容器类，不改数据契约、知识扫描、状态机、命令或写入路径。设计取舍先写入 `DESIGN.md` 第十二轮。
- **前后实测**：改造前截图 `docs/screenshots/20-ui-before-chapters.png`；改造后 `21-ui-native-chapters.png`、`22-ui-native-refined.png`、`23-ui-native-knowledge.png`（浅色）、`24-ui-native-knowledge-dark.png`（暗色）。默认主题实测页签由 **34px 高 / 8px 圆角 / 紫色底与下划线**变为 **30px / 4px / `background-modifier-hover` / 无阴影**；章节卡片由 **128px 高、12px 圆角、边框和阴影**变为 **110px 高、无外框、无阴影的分隔行**。宽屏项目头由约 83px 降到约 42px，作品、手稿、章节、今日在同一行。
- **逐页布局**：章节、大纲、变化、设定、伏笔、知识、核对、写作在 1,098px 主窗格下 `scrollWidth===clientWidth`，`dev:errors` 无错误；1,874px 宽窗格同样无横向溢出。Minimal 与 Baseline 下知识页均为 `overflow=0`、指标截断 0、页签高 30px。
- **窄窗与焦点**：CDP 模拟 1,000px 视口时主窗格被既有左右侧栏压缩到 **180px**，知识页无横向溢出；指标标签改为可换行后 `truncated=[]`。页签可通过键盘聚焦，计算 `outline-style=solid`。这是容器压力测试，不等于完整鼠标/读屏验收。
- **弹窗回归**：暗色属性弹窗初次发现底部操作条固定 `±20px` 负边距，在当前 `.modal` 16px padding 下把内容撑到 534/514px。已改为不依赖主题 padding 的普通内容宽度吸底操作条；复测 `.modal-content` **scrollWidth=clientWidth=514**、`bodyOverflow=false`，截图更新为 `25-ui-native-property-modal-dark.png`。
- **最终自动化**：`npm test -- --reporter=dot` **19 文件、240 项通过**；`npm run typecheck`、`npm run build`、`node --check main.js`、`git diff --check` 通过。最终 `main.js` **371,299 bytes**，SHA-256 `A0FC9893A05B65D3329F80310D5924E04C21C4D64ECDF817B4EF71D95CB884A7`，构建于 2026-12-11 11:20:39 +08:00。
- **未验证**：未做 NVDA/读屏完整流程、高对比模式、其他第三方主题、移动端或 Sync；Minimal/Baseline 只覆盖桌面知识页布局，不代表所有页面和所有主题状态均逐一截图。未做纯鼠标完整新建作品/规则重放流程。

## 第十一轮：知识库侧改造

### 第十五次补强：溯源、审计缺失与容器宽度（2026-12-11 凌晨）

本节是当前实现的最新证据；此前 226/227/228/230/232/233/234/235 项及 `362,857/362,955/365,568/367,379/368,810/369,140/369,052/369,137/369,291/369,635/370,121/370,200/370,256` bytes 均为过程快照，不冒充最终结果。

- **最终自动化**：`npm test -- --reporter=dot` 为 **19 个测试文件、240 项通过**；`npm run build`（含 `tsc --noEmit`）与 `node --check main.js` 通过，单独 `npm run typecheck` 也通过；`git diff --check` 通过（仅 LF→CRLF 提示）。最终生产 `main.js` **371,156 bytes（约 362.46 KB）**，SHA-256 `3280DF694801B5D6EA24A4ABBD92E34BE5D21EB3373BF2EFFD2B53716AE6A3FC`，构建于 2026-12-11 01:46:09 +08:00。新增回归：实际外部规则 provenance、作者 route/冲突/state-only 置信域、词表容器/正则非法时回退且不覆盖、省略字段继承、作者审计文件不被扫描复活、缺失 `review.md` fail-closed 与显式确认重置。
- **状态机补正**：route 只记录人工确定的归宿，不再把之后的状态永久钉为 `filed`；被活动创作产物引用后可进入 `linked/used`。归档、忽略、排除来源及 `_模板` 示例链接不再把目标误判为“已使用”；恢复来源后重新参与链接。新增“route 后被引用→used、来源归档→回到 filed”回归。2026-12-11 对 Novel 原库只读复扫仍为 26 活动、13 filed、13 linked、0 used、3 orphans、3 unresolved、0 属性/词表问题，结果在 `%TEMP%\moxu-knowledge\novel-current-r15.json`；未写原库。
- **本轮代码修正的实际影响**：高优先级规则只命中当前目录时，`ruleId/version/confidence/moveBlocked` 全部跟随真正可提供的外部目标；作者移动标为 `author:route`，不再伪装成算法规则。非法词表不再让 `Object.entries(null)` 中断整页；但非法配置仍明确警告，不会被静默当成用户自定义生效。已初始化库缺失 `review.md` 时停止扫描，避免归档/忽略决定被遗忘；移动前先确认审计可写，重命名后先写 route，普通日志失败不回滚或阻断 route。
- **独立终审与关闭证据**：另一位只读评审先报 **0 P0、2 P1**：忽略来源仍进入 active incoming；仅 `vocabulary.json` 存活时 review 缺失未阻止扫描。同时指出物理归档 restore、孤儿口径、英文章纲误报和分片缺顶层 `count` 四个 P2。均已修复并新增回归；同一评审复验确认 **2 个 P1、4 个 P2 全部 closed，未发现修复引入的可复现 P0/P1**。评审只核对定向行为，未代替全量 240 项测试和实机重建；这两项由最终命令与下述真实库冒烟补齐。
- **最终原库口径复扫**：2026-12-11 使用最新活跃入链算法只读扫描 Novel，仍为 26 活动、13 filed、13 linked、0 used、3 orphans、3 unresolved、1 ambiguous、0 缺属性、0 词表越界、5 重名、5 别名冲突；10 个可孤儿条目中的 3 个为 `_共享资料/参考文献/1980-1998英国现实年表.md`、`AI写作技能调研.md`、`小说创作01/01-大纲/第一卷-卷名.md`。结果 `%TEMP%\moxu-knowledge\novel-current-r16.json`，未写原库。
- **最终 bundle 幂等与零普通笔记改动**：2026-12-11 01:48 后在真实 Obsidian 中，example-vault 对 **10 个派生物**（index/marks/AGENTS/2 分片/3 上下文/Trae 规则等）连续两次重建 `changedFirst=[]、changedSecond=[]`；18 个非 `_moxu/.trae` Markdown 重建前后 `changedNotes=[]`。`.tmp-fresh-vault` 对 **7 个派生物**两次重建均无变化，4 个普通 Markdown 零改动；两库 `dev:errors` 均无错误，插件 main.js 副本 SHA-256 均为 `3280DF69…A3FC`。
- **分片与 marks 实机复核**：example-vault 最新 bundle 下 22 活动/2 待分流，两个项目分片声明/筛选/文件条数为 **19/19/19、3/3/3**；旧的 6 个空域分片已作为过期派生物清理。`.tmp-fresh-vault` 为 8 活动/1 待分流，作品分片 **8/8/8**。example-vault 22 条 marks 均有 `ruleId/ruleVersion/confidence/confidenceScope/generatedAt`；当前 22 条均为 `state-only`（该库现有路径没有需要外部移动的活动建议），不是漏写规则。最新 9 个派生物连续两次重建 `changedFirst=[]、changedSecond=[]`。
- **全新库删除重建与重启**：2026-12-10 23:58 至 2026-12-11 00:05，在 `.tmp-fresh-vault` 删除 `index.json`、`index.md`、`marks.json`、`AGENTS.md`、作品分片、1 个上下文包与 `.trae/rules/moxu-knowledge.md` 共 **7 个派生物**，经真实插件 API 重建并重新生成 AGENTS/context/Trae rule，**7/7 SHA-256 与删除前一致**。完整 `obsidian restart` 后 `loaded=true`、8 活动/1 待分流，7 个文件哈希不变、`dev:errors` 无错误。该验证早于最后的审计 fail-closed 改动；最后改动只影响缺失/不可读 `review.md` 的异常路径，正常库随后已重新加载并扫描成功。
- **知识库页主题与窄窗实测**：在 `%TEMP%\moxu-ux-e2e` 独立配置、Obsidian 1.15.0、Minimal 9.1.4/Baseline 4.1.2 下，22 张知识卡片：窗格 680 px 与 980 px 均无横向溢出；左右侧栏展开、主窗格 **380 px** 时初次发现 4 列导致“未解析链接/收件箱超期”标签截断。已把知识库指标从窗口 `@media` 改为 `@container moxu`（900/560 px），复测 Minimal/Baseline 在 380 px 为 2 列、`truncated=[]`，380/980 px 均无横向溢出。截图 `docs/screenshots/19-fresh-knowledge-final.png`（79,903 bytes）是此前默认主题、全新库 346 px 内容宽度，8 卡片、无横向溢出；其中指标截断发生在修复前，不能作为修复后主题证据。其他第三方主题、高对比、移动端未验证。
- **CLI 只读契约实测**：Obsidian 1.15.1 对 example-vault 实际执行 `base:query format=json`、`backlinks format=json`、`links total`、`unresolved total`、`orphans total`、`deadends total`、`properties format=json`、`property:read`、`outline format=json` 均有正常输出；`help` 也列出 `create/append/property:set/rename/move`。这些是 Obsidian CLI 能力，不是墨序自实现的命令；写入命令本轮未用于普通笔记。
- **最新性能（本轮重跑）**：2026-12-11 00:57 左右，Node v22.14.0、9 次采样、1 次预热，`tests/benchmarks/knowledge-classification.mjs`：520 文件/950,726 UTF-8 bytes，中位 **13.79 ms**（11.59–15.25）；5,020 文件/9,512,729 bytes，中位 **101.66 ms**（89.87–136.77）。只测确定性分类，不含磁盘/YAML/metadataCache/UI。此前 13.29/87.47 ms、12.10/95.48 ms、11.23/84.16 ms 均为过程采样；README 的 249 ms 是更早历史，不作为本轮结果。

### 第十二次补强：规则闭环、分片与权威字段（2026-12-10 晚）

本节保留上一轮证据；最新结论以上一节为准。

- **此前自动化（第十四次补强）**：末次 `npm test -- --reporter=dot` 为 **19 个测试文件、226 项通过**；`npm run typecheck`、`npm run build`（含 `tsc --noEmit`）与 `node --check main.js` 通过。当时生产 `main.js` **362,857 bytes**，SHA-256 `65638046C2019D77CCA9B3D41C10A3A99C9407170C2B6A87761838927122F46B`。此前 `83FE07…`、`362,629 bytes` 及 206/214/216/219/222/225 项均为过程快照；文档其他章节的旧数字只作历史。新增回归覆盖隐藏 `.trae` 目录、伪造生成头、扫描/重建失败、工具页返回、已回收/未来伏笔、开头水平线与完整 Markdown、未读/invalid 快照、EACCES、日志重建、链接缓存删除/变化、恢复清空 target、共享词表正反例、新建/别名唯一性与 marks 清空并发替换。
- **新增回归**：未知 `when` 键拒绝路由；规则预览不改盘、保存哈希防并发、重复应用幂等、回退、行为版本单调、旧候选重试不降级；`marks.json` 时间在重复重建与删除后从日志恢复；归档/恢复、知识域分片、手写分片保护；别名/文件名冲突、数字/列表/日期/author 类型诊断；5,001 文件与 20,001 文件规模阈值；author/valid_as_of 属性 schema。
- **最终性能（可复跑）**：`npm run benchmark:knowledge -- 500` 与 `-- 5000`，Node v22.14.0、9 次采样、1 次预热，脚本为 `tests/benchmarks/knowledge-classification.mjs`。500 章 + 20 人物为 **520 文件、950,726 UTF-8 bytes，中位 11.23 ms**（最小 9.63、最大 14.50）；5,000 章 + 20 人物为 **5,020 文件、9,512,729 UTF-8 bytes，中位 84.16 ms**（最小 77.97、最大 107.01）。只测确定性分类，不含读盘、YAML 解析、metadataCache、索引渲染或 UI，不是 Obsidian 全库扫描/启动承诺。此前临时脚本的 `size: raw.length` 是 UTF-16 字符串长度，旧“646,329/6,656,369 bytes”不是磁盘字节；对应 16.80/141.55 ms 仅保留为历史实现快照，不能与最终基准直接比较。
- **真实 Obsidian 1.15.1 / example-vault**：新 bundle 重载成功，10 个 `moxu-writing:knowledge-*` 命令存在，`dev:errors` 无错误。扫描为 22 个活动条目、2 个待分流、0 别名冲突、0 属性类型错误，生成 **8 个分片**（2 作品 + 6 知识域）。`零属性旧稿` 有明确 `type: project` 与 `chapterFolder`，因此项目分片不是误判。
- **真实幂等**：对 `index.json`、`index.md`、`marks.json` 与 8 个分片共 **11 个派生物**做 SHA-256 快照，连续两次重建 `changed=[]`；删除 `marks.json` 后重建，字节与删除前完全一致。
- **真实规则更新**：临时把 `reference.priority` 500→501，`previewUnchanged=true`、`plannedChanges=1`、`plannedDiff=0`（只改优先级不改变当前目标，0 差异符合定义）；保存后 version=2。重复 `applyRuleUpdate(plan)` 后文件字节不变；旧候选重新预览 `changed=0`、版本保持 3（实机还执行过一次回退，reference 版本依次到 3）。测试后已把 `rules.json` 恢复为原始文本；`rules.history/`、`rules.before.json` 与日志中的测试事件保留为审计证据，未删除。
- **同一原库只读复测**：2026-12-10 对 `C:\Users\xiewe\Documents\Obsidian\Project-X\AI_Workspace\Novel` 重新运行临时 `scan-real.mjs`，未创建 `_moxu`、未写原文件。原始文件 SHA-256 与上一轮 `novel-final.json` 比较 **123 个扫描记录的 raw/hash 变化为 0**；其中 112 个是基线脚本的 Markdown 文件，其余为附件，不能把旧比较里的“changed=123”误读成正文改写。当前活动口径：26 活动、74 归档、23 排除、覆盖率 100%、孤儿 3、未解析链接 3、歧义 1、缺必填属性 0、词表越界 0、重名 5、别名冲突 5、属性类型问题 0、YAML 错误 0、活动字节 279,619。
- **比率分母（本轮补算）**：26 个活动条目中 25 个 Markdown、1 个附件；14 条非嵌入 wikilink 中 3 条未解析，未解析率 **3/14=21.43%**。孤儿率按“非 system/project、非目录说明/台账的可孤儿知识条目”计算为 **3/10=30%**；若按全部 26 个活动条目作粗分母则为 3/26=11.54%，两个口径不得混用。属性缺失与词表越界均为 **0/26=0%**，重名涉及 **5/26=19.23%**（不是 5 组），归宿覆盖 **26/26=100%**。旧基线只记录全库 56 条链接、9 未解析、14/21 孤儿、10 组重名，没有与当前一致的“必填属性缺失分母”和活动链接集合，因此**不计算伪造的前后改善率，也不把 9→3、14→3 解释为链接修复或内容质量提升**。上一轮 `missingPropertyValues=6` 的逐条明细没有保存在 JSON 中，无法完整追溯；复查时唯一可复现的活动缺口是 `小说创作01/01-大纲/章纲/说明.md`，原文明确要求不要加属性；已把该类说明归 `system`，没有修改原笔记。不能声称其余 5 条已逐条定位或修复。`totalBytes` 旧值 462,030 误汇总非活动文件，当前活动逐项求和 279,619。
- **真实 CLI 契约**：根据本机 `obsidian help` 补齐并核对 `base:query`、`backlinks`、`links`、`unresolved`、`orphans`、`deadends`、`properties`、`property:read`、`outline` 以及 `create/append/property:set/rename/move` 参数；没有宣称这些命令由插件实现。
- **最终 bundle 实机回归**：错误对话框通过标准窗口命令关闭后 CLI 恢复；最终导航修复后已重载，`dev:errors` 无错误。22 活动、8 分片、实时 `inboxOverdue=0`、序列化 `null`，11 个派生物连续重建 `changed=[]`，每条均有 `linkedFrom`。右侧「更多 → 知识」真实渲染 22 张卡片、7 个操作按钮，443 px 内容宽度 `scrollWidth=clientWidth=443`；主区域 1,064 px 同样无横向溢出。规则草稿命令实测创建 `rules.candidate.json`，无改动时差异弹窗保存按钮禁用、规则字节不变、558 px 弹窗无横向溢出。3 个真实章节上下文包重复生成字节一致。
- **应用重启**：正常执行 `obsidian restart` 后库恢复，插件自动扫描为 22 活动 / 2 待分流、无错误；重启前后 11 个派生物磁盘 SHA-256 全部不变。这覆盖插件重载与完整应用重启，不等于 Sync 跨设备验证。
- **实机发现并修复的导航问题**：右侧 companion 的 `companionTab === "more"` 分支排在 `companionTool` 前，导致「更多 → 知识/大纲/变化」只重绘工具列表。已把页面选择抽为 `companionPage`，选中工具优先于父级 more，返回按钮清空 tool；新增导航回归。修复后实机知识页正常。
- **截图与真实导航（第十三轮）**：`obsidian dev:screenshot` 仍返回 `UnknownVizError`；改用 `dev:cdp method=Page.captureScreenshot` 成功取得真实 PNG，保存为 `docs/screenshots/18-knowledge-final.png`（112,176 bytes）。通过真实 DOM 事件验证右侧「更多 → 知识」渲染 **22 张 `.moxu-knowledge-note`**，顶部返回按钮存在；返回工具列表与再次点击「更多」均清空工具页，423 px 内容宽度 `scrollWidth=clientWidth=423`，无横向溢出。DOM 事件不是完整鼠标轨迹，未覆盖 FolderSuggest/确认框的每个点击。
- **删除全部派生物后重建**：先把 15 个生成文件备份到 `%TEMP%\moxu-knowledge\derived-backup-612a73b2e51d45c0856a935f3e8789d8`，逐一验证 JSON 顶层 `generatedBy` 或 Markdown 文件头；只删除 `index.json`、`index.md`、`marks.json`、`AGENTS.md`、8 个分片和 3 个上下文包，规则/词表/review/日志/历史不动。通过真实插件 API 重建后 **15/15 存在，SHA-256 与删除前全部一致**。此前另对 16 个生成物（含 `.trae/rules/moxu-knowledge.md`）连续重建两次，`changed=0`。
- **零普通笔记改动与重启**：对 `example-vault` 排除 `.obsidian`、`.git`、`_moxu`、`.trae` 后，操作前后 **普通笔记 changed=0**。正常 `obsidian restart` 后库恢复，插件自动扫描 22 活动 / 2 待分流，`dev:errors` 无错误；重启前后 16 个派生物 SHA-256 **changed=0**。
- **Agent 交接复测**：第一次独立 Agent 仅凭旧上下文包发现缺少本章原文、变化证据不清，结论为不能完整对稿；据此补入本章原文、证据锚点与警告。第二次发现仍需另开前一章原文，再补入排序前一章原文/哈希及“不保证故事时间线”。第三次独立 Agent 只读 `AGENTS.md`、`index.json`、`index.md` 与第 4 章包，直接引用本章两句原文，确认**无需另开第 2 章即可完成本章结构对稿与顺序连续性核对，未发现未来章节泄露或把计划/actual 当已验证事实**；结论仅覆盖结构对稿，不等于文学审校或所有闪回关系。
- **真实全新库验收已完成（2026-12-10 深夜）**：通过 Obsidian“打开本地仓库”系统对话框打开项目内 `.tmp-fresh-vault`，未改全局 vault 清单。新库首次显示插件 `enabled=true` 但未实例化，定位为 `app.plugins.isEnabled()=false`（受限模式）；执行官方 `plugins:restrict off` 后加载成功，`dev:errors` 无错误。随后真实执行：初始化创建 4 个目录与 `_moxu`；`writeProject` 创建《雾港》及标准目录；`type: character` 收件箱建议 `雾港/人物`，真实移动后正文逐字不变、状态 `filed`；再建 `type: material` 网页素材，通过真实 DOM 点击「预览并移动」→ 确认弹窗「确认移动」，文件落到 `雾港/素材/网页素材.md`，自动重建后 `filed`、待分流 0、活动 8。单条 `revoke-mark` 后为 `needs-review`、target 清空，重建后仍不复活；一键全清后 `marks.json` 为 0 条，重新扫描/重建按审计历史恢复派生标记（这是设计，不是删除作者决定）。生成 1 个真实章节上下文与 AGENTS/Trae 规则；正常重启后插件加载、活动与 filed 状态保持，无错误。全新库 10 个生成物连续两次重建 **changed=0**。
- **“≤3 步”口径**：首次设置为初始化、新建作品、放入素材；日常已有作品后，收藏落位是「预览并移动」→「确认移动」2 次作者操作（把素材放进收件箱算收集动作）。初始化/建作品的 API 调用与素材的 DOM 点击均有实测，但没有用纯鼠标从零点击完整新建作品表单；因此不把“全流程鼠标步数”宣称为已逐项验收。
- **真实 Obsidian 规模测试（2026-12-10 深夜）**：系统临时目录 `%TEMP%\moxu-scale-vault`，真实 Obsidian 1.15.1，未写作者原库。500 章时共 **501 个 Markdown、约 371 KB**，首次扫描 **61.70 ms**，随后 **26.10 / 14.50 ms**，`contextEnabled=true`。5,000 章时共 **5,001 个活动 Markdown、约 3.73 MB**（5,005 个 vault 文件，含插件配置），首次 **436.70 ms**，缓存后 **107.20 / 91.30 ms**；`files>5000` 正确使 `contextEnabled=false`、`externalSearchRecommended=false`，生成上下文在写文件前拒绝且 `contextFiles=0`，`dev:errors` 无错误。这里的耗时包含真实 `vault.cachedRead`、YAML、metadataCache 链接解析与分类，不等同启动耗时或 UI 渲染耗时；首次/缓存各只采样少量次数，不是分布基准。
- **该时点仍未完成，后续状态见第十五次补强**：Minimal/Baseline 主题与知识库窄窗已在 2026-12-11 补测；移动端、Sync 跨端冲突、跨设备同步仍未验证。原生文件重命名和外部 YAML 修改不经过墨序唯一性校验，只能由扫描报告；Sync 并发新增同名/别名也不是原子锁。
- **独立复核**：第一轮无 P0、8 个 P1；第二轮无新增 P1，既有 P1 关闭；第三轮指出 `adapter` 缺失导致测试失败、工具返回、自动重建、paid 分支等，均已补修。第四轮两个 P1（开头 `---` 剥离、未来回收伏笔泄露）与三个 P2 经独立复现确认 closed。逐条审计无 P0，指出生命周期文档/实现不一致、词表第二来源、真实新库未闭合；前两项已修并加回归，真实新库随后完成。唯一性、缓存 CAS 与文档/终审滞后项已补。终审发现 `custom-review` 可由表单保存却被 `allowedValues` 判越界；已让英文 status 统一使用 `vocabulary.states` 并加正反例，评审确认该 P1 closed，**就其已发现问题无未关闭 P0/P1**。该签字不覆盖未做的移动端、Sync、主题/窄屏与全量鼠标表单；5,000+ 真实文件已在临时库补测。

### 第十轮目标验收矩阵（2026-12-10 末次审计）

| 条款 | 结论 | 当前证据与边界 |
|---|---|---|
| 10.1 零正文改动 | **通过（限定已测范围）** | `example-vault` 排除 `.obsidian/.git/_moxu/.trae` 后普通笔记操作前后 SHA-256 `changed=0`；Novel 原库 123 条扫描记录 raw/hash 不变。未对未纳入快照的其他仓库作全量证明。 |
| 10.2 幂等重建 | **通过** | example-vault 删除 15 个生成文件后重建，15/15 哈希一致；另 16 个生成物及全新库 10 个生成物连续重建 `changed=0`。最新 bundle 下 example-vault 9 个派生物两次重建 `changed=[]`；全新库删除 7 个派生物后重建 7/7 哈希一致（详见第十五次补强）。 |
| 10.3 指标前后对比 | **通过（同字节同算法回放）** | 基线 JSON 的 112 个 Markdown SHA-256 与当前逐文件 **112/112 一致、0 缺失、0 变化**。用当前分类器回放这 112 个原始文件，与当前同子集相比 `sameMetrics=true、sameNotes=true`：活动 25、覆盖 100%、孤儿 3、未解析 3、歧义 1、缺属性 0、词表越界 0、重名 5、别名冲突 5。含附件的全当前口径为 26 活动，比率为 3/10 可孤儿条目、3/14 活动链接。原始手工基线 9/56 未解析、14/21 孤儿、10 组重名是不同算法/分母，不声称改善；回放是 2026-12-11 基于未变字节的可复现计算，不冒充改造当时曾运行同一算法。 |
| 10.4 对抗夹具 | **通过** | 19 个测试文件、240 项通过，覆盖无 YAML、非法/复杂 YAML、点号/超长键、重名、Sync 副本、断链、空正文、路径穿越、并发修改、畸形词表与审计缺失；失败均有下一步错误。 |
| 10.5 真实旧稿迁移 | **按用户新口径豁免阻塞** | 用户明确改为全新库、不考虑旧稿旧文件；保留只读兼容与 Novel 零改写复测，不声称完成真实旧稿迁移。 |
| 10.6 作者可感知 | **基本通过，全鼠标计步未完成** | 真实新库完成初始化、建作品、人物/素材落位；日常移动为预览+确认 2 步。一键清空与单条撤销实测，标记含 `ruleId@version/confidence/confidenceScope/generatedAt`；作者 route、规则命中、规则冲突和纯状态各有明确来源。完整新建作品表单未用纯鼠标逐项操作。 |
| 10.7 Agent 交接 | **通过（结构对稿范围）** | 独立 Agent 只读契约、索引与第 4 章包，引用本章和前一章原文完成顺序连续性检查；无未来泄露，未写文件。不等同文学审校、全部闪回关系或任意任务。 |
| 10.8 测试/类型/构建 | **通过** | 240 项测试、`tsc --noEmit`、生产构建、`node --check` 全过；未放宽测试阈值。 |

**总判定**：10.1–10.8 按各自限定口径均有通过证据；10.5 按用户“全新库、不考虑旧稿”的明确调整豁免真实旧稿迁移，10.3 用 112/112 未变字节完成同算法前后回放。不能据此声称链接/属性/重名质量因插件而提升：同算法结果本来就没有变化。未做的移动端、Sync 跨端冲突/跨设备同步、其他主题/高对比和完整纯鼠标新建作品表单属于**环境/交互覆盖限制**，不能写成已验证，也不被桌面 API/DOM 证据替代。

### 自动化与性能（上一轮基线）

- 最终全量：**19 个测试文件、183 项通过**；`npm run build`（含 `tsc --noEmit`）、`npm run typecheck`、`node --check main.js` 均通过，生产 `main.js` 约 316.7 KB。
- 新增 `knowledge.test.ts`（14 项）、`knowledge-repository.test.ts`（11 项，含路径穿越、二进制附件、非法规则与未知索引版本）、`knowledge-adversarial.test.ts`（4 项）、`sha256.test.ts`（5 项），并更新导航测试。
- SHA-256 为无依赖实现；与 Node `crypto` 在空串、中文、1000 字符与 65536 字节输入上一致，避免 Obsidian 浏览器/移动端依赖。
- 500 章 + 20 人物、520 文件、341,486 字节的纯分类基准，7 次采样中位 **11.98 ms**、最大 **14.57 ms**（Node 22.14，不含读盘、YAML 解析、metadataCache 链接解析与 UI）。真实 `Novel` 112 个 Markdown + 附件的端到端模拟扫描约 **23.37 ms**（含 Node 读文件/YAML 解析/链接模拟，不含 Obsidian metadataCache）。5,000 章 + 20 人物、5,020 文件、3,422,489 字节的同口径基准中位 **68.16 ms**、最大 **90.79 ms**。以上不是全 vault 启动性能承诺；5,000 文件阈值仍需真实 Obsidian 全量读取验证。

### 真实 Obsidian 1.15.1（example-vault）

本机 Obsidian 为 1.15.1 / installer 1.15.0；官方新 CLI 的 `files` 不存在，但 `eval`、`plugin:reload`、`dev:errors`、`dev:screenshot` 可用。`plugin:reload` 曾出现返回成功但旧 bundle 未更新的情况，最终通过构建哈希、行为断言与完整重启排查；后续应以行为与文件哈希为准。

| 项目 | 实测结果 |
|---|---|
| 插件加载 | 新 `main.js` 复制到 `example-vault/.obsidian/plugins/moxu-writing/`；`knowledge` 模块存在；`dev:errors` 无本轮异常 |
| 扫描 | 22 个原始活动条目，2 个无 YAML 旧稿 `needs-review`；0 YAML/读取错误、0 重名、2 个未解析链接 |
| 索引 | `_moxu/index.json`、`index.md`、`marks.json` 生成；包含 `moxu-generated` 标记；连续两次重建字节一致（`sameTwice=true`） |
| 上下文 | 为当前《雾港》生成 3 个章节包；只含上一章 summary，不含未来章节；单元测试验证未来内容与上一章 outline/hook 不进入事实区 |
| Agent 契约 | `_moxu/AGENTS.md` 生成，根 `AGENTS.md` 未修改 |
| 忽略/恢复 | `dismiss` 后 `ignored`，`restore` 后 `needs-review`，历史行保留 |
| 多作品收件箱 | 两个作品时不猜唯一目标，返回 `target=null`，要求手动选目录；单作品作用域由测试覆盖 |
| 移动 | 临时 E2E 人物经 SHA-256 校验与 `fileManager.renameFile` 成功移动，正文/YAML 原样；测试文件已删除。期间暴露的“多作品误回退到根目录”已修复并新增行为验证 |
| UI | 主区域「知识」页显示指标、操作与分流卡片；23 张临时卡片时 `.moxu-main` 无横向溢出；截图 `%TEMP%\moxu-knowledge\knowledge-page.png` |
| 零正文改动 | 对 23 个既有非 `_moxu` 文件做 SHA-256 快照，扫描/重建/契约/上下文/清空标记后：`changed=[] removed=[] added=[]` |
| 清空标记 | `marks.json` 可清空；规则、词表、review、日志与索引不被删除 |

**未完成或不能声称已验证：**

- 没有在真实 `Novel` 原库写入；只做只读扫描。真实旧稿的移动、规则重放与长期使用尚未在原库验收。
- 隔离 `%TEMP%\moxu-e2e` 的独立 Obsidian profile 两次启动后退出，未完成独立窗口中的单作品 UI 点击；移动通过真实插件 API 执行，确认弹窗与 FolderSuggest 的完整鼠标点击未逐项验收。
- 未做 Minimal/Baseline 主题、窄屏、移动端、Obsidian Sync 冲突与 5,000+ 文件实测。
- 规则重放、手动选目录、规则编辑 UI 只完成代码路径/单元测试或命令入口，未做完整 UI 点击。
- `example-vault` 原本已有未提交修改；本轮只更新插件目录构建产物、新增/删除临时 E2E 笔记与 `_moxu` 派生物，未回滚作者原有改动。

### 独立复核与返工

独立评审首轮结论为「需修复后交付，无 P0、8 个 P1」。已逐项修复并新增回归：

1. 二进制附件改用 `readBinary` 哈希，移动时同样按二进制校验；
2. 规则冲突时清空最高优先级 target，UI 不显示直接移动，只允许手动选目录；
3. `restore` 对 ignored/filed/archived 均回到当前路径待分流；
4. route 审计同时保存旧 `path` 与移动后 `newPath`，新路径优先匹配；
5. 缓存复用文本时每轮重新解析链接，新建/删除目标不再让 unresolved 长期陈旧；
6. 未解析、歧义、缺属性、词表、重名、YAML 错误与字节指标只统计活动文件；
7. `rules.json` 无效时停止归宿建议，但保留只读扫描；
8. 带生成标记的未知 `index.json` 主版本拒绝覆盖。

另修复：上下文文件名加入路径哈希避免覆盖；重建时只删除带生成标记的陈旧上下文包；生成文件校验改为文件头/JSON 顶层标记；`inboxAgeDays` 不进入确定性 JSON。返工后测试与真实 Obsidian 快速回归无错误；第二轮独立复核结果见下节。

### 全新库验收口径（2026-12-10 用户明确调整）

目标改为**全新库从零使用，不考虑旧稿旧文件**。因此“真实旧稿迁移零丢失/零改写”不再是阻塞验收；已有旧稿只读兼容代码保留，但不继续扩大范围。

- 新增「初始化知识库目录」命令与空库欢迎页入口：创建 `00-收件箱/`、`素材/`、`参考文献/`、`附件/`、`_moxu/`，不创建示例笔记。
- 新建作品标准目录增加 `附件/`；无作品时素材、参考、附件使用 vault 根目录，有作品时使用作品 `附件/`。
- `tests/fresh-vault.test.ts` 现有 9 项通过：空库初始化 → 收件箱人物建议 → 确认移动 → 新路径 filed 且正文不变；归档/恢复与域分片；手写分片保护；隐藏 Trae 目录与手写规则保护；未读/invalid 上下文拒绝；EACCES；日志重建；二进制附件移动与索引幂等。
- Agent 交接实测：早期版本仅能区分计划/摘要/人物状态，但不足以独立对稿；第十三轮补齐本章与前一章原文、变化证据后，第三次复测通过。以第 25 行的最终记录为准，不把早期结论当作最终验收。
- 因系统配置安全策略阻止修改 AppData 的 Obsidian vault 清单，未在第二个真实 Obsidian 窗口完成全新库点击；上述从零流程为内存 Vault 集成测试 + 真实 Obsidian 既有库 API/UI 验证，不声称已完成全新库鼠标点击验收。
- 第二轮复核发现的移动后恢复、语义非法规则、归档重名统计与 AGENTS 二次生成问题均已修复；对应回归包含移动后 restore/dismiss、`properties:null` + `pathIncludes` 非数组、作者归档重名、AGENTS 连续生成。最终 183 项通过。指定四项复核中前三项已由评审确认关闭，最后一项重名统计在评审后修复，**尚未取得最终复核签字**。
- 全新库真实手动验收最短路径：打开空 vault → 启用墨序 → 欢迎页「初始化知识库」→ 新建作品 → 往 `00-收件箱` 放一条 `type: character` 笔记 → 知识页「预览并移动」→ 重建索引 → 生成章节上下文与 Trae 规则。

### 真实 Novel 基线（只读，仅作历史参考）

见 `RESEARCH.md` 第十一轮。最终分类器：26 活动、74 归档、23 排除、0 待分流、13 filed/13 linked、3 孤儿、9 未解析链接、3 歧义链接、6 中文必填属性缺口、0 词表越界。覆盖率不等同于使用率。

## 自动化

- 第五轮最终：`npm test` 为 13 个测试文件、111 项通过；`npm run typecheck`、`npm run build`、`node --check main.js` 通过，压缩 `main.js` 约 230 KB。
- 第四轮最终：`npm test` 为 12 个测试文件、102 项通过；`npm run typecheck`、`npm run build`、`node --check main.js` 通过，压缩 `main.js` 约 223 KB。
- 第三轮时为 11 个测试文件、79 项通过；第二轮及以前的历史结果保留如下。
- `node --check main.js`：通过。
- 覆盖：YAML 新增/替换/清空、多行列表、块标量、行内与独立注释、缩进键、BOM/CRLF、非法 YAML、复杂键、flow map、锚点/别名拒绝、正文保持、中英文计数、链接别名、自然排序、缺失/重复 order、重排完整性、伏笔阈值与倒序、断链、字数增量、卷分组、最小上下文、前提项目切换、非法文本字段保护、mtime 过期、读取期间修改、旧 metadata cache 回混、章节目录候选排序、下一章 order、行内章纲差异写入、目录 Markdown 计数。

## 第五轮：少命令与自动化入口

新增 `tests/automation.test.ts`（9 项）：章节目录候选排序（直接子目录优先、排除空目录）、`nextChapterOrder`、行内章纲写入（未改动不写、空章首纲标 `outlined`、已有状态/正文不覆盖、清空写 `null`）、标准目录清单、`folderCandidates` 直接子目录计数。

本轮删除不可达代码：`src/ui/planning-modals.ts`（`ChapterOutlineModal`/`EntityEditorModal`/`ArcEditorModal`）、`ChapterEditorModal`、`waitForMetadata`、`NovelRepository.leafPath`；`grep` 确认无残留引用。

**本轮未做真实 Obsidian 点击验收**：文件树右键菜单、写作台右上角菜单、行内章纲编辑、卷内新建章节、跟随当前笔记、目录选择器与候选按钮仅通过类型检查、构建和纯函数测试验证，尚未在 Obsidian 1.15.1 桌面端实际点击；移动端同样未验证。

## 独立代码审查与加固

进行了多轮只读独立审查。第一轮修复：多行 YAML 块残留、非标量/多行 order、复杂键和 flow map、顶层 null、未闭合或歧义 `---` 的正文保真、读取失败章节的空正文处理、快速切换作品的快照竞争、作者 callout 边界。

第二轮修复：前提缓存与慢保存、人物/卷弧 mtime、数组/对象文本保护、YAML 相邻/尾部/行内注释保留、`updateOrder` 二次版本检查与重排局部版本快照、外部章节目录监听、项目索引配置刷新、上一章计划 hook 不再冒充事实、空 YAML 与水平线容错、读取期间版本不一致、成功 raw 读取后旧 metadata cache 回混、项目索引无 YAML 时缓存回退。

最终复核确认：章节/实体的读取竞态与旧 cache 回混两条高危链路已闭环；重排使用本次确认时的独立 mtime 映射；前提保存使用打开弹窗时的项目版本。复杂或无法安全局部改写的 YAML 会拒绝写入，而不是猜测。

第三轮新增：中文 schema 覆盖全部已知字段、固定枚举中文标签与旧值保留、真实文件名链接、单/多选规范化、数字与文件夹校验、未知键和复杂结构只读、差异保存、虚拟字段、无类型笔记选择类型、不安全关系列表保护。

## 第三轮独立审查与修复

独立审查发现并已修复：候选值误用显示标题导致失效链接；对象/数字列表被规范化丢弃；中文或非法 YAML 键可编辑却无法写入；空稿写纲可能覆盖已有状态；无 `type` 旧稿不能选择类型；项目索引移除类型后旧缓存继续使用；活动笔记读取期间 mtime 错位。最终又将人物关系列表限定为纯字符串数组，对象、数字和布尔列表只读，并增加 `isSafePropertyValue` 回归。

## 第四轮：人物变化闭环

新增 `tests/changes.test.ts`，覆盖同章多条、多人筛选、未解析人物、同名完整路径、计划/事实/未分类、显式前因、非时间顺序、未来隔离、缺来源、断链、自环/多节点循环、复杂 `chapter` 和可解析新建模板。`property-schema` 覆盖变化字段、完整路径、同名候选选择/删除；仓库扫描覆盖关系解析、`formValues` 与原始 YAML 分离；写入安全覆盖只改确认字段、保留 `prior/characters/reviewer` 和正文、拒绝数组 `chapter`。

独立只读审查先后发现：同名笔记的关系身份、未知状态在 UI 被当成计划；复杂列表经规范化后可能失去只读保护并删除数字/对象项；同一 dirty 列表中的旧链接别名/锚点可能被规范化；同名输入按 basename 去重；同一目标的多个锚点缺少项身份；候选 checkbox 往返和单值锚点替换可能恢复旧 raw。上述问题均已修复并增加回归。最终方案以**原始 frontmatter 判断复杂结构**，以 `relationOrigins` 保存每项 raw/resolved，以 `originIndex` 区分列表中的不同链接；只有实际增删的项被重建，未改项保留原 wiki 文本。候选勾选按目标整项选用/移除并可恢复本次移除的原项，手动输入不同锚点/别名视为新链接。另修复核对问题重复、人物卡预填、新建焦点、复杂 `chapter` 描述和空状态标签。

### 真实 Obsidian 1.15.1 桌面验收（隔离副本）

使用 `/tmp/moxu-e2e-vault`（示例库副本）和独立用户配置；另建同名人物与旧前因夹具。**交付示例库没有 E2E 记录或测试人物。**

| 流程 | 结果 |
|---|---|
| 插件加载 | 信任测试 vault 后正常加载，18 个命令注册；扫描 3 章、4 条变化（含临时旧前因）、6 个设定 |
| 中文变化表单 | 显示性质、来源章节、正文定位、相关人物、压力、可选做法、计划、实际选择、不行动、行动、后果、代价、之后、显式前因；高级旧字段保留 |
| 同名关系 | 两个同名“林澈”候选可区分；旧短链经 Obsidian 解析后只勾选真实人物，另一个同名人物不选；完整路径保存 |
| 差异保存 | 只修改 evidence 时按钮显示 1 项 dirty；YAML 写入新定位，人物、前因和正文保持 |
| 新建与预填 | 人物卡可直接新建并预填该人物；默认 planned，焦点落在“计划中的选择”；来源可随后选择 |
| 持久化 | 计划保存后禁用/启用插件并重载，plan 仍在，正文说明保持 |
| 改为事实 | 状态改 actual，来源选第1章，前因勾选“林澈决定查阅旧册”；写入完整 vault 相对路径，扫描得到真实章节/前因路径 |
| 上下文 | 第1章显示本章事实、相关人物变化和显式前因；第10章计划未出现；不按上一章自动增加前因 |
| 人物筛选 | 林澈筛出其相关的 3 条记录，包含同章多人的“阿照交出值守记录”；无错误丢失 |
| 未知状态 | `legacy-maybe` 显示“旧状态：legacy-maybe”，并列计划与实际字段，不显示成“计划” |
| 核对 | 变化缺来源等问题只出现一次；无重复诊断 |
| 窄栏 | 280 px 工作台外层、约 244 px 内容宽度下，变化列表无横向溢出 |
| Bases | 真实打开 `changes.base`，显示来源章节、相关人物、实际选择、直接后果等列，无查询错误 |
| 复杂列表实机 | 数字与对象混合的 `characters` 列表显示只读，原始三项未被过滤或删除 |
| 别名/锚点实机 | 编辑 `prior` 并新增一项时，`[[E2E 别名前因#原因|旧称]]` 原样保留；两个同名人物可分别保存完整路径 |
| 多锚点实机 | 同目标 `#原因` 与 `#后果` 两个 chip 独立显示；删除第一个只保留第二个；checkbox 取消再勾选可完整恢复两个原链接；手动添加 `#第三段|新称` 成功 |
| 单值锚点实机 | 在“来源章节”输入完整路径加 `#码头` 并回车，YAML 保存新锚点，未被旧 raw 覆盖 |
| 隐私 | 本轮未新增网络请求、AI 或遥测；变化正文不进入章节字数与上下文 |

## 真实 Obsidian 1.15.1（Linux 桌面 / Xvfb）

使用独立测试 vault，未接触用户真实笔记。下表“本轮”指筹备/大纲第二轮实际点击或直接调用已加载插件命令。

| 流程 | 结果 |
|---|---|
| 插件加载 | 16 个命令注册，无运行时未捕获错误；源码无网络请求 |
| 中文字段 | 章节显示 17 个已知控件，含状态、视角、人物、地点、卷、顺序、计划字数、别名、计划与实际摘要；人物/伏笔/作品表单各自显示对应中文字段 |
| 多选与新值 | 在场人物可筛选、勾选/取消、输入“新角色”；保存为字符串 wikilink 列表；地点和卷可从现有候选添加 |
| 差异保存 | 一次仅修改状态、地点、计划字数和新人物时，保存计数为 4；YAML 只出现这些变化，正文与其他字段保留 |
| 数字校验 | “章节顺序”输入“十二”时显示中文错误且不关闭表单、不写文件 |
| 旧字段 | `reviewer` 显示为可编辑旧字段，`nested` 显示只读；展开高级区不丢失其他草稿 |
| 文件名链接 | 伏笔“埋设章节”选择显示标题“雨夜归港”的章节后，写入 `[[第2章 空白的一页]]` 等真实文件名，而非仅写显示标题 |
| 旧稿类型 | 零 YAML 旧稿可在基本信息中把“笔记类型”选择为章节/人物/规则等 |
| 项目扫描 | 《雾港》识别 4 个测试章节、1 个卷弧、人物/地点/规则；干净示例为 3 章、1 卷、5 个设定（2 人物、背景、地点、规则） |
| 大纲页 | 显示前提、卷组与章纲行；无未分卷章节丢失；300 px 右侧栏无横向溢出 |
| 章纲保存 | outline/goal/information/arc/status 写入；实际摘要与正文尾部保持；“保存并开始写作”打开原章节 |
| 人物保存 | desire/fear/flaw/boundary/voice/state 按人物字段写入，不写入 rule/cost；笔记正文保留 |
| 背景保存 | `type: background` 只显示 summary/state，不写规则字段，正文保留 |
| 卷弧保存 | goal/conflict/outcome 更新，原有正文标题与段落保留 |
| 前提保存 | 项目缓存同步；A→B→A 后仍显示新前提；慢保存逻辑有纯函数竞态回归 |
| 非标量保护 | 数组 goal 在表单显示警告并禁用保存，原数组保持；合法 `characters` 数组更新不误伤 |
| 项目索引热读取 | 外部把 dailyGoal 500→777→500，刷新后立即读到 777，再次刷新恢复 500 |
| 上下文 | 显示视角/在场人物/地点、上一章实际摘要、本章计划与明确链接规则；不显示未来章节 |
| 章节快捷入口 | 每张卡有“章纲”按钮，点击打开对应章纲，不触发正文卡片点击 |
| 窄栏 | 前提、人物状态、章纲标题可换行；大纲与上下文在 264 px 内容宽度下无横向溢出 |
| 旧稿与重排 | 零 YAML 旧稿识别与接管字节一致；mtime 过期拒写；排序只改 order；重命名由 Obsidian 确认 |
| Bases | `chapters.base`、`outline.base`、`threads.base` 可查询；outline 含 arc/outline/summary/information |
| 干净示例首次启动 | 首次显示 Obsidian 信任确认；点击“信任作者并启用插件”后自动加载，3 章、1 卷、5 设定、3 章纲、14 命令正常 |
| 隐私 | 无 `requestUrl/fetch/XMLHttpRequest`；运行时未记录 HTTP 资源请求 |

## 第七轮：写作侧栏与页面优化（真实 Obsidian 1.15.1）

本轮目标：把“规划工作台”和“写正文时的侧栏伴侣”分开设计，而不是把同一套宽屏页面压进 250–300 px 的右侧栏。

### 自动化

- `npm test`：13 个测试文件、111 项通过。
- `npm run typecheck`、`npm run build`、`node --check main.js` 通过。
- 本轮未新增单元测试：改动集中在 Obsidian ItemView、CSS 响应式布局和命令/布局编排；纯函数与数据层未改变。

### 实际环境

- Obsidian 1.15.1 桌面 Linux，Xvfb/Xvnc 虚拟屏幕，示例库 `example-vault`。
- 通过真实应用启动与点击（xdotool），并通过 Electron 远程调试端口读取 DOM/计算样式；截图来自实际渲染，不是 HTML 预览或设计稿。
- 构建产物复制到 `example-vault/.obsidian/plugins/moxu-writing/` 后重启 Obsidian。

### 验收表

| 流程 | 结果 |
|---|---|
| 干净启动 | 删除 `workspace.json` 后启动，插件在右侧边栏自动打开“写作”页；主区域保持空白/编辑器焦点，不抢占写作 |
| 打开正文 | 侧栏点“打开正文”，章节在主区域新标签打开；侧栏保留，不会被当前叶子替换 |
| 窄侧栏 | 约 276 px 内容宽度：4×2 图标+文字标签、章节切换、主操作按钮、章纲/人物/地点/规则/伏笔/变化均无横向溢出 |
| 宽工作台 | 折叠右栏后约 644 px 内容宽度：7 个标签、统计、章节卡、状态菜单正常；主区域只有约 383 px 时仍显示“章节”，不会被自动切成“写作” |
| 宽屏写作页 | 644 px 下“写作”页为左纲要/右设定双栏；窄侧栏下自动单栏堆叠 |
| 资料速查 | 输入“林澈”返回 3 个人物/设定与 3 个章节；分组、摘要、打开正文/改章纲按钮可用；修复按钮默认高度后卡片不再重叠 |
| 原地查看设定 | 点人物卡展开欲望/恐惧/误判/边界/语言/状态与笔记正文摘录；点“打开笔记”在主区域新标签打开，不离开当前章节 |
| 章节跟随 | 从第 1 章切到第 2 章，侧栏标题、章纲、上一章摘要、人物、伏笔与变化同步更新 |
| 输入时不重建 | 正在编辑的章节触发 `modify` 时，侧栏不因每次自动保存整页重绘；滚动位置与展开状态不被清空 |
| 重载恢复 | 带写作伴侣/工作台标签重启，项目初始化完成后恢复真实内容，不再停留在“接管现有作品”欢迎页 |
| 浅色主题 | `moonstone` 下文字、状态、角色标签、进度条与卡片对比正常 |
| 命令 | 新增“打开写作伴侣（右侧边栏）”“进入写作模式（正文 + 写作伴侣）”；“打开墨序写作台”改为主区域；启动自动打开侧栏可在设置关闭 |

### 本轮修复的产品问题

- 宽屏工作台被强制放进右侧栏，7 个标签横向截断；现在按视图宽度切换紧凑/宽屏布局。
- 侧栏与工作台共用“上下文”页，缺少“本章纲要/上一章/人物/地点/规则/伏笔/变化”的取舍；现在拆出“写作”页与资料速查。
- 从侧栏打开章节可能替换侧栏自身；现在明确在主区域新标签打开。
- 恢复布局时视图早于插件初始化，显示欢迎页；现在 render 以插件当前项目为准。
- 每个 `modify` 事件整页重绘，写作时滚动/展开状态丢失；现在跳过当前编辑文件的整页刷新。
- 人物卡按钮被 Obsidian 默认 `height` 压成 30 px 导致文字重叠；现在 `height:auto`。

### 截图

- `docs/screenshots/07-writing-sidebar.png`
- `docs/screenshots/08-writing-lookup.png`
- `docs/screenshots/09-workbench-wide.png`
- `docs/screenshots/10-writing-wide.png`
- `docs/screenshots/11-writing-light.png`

### 未验证

- 未做真实作家长期试用；不能据此宣称提高写作效率或文学质量。
- 未在 iOS/Android、真实桌面窗口管理器、Obsidian Sync/多端并发、超大 vault 下验证。
- 未做自动截图 diff；本轮截图是人工核对的关键状态。

## 第八轮：A+B 写作交互与草稿保护（2026-12-10）

### 自动化与构建

- `npm test`：14 个测试文件、147 项通过；其中新增 `tests/interaction-model.test.ts` 36 项。
- `npm run typecheck`、`npm run build`、`node --check main.js` 通过；生产 `main.js` 约 265 KB。
- 新增覆盖：主区/侧栏导航、大纲路径回退、搜索与卷筛选、关闭决策、IME 判定、选区原文/名称、并发修改消息。

### 真实 Obsidian 1.15.0 桌面验收（隔离 vault 与独立配置）

使用系统临时目录中的 `moxu-ux-e2e/vault`，未修改用户真实 vault。测试插件由本轮 `main.js`、`styles.css`、`manifest.json` 部署。

| 流程 | 结果 |
|---|---|
| 首次信任并加载 | 插件正常加载；右侧写作伴侣显示“本章 / 资料 / 更多”，无启动异常 |
| 窗格归属 | 修正为按 `leaf.getRoot() === workspace.rootSplit` 区分主区与侧栏；窄主区不再被误判为侧栏 |
| 主区大纲 | 显示卷/章节列表与当前章详情；章节选择、状态、卷归属、打开正文、全部属性入口存在 |
| 窄栏布局 | 约 380 px 主区与 300 px 侧栏下无页面级横向溢出；大纲单栏，列表限高，详情在下 |
| 章纲保存 | 行内改为显式保存；实测写入测试文本、编辑器退出；随后恢复原 outline |
| 取消确认 | 有 dirty 的标题表单点击取消会显示内联“继续编辑 / 放弃修改并关闭”；继续编辑保留输入，放弃关闭且文件不变 |
| 版本冲突 | 外部更新临时人物后保存，显示冲突面板且保留表单草稿，未覆盖外部更新；“载入最新内容”成功刷新 |
| 选区建变化 | 真实编辑器选区通过命令创建记录，`evidence` 为原文、来源章正确、状态 planned；正文逐字保持，临时记录已删除 |
| 窗格复用 | 连续打开同一人物只保留一个 Markdown 标签；资料不会重复开标签 |
| Esc 后恢复 | 实测 Obsidian 的 Esc/历史返回可直接关闭表单；重新打开同一笔记显示“已恢复上次未保存的输入”，值和 dirty 计数保留；清除后恢复磁盘值 |
| 运行时 | 测试结束时无未捕获异常；测试产生的临时人物与变化记录均在临时 vault 中删除/清理 |

### 本轮修正的实现问题

- 不再用祖先 `rightSplit/leftSplit` 判断侧栏，避免窄主区和恢复布局误判。
- 不替换 `Modal.close()`：该做法会干扰 Obsidian 自身的 `open()` 清理，曾导致弹窗打开即关闭。
- 不再声称能拦截所有 Esc/历史返回。属性中心在 `onClose` 保存 dirty 草稿到**当前插件进程内存**，重开同一笔记可恢复；保存成功、主动清除或载入最新后移除。它不持久化到 vault，不跨重启/设备，也不是第二份剧情数据库。
- 名称弹窗在取消时明确提示“名称没有保存”，不提供跨重开恢复。
- 行内章纲取消“失焦自动保存”，避免点击复制或切换窗口时意外写入；保存失败保留 textarea，支持重试与复制。

### 未验证 / 限制

- 未做真实中文 IME 组词的物理按键全流程；仅有 `isComposing` 纯函数与合成事件检查。Obsidian 不同平台的 Esc/历史返回行为可能不同，因此以草稿恢复兜底。
- 未做手机专项；本轮明确不考虑手机版，未验证 iOS/Android。
- 未做真实作家长期试用、Obsidian Sync 冲突、500 章以上新大纲性能基准。
- 未验证所有第三方主题与高对比模式；颜色继续使用 Obsidian CSS 变量。
- 会话内草稿恢复在插件禁用、Obsidian 退出或窗口崩溃后丢失；重要长文本仍应先保存。
- 验收后补充了“恢复草稿仅应用到当前已知字段”“紧凑章节卡细节展开”“侧栏查看全部变化进入变化工具页”三处小修正；最终 147 项测试、类型检查与构建通过，这三处未单独再做真实 Obsidian 点击验收。

## 第九轮：桌面多尺寸适配与视觉现代化（2026-12-10）

### 自动化与构建

- `npm test`：14 个测试文件、147 项通过。
- `npm run typecheck`、`npm run build`、`node --check main.js` 通过；生产 `main.js` 约 266 KB。
- `styles.css` 中已无 `is-compact`；布局档位全部由 `@container moxu` 决定。

### 实际环境

- Obsidian 1.15.0 桌面（Windows），隔离 vault `%TEMP%\moxu-ux-e2e\vault` 与独立配置，未接触用户真实笔记。
- 窗口最大化后 `innerWidth 1920 / innerHeight 1152`；通过 CDP 读取真实 DOM 与计算样式，截图来自实际渲染。
- 布局以视图自身宽度为唯一依据。Obsidian 的 Electron 不暴露 Browser domain，无法经 CDP 驱动窗口尺寸，因此档位通过固定 `.moxu-view` 宽度验证。

### 容器查询

| 项 | 结果 |
|---|---|
| `CSS.supports('container-type: inline-size')` | `true` |
| `.moxu-view` 计算样式 | `container-type: inline-size`、`container-name: moxu` |

### 档位矩阵

固定视图宽度后测量；括号内为实际 `clientWidth`（窄宽度下父窗格会再收窄几像素）。

| 宽度 | 档位 | 横向溢出 | 页签裁剪 | 关键列宽 | 页面最大宽度 |
|---|---|---|---|---|---|
| 178 (166) | narrow | 0 | 0 | 单列 | none |
| 220 (208) | narrow | 0 | 0 | 单列 | none |
| 300 | narrow | 0 | 0 | 单列 | none |
| 425 | compact | 0 | 0 | 单列 | none |
| 480 | compact | 0 | 0 | 单列 | none |
| 560 | compact | 0 | 0 | 单列 | none |
| 640 | regular | 0 | 0 | 大纲 220+340、详情 2 列、写作单列 574 | 980 |
| 760 | regular | 0 | 0 | 大纲 280+400、详情 2 列、写作 366+316 | 900 |
| 900 | regular | 0 | 0 | 大纲 280+540、详情 2 列、写作 506+316 | 900 |
| 1100 | wide | 0 | 0 | 章节 518×2、大纲 300+728、详情 2 列、写作 658+360 | 1180 |
| 1400 | wide | 0 | 0 | 章节 660×2、大纲 320+992、详情 3 列、写作 912+400 | 1440 |
| 1876 | ultra | 0 | 0 | 章节 716×2、大纲 320+1104、详情 362×3、写作 1024+400 | 1440 |

全部宽度下均无未捕获异常（`exceptions: []`）；头部控件按档位切换（≤560 显示紧凑统计与“打开主区”，≥561 显示完整统计与写作模式）。

### 全页签覆盖

固定视图宽度后逐个切换七个工具页签与三个伴侣页签，确认每个页面在每档都有可用布局。

| 视图 | 宽度 | 页签数 | 裁剪页签 | 横向溢出 |
|---|---|---|---|---|
| 主区工具页签（写作/章节/大纲/变化/设定/伏笔/核对） | 300 / 480 / 700 / 1000 / 1400 / 1876 | 7 | 0 | 0 |
| 侧栏伴侣页签（本章/资料/更多） | 自然宽度 300 与固定 300 | 3 | 0 | 0 |

全部组合无未捕获异常。

### 拖动窗口不重建 DOM

固定 1400 → 700 后：章节卡节点与 `.moxu-main` 滚动容器均为同一节点（`sameChapterNode: true`、`sameScroller: true`）。滚动位置未能演示：测试库内容高度不足（`scrollable: 0`）。

### 截图

- `docs/screenshots/12-narrow-300-chapters.png`
- `docs/screenshots/13-narrow-300-outline.png`
- `docs/screenshots/14-regular-700-write.png`
- `docs/screenshots/15-ultra-1876-chapters.png`
- `docs/screenshots/16-ultra-1876-outline.png`
- `docs/screenshots/17-ultra-1876-write.png`

### 本轮修正

- 此前在 178 px 测到的横向溢出来自**过期 CSS**：隔离实例启动早于窄档防御规则写入。重启实例并重载插件后，166 px 内容宽度下章节/大纲/写作均为 0。
- 补齐窄档防御规则：`.moxu-outline-arc-row` 允许换行且其 `select` 可收缩、`.moxu-panel-head` 允许换行，消除大纲页在 ≤166 px 时最后的 23 px 溢出。
- 固定宽度时若同时设置 `flex: 0 0 <宽度>`，会连同视图**高度**一起固定（叶子列的主轴是高度），导致早期截图不具代表性；最终截图只固定宽度，高度保持 1073。

### 未验证 / 限制

- 未做真实中文 IME 物理按键、第三方主题与高对比模式验证。
- 未做 500 章以上新布局性能基准、Obsidian Sync、手机端验证。
- 尺寸变化时“滚动位置、展开的人物卡、行内章纲编辑保持”未实测；本轮只验证了节点未重建（同一章节卡与同一滚动容器）。
- 写作页双栏从 701 px 起，≤700 px 为单栏（设计如此，非缺陷）。
- 档位通过固定视图宽度验证，而不是真实拖动窗口；真实尺寸变化时 `syncWidth()` 只更新紧凑状态与未触碰的默认页签，不重建 DOM。
- 视图宽度低于约 180 px 未验证；Obsidian 侧栏与窗格的可达最小宽度未逐一确认。

## 第十轮：主题适配（2026-12-10）

### 实际环境

- Obsidian 1.15.0 桌面（Windows），隔离 vault `%TEMP%\moxu-ux-e2e\vault` 与独立配置，CDP 端口 9444；未接触用户真实笔记。
- 主题装入隔离 vault：Minimal 9.1.4（`theme.css` 266,817 字节）、Baseline 4.1.2（`theme.css` 530,986 字节）。切换方式：`app.customCss.setTheme(name)` + `app.vault.setConfig('theme', 'obsidian' | 'moonstone')` + `app.workspace.trigger('css-change')`。
- 三种主题的实测变量：默认与 Minimal 的 `--radius-s/m/l` 为 4/8/12px，Baseline 为 8/16/24px（写成 `calc(8px * 1)`）；`--font-ui-small` 三者都是 13px（Baseline 为 `calc(13px + 0px)`）。

### 改前实测的问题

| 问题 | 证据 |
|---|---|
| `--border-color` 在三种主题下都未定义 | 按钮、搜索框、状态胶囊、页脚边框的计算值退化为 `currentColor`；变量审计把它列为「三种主题都未定义」 |
| `--font-serif` 在三种主题下都未定义 | 欢迎页标记字体回退为继承值 |
| app.css `input[type="text"] …`（0,1,1）压过 `.moxu-search`（0,1,0） | 默认主题下搜索框高 30px（应为 32px）、圆角 5px（应为 8px）、字号 13px（应为 12px）、内边距 4px 8px（应为 4px 10px）、底色为表单色 |
| app.css `button:not(.clickable-icon)`（0,1,1）压过所有单类按钮规则 | 页签、按钮、状态胶囊、链接、图标按钮、实体行、参考行、大纲行全部带主题阴影与主题交互底色 |
| app.css `select`（0,0,1）给项目下拉加阴影 | `.moxu-project-select` 未声明 `box-shadow` |

### 本轮修复

- `--border-color` → `--background-modifier-border`；`--font-serif` → `var(--font-serif, serif)`。
- 新增圆角 token（`--moxu-radius-badge/option/row/sm/md/lg` 与 `--moxu-radius`），取 `max(当前值, 主题变量)`，并映射到不高于当前值的主题档位；新增字号 token（`--moxu-fs-9 … --moxu-fs-28`），取 `clamp(当前值, 基准 × N / 13, 当前值 × 1.35)`。
- 全部视图/弹窗规则加 `:is(.moxu-view, .modal)` 前缀（统一 +1 类特异性，内部相对层级不变）；`:focus`/`:focus-visible` 与 `.moxu-property-modal .modal` 规则保持原样。
- styles.css 中不再有硬编码 `font-size: Npx`（除 token 块自身）与硬编码圆角（仅保留 99px 胶囊与 50% 圆）。

### 变量审计（改后）

- 共使用 52 个变量；三种主题下都未定义的只剩 `--font-serif`，且已带 `serif` 回退。
- 无「部分主题未定义」的变量。

### 主题 × 明暗 × 宽度矩阵（改后）

| 主题 | 明暗 | 300 / 700 / 1400 px × 章节 / 大纲 / 写作 |
|---|---|---|
| 默认 | 深 / 浅 | 横向溢出 0、页签裁剪 0 |
| Minimal 9.1.4 | 深 / 浅 | 横向溢出 0、页签裁剪 0 |
| Baseline 4.1.2 | 深 / 浅 | 横向溢出 0、页签裁剪 0 |

### 改前改后计算样式差异（1400 px，章节页）

| 主题 | 差异 |
|---|---|
| 默认 | 字号与圆角**零变化**；仅控件归本插件：搜索框 30→32px、圆角 5→8px、字号 13→12px、内边距 4px 8px→4px 10px；按钮/页签/状态胶囊/图标按钮去掉主题阴影；按钮、页脚边框改用 `--background-modifier-border`；链接与图标按钮颜色改用本插件规则 |
| Minimal | 字号与圆角**零变化**；同上控件差异（搜索框高度本就 32px） |
| Baseline | 圆角跟随主题：页签/按钮/搜索框 8→16px、章节卡 12→24px、项目下拉与图标按钮 7→8px；其余同默认 |

### 字号跟随实测（700 px 宽度，章节页）

| `--font-ui-small` | 视图 | 页脚 | 章节元信息 | 章节标题 | 按钮 | 横向溢出 |
|---|---|---|---|---|---|---|
| 13px（默认） | 13px | 9px | 11px | 14px | 12px | 0 |
| 16px | 16px | 11.08px | 13.54px | 17.23px | 14.77px | 0 |
| 20px | 17.55px（封顶） | 12.15px | 14.85px | 18.9px | 16.2px | 0 |

### 截图

隔离目录 `%TEMP%\moxu-ui-round9\theme-{default,minimal,baseline}-{dark,light}-{chapters,outline}.png`（实际渲染，未入库）。

### 自动化

- `npm test`：14 个测试文件、147 项通过。
- `npm run typecheck`、`npm run build`、`node --check main.js` 通过；生产 `main.js` 约 266 KB。
- 示例库与隔离 vault 的 `styles.css`、`main.js` 已同步。

### 未验证 / 限制

- 只验证了默认、Minimal 9.1.4、Baseline 4.1.2 三个主题；其他第三方主题、高对比模式未验证。
- 未验证 Minimal Theme Settings 插件的字号/圆角开关；字号跟随只用 16px 与 20px 两次模拟覆盖，未做真实用户极端字号测试。
- 直角（更小圆角）主题不会被跟随：`max()` 的必然结果，本轮明确接受。
- 默认主题下搜索框由 30px 变为 32px 是「控件样式归本插件」的必然结果，第九轮记录的 30px 不再成立。
- 未做手机端、Obsidian Sync 与真实作家长期试用验证。

## 性能

第一轮在同一 Obsidian 实例临时创建 500 章，共 252,000 个计数单位：

- 快照扫描约 249 ms（单次实测，不是基准分布）。
- 首屏限制 100 张章节卡，并显示“再显示 100 章（剩余 400）”。
- 压力文件随后删除，不包含在交付示例中。

本轮新增卷分组与设定卡没有重新做 500 章基准，因此不能宣称第二轮性能数值相同。

## 未完成 / 不能据此宣称

- 没有真实作家长期试用，不能证明它改善创作效率、情节质量或文学判断。
- 没有提供用户私人手稿/大纲/人物资料；示例《雾港》是验证夹具，不是对用户个人流程的适配结论。
- 历史版本曾允许移动端安装；当前清单已改为 `isDesktopOnly: true`，不再支持 iOS/Android 移动端，也没有真机验收结论。
- 没有 Obsidian Sync、iCloud、Git 合并或双端同时编辑冲突测试。
- mtime 不是内容哈希或原子 CAS；同时间戳写入、mtime 回拨、外部同步延迟仍可能绕过版本检测。
- 没有 10 MB 级单章、上千条伏笔、上万文件 vault 的性能测试。
- 未做完整浏览器自动化截图回归；截图和 DOM 宽度检查的覆盖范围按轮次记录在各自章节。
- 极少数 YAML 风格、Obsidian metadata cache 时序和第三方插件交互仍需在真实使用中观察；遇到无法安全改写的结构，应以属性面板整理为先。

## 安装包内容

- `moxu-plugin.zip`：仅 `main.js`、`manifest.json`、`styles.css`。
- `moxu-source.zip`：源码、测试、锁文件、说明和调研记录，不含 `node_modules`。
- `moxu-example-vault.zip`：干净示例库，含可直接启用的插件、三章正文和零属性旧稿夹具。

## 第十八轮：v0.2 P0（FR-01～FR-08）实施验证（2026-12-14）

本轮只实施 v0.2 八项 P0，不改信息架构（页签仍为 8 个）、不做 v0.3/v0.4。写作量热力图因当前尚无“作品”页，暂置于“规划”页顶部；待 FR-10 信息架构收敛时迁移，数据与组件不变。

### 自动化结果

- `npm test`：31 个测试文件、436 项通过（既有 351 项全绿，新增 85 项）。
- `npm run build`：`tsc --noEmit` 通过；生产 esbuild 通过，`main.js` 约 438 KB。
- 性能（本机 Vitest/Node，非 Obsidian 端到端）：200 章、601,584 字符夹具上，`proofreadChapters` 约 246 ms，`findUnlinkedMentions` 约 85 ms；满足 FR-04/FR-05 的 3 s 上限，但未在 Obsidian 1.15.x 实机复测。
- 示例库新增“校对样例”作品（3 章），`tests/example-proofread.test.ts` 直接读取三章并断言四类规则各至少命中 1 处，扫描前后文件内容一致。

### 手工验收状态（未在 Obsidian 实机执行）

当前环境无 Obsidian 桌面实例，以下项目仅完成代码与自动化验证，**未**完成需求文档要求的 Obsidian 1.15.x 手工清单：

- 拖拽排序的鼠标/触控板手感、插入位与自动滚动；外部修改时“文件已变化”提示。
- 校对条目点击后的光标定位（允许 ±1 行）；看板拖拽与 Esc 取消。
- 数据持久化的真实“关闭并重开 Obsidian”验证（领域层已覆盖跨天与重开归一化）。

### 已知偏差与风险

- FR-03 文案使用“本设备统计：从启用统计起累计，删除插件数据会归零”，而非“本次运行起累计”；后者与“关闭重开仍保留”的验收 1 矛盾，故采用更准确的表述。
- 未链接提及的“少于 2 字符阈值可配置”目前只暴露在 `findUnlinkedMentions(..., { minLength })`，未做设置页 UI。
- 校对忽略键为“路径 + 规则 + 匹配文本 + 出现序号”；若同一章删除更早的同文本命中，后续条目的忽略键可能变化，需要重新忽略。
- 写作历史每 800 ms 防抖落盘；若在 800 ms 内强制结束进程，最后一次增量可能丢失。
