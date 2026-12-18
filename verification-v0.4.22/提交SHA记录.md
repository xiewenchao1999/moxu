# moxu v0.4.22 提交 SHA 与复验记录

## 1. 基线、分支与最终状态

| 项 | 值 |
|---|---|
| 仓库 | `xiewenchao1999/moxu` |
| v0.4.21 基线 | `b049996463257813926c472b4a6f9b95874f09912705b08ae104ae633605e7c2` |
| v0.4.21 tree | `046c46e9ce0399c566bbe9a5752e39b715103585911cc5edba400e4c05e72f7c` |
| 累计 patch 起点 | `954e91cdc28c67aa315bab186a2b20b583d51678dd5b1b9c0ecf000f83222bd2`（v0.3.11） |
| 累计起点 tree | `0adbb306ef806c41acfdf43dc2c584c3f39d342d21a0ed67130128c32785903e` |
| 增量 patch 起点 | `b049996463257813926c472b4a6f9b95874f09912705b08ae104ae633605e7c2`（v0.4.21） |
| 修复分支 | `v0.4.22-fix` |
| 最终 HEAD | `afc991a0ec5c1d59dca9bf707eca3ecc47cfc4aba54cbeb6ba1a6645b5ff4e73` |
| 最终 tree | `38987aad26e47074b331ed9833e5aaf6ce55b01a9e9cfdc61b7086b15bcf4df0` |
| 工作区 | 干净；当前分支 `v0.4.22-fix`，非 detached HEAD；无残留 worktree |
| main / origin/main | `4ff6189d95bf390e9d99f1a6054618bb820c276681677986c7ebe8b0c2b28298`，本轮未改变 |
| 推送 | 未推送、未修改/合入 `main`、未 force push、未改写已交付历史 |
| Git 身份 | `traeagent <traeagent@users.noreply.github.com>`（仅本仓库 local config） |

## 2. 本轮提交（v0.4.21..HEAD）

| 顺序 | 完整 SHA | 提交信息 |
|---|---|---|
| 1 | `c2761a52fea9a4961e66c9b417d178e1def21f40bd83ea69f851d0ce85091643` | `fix(ui): 修正焦点环对比/鼠标误显与分段页签重绘失焦 V0421-FOCUS` |
| 2 | `afc991a0ec5c1d59dca9bf707eca3ecc47cfc4aba54cbeb6ba1a6645b5ff4e73` | `chore(release): 更新 v0.4.22 构建产物` |

第一个提交包含 `src/ui/view.ts`、`styles.css`、测试更新/新增与 0.4.22 版本清单；第二个提交更新根目录与 example-vault 的发布产物（main.js、manifest、styles.css）。v0.4.18~v0.4.21 及 C8/I5/C10/C6 既有提交保留在 ancestry 中，未改写。

### 最终变更文件（相对 v0.4.21）

```text
M  example-vault/.obsidian/plugins/moxu-writing/main.js
M  example-vault/.obsidian/plugins/moxu-writing/manifest.json
M  example-vault/.obsidian/plugins/moxu-writing/styles.css
M  main.js
M  manifest.json
M  package-lock.json
M  package.json
M  src/ui/view.ts
M  styles.css
M  tests/v0421-accessibility.test.ts
A  tests/v0422-accessibility.test.ts
```

产品净改动：`src/ui/view.ts`（+35 行左右：分段重绘焦点助手、各处 click 接入、核对宿主）与 `styles.css`（+25/-若干：高对比焦点令牌、仅 `:focus-visible` 分段环）。未改数据契约、分段顺序/语义、事务或其它 P3。

## 3. 新测试在 v0.4.21 上的反证

在 `/tmp/moxu-v0422-baseline-wt` 的 `b049996` detached worktree 中，仅复制最终 `tests/v0421-accessibility.test.ts` 与 `tests/v0422-accessibility.test.ts`，产品代码/样式保持 v0.4.21：

```text
Test Files  2 failed (2)
Tests       19 failed | 3 passed (22)
```

失败覆盖三项 P2：
- 分段页签 Enter/方向键/鼠标切换 13 项焦点落 BODY（含核对视图工具栏被清空、页签消失）；
- 鼠标 16 组误显焦点环（`:focus` 匹配）；
- 默认明暗焦点环使用 `#555555`/`#bdbdbd` 低对比令牌（约 2.29/1.74:1）；
- 旧 CSS 契约失败。

日志：`evidence/logs/baseline-v0421-new-tests.log`。临时 worktree 已删除并 prune，不属于交付物。

## 4. 测试、类型检查与构建

```text
最终定向 2 文件：22/22 passed
相关回归 9 文件：155/155 passed
  （v0421、v0422、v0418、v0417、v0415、v0416、batch-focus-i5、draft-guard、v0411-scroll-return）
默认并行 npm test 连续 5 次：均为 85 files / 889 tests passed
串行单 fork：85 files / 889 tests passed
npx tsc --noEmit：通过（无输出，exit 0）
npm run build：通过（0.4.22，production esbuild）
node --check main.js：通过
提交后再次 npm run build：main.js SHA-256 不变，git status 干净
```

测试总数由 v0.4.21 的 872 增至 **889**（新增 v0422 17 项；v0421 仍 5 项并更新断言），文件 84→85。

日志：`evidence/logs/default-1.log` … `default-5.log`、`serial.log`、`tsc.log`、`build.log`、`build-after-commit.log`、`related-regression.log`、`targeted.log`。

## 5. 补丁 apply 与 tree 复验

在指定基线独立 detached worktree 执行 `git apply --check`、`git apply`、`git add -A && git write-tree`：

```text
changes.patch（954e91c..afc991a）
  apply/check = OK
  write-tree  = 38987aad26e47074b331ed9833e5aaf6ce55b01a9e9cfdc61b7086b15bcf4df0

v0.4.22.patch（b049996..afc991a）
  apply/check = OK
  write-tree  = 38987aad26e47074b331ed9833e5aaf6ce55b01a9e9cfdc61b7086b15bcf4df0
```

两个补丁使用 `git diff --binary <base>..HEAD`。日志：`evidence/logs/patch-verify.log`。核验 worktree 已删除并 prune；bundle 在补丁核验前生成，不含临时 worktree 引用。

开始时本地为 shallow clone，缺少 `954e91c` 累计历史；已执行 `git fetch --unshallow origin main` 补齐。main/origin main 指向未变。

## 6. bundle 复验

```text
git bundle verify：通过（完整历史，SHA-256；6 个引用：v0.4.22-fix、v0.4.21-fix、main 等）
git clone --branch v0.4.22-fix v0.4.22.bundle <新目录>：成功
HEAD     = afc991a0ec5c1d59dca9bf707eca3ecc47cfc4aba54cbeb6ba1a6645b5ff4e73
tree     = 38987aad26e47074b331ed9833e5aaf6ce55b01a9e9cfdc61b7086b15bcf4df0
branch   = refs/heads/v0.4.22-fix（非 detached）
status   = clean（0 行）
manifest = 0.4.22
```

日志：`evidence/logs/bundle-verify.log`、`bundle-clone.log`。

## 7. 产物与版本一致性

- `package.json`、`package-lock.json` 顶层及 `packages[""].version`、根 manifest、example-vault manifest 均为 **0.4.22**。
- 根目录与 example-vault 的 `main.js`、`manifest.json`、`styles.css` 逐字节 `cmp` 一致。
- `main.js` SHA-256：`f03564e8cbe6134384b39dd1468bf01d47708a5f6cefab747effdc48b7e3b681`。
- `manifest.json` SHA-256：`161b50ccea4ae5d98e946273167c180584c68b96f071e43cf594cd4e3919346d`。
- `styles.css` SHA-256：`7217233afddd1548ce550cb4f88f63b7171c8cf502a02b52e4c24ee65ad126ec`。
- 交付目录复制件以 `SHA256SUMS.txt` 为准，并已执行 `sha256sum -c` 核验。

## 8. 复验边界

本沙箱无 Obsidian 桌面宿主；以上为开发沙箱 happy-dom、本机 Chromium 独立渲染与 Git/构建核验，不是真实 Obsidian 实机通过。默认主题对比度测试使用 v0.4.21 实机证据里的真实默认主题取值；Minimal/Baseline 仅用代表调色板与数学最坏情况验证，真实宿主取色待测试工程师在 Obsidian 中复核。测试工程师需在 0.4.22 安装包上复验：默认/Minimal/Baseline 明暗实际取色与对比度、无裁切；鼠标不误显/键盘显示焦点环；分段 Enter/方向键/鼠标回焦与核对工具栏；以及 C8 32/32、动态 430 24 组、I5 48 场景、C10/C6、D04/D03-C/FR/B2G3、169px 侧栏 80×24/58×24 与 main 159/159。UI 设计复核与整体验收不由本记录代签。
