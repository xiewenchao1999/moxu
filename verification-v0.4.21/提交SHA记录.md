# moxu v0.4.21 提交 SHA 与复验记录

## 1. 基线、分支与最终状态

| 项 | 值 |
|---|---|
| 仓库 | `xiewenchao1999/moxu` |
| v0.4.20 基线 | `b1d5a21c6f5bcc424b36e8047fd548e379f5f627ef8708ae445dea5655423190` |
| v0.4.20 tree | `b22c4d432d5f75b4363e1f65c56ba3575131d66d95144b8fa5512f14a06f05d1` |
| 累计 patch 起点 | `954e91cdc28c67aa315bab186a2b20b583d51678dd5b1b9c0ecf000f83222bd2`（v0.3.11） |
| 累计起点 tree | `0adbb306ef806c41acfdf43dc2c584c3f39d342d21a0ed67130128c32785903e` |
| 增量 patch 起点 | `b1d5a21c6f5bcc424b36e8047fd548e379f5f627ef8708ae445dea5655423190`（v0.4.20） |
| 修复分支 | `v0.4.21-fix` |
| 最终 HEAD | `b049996463257813926c472b4a6f9b95874f09912705b08ae104ae633605e7c2` |
| 最终 tree | `046c46e9ce0399c566bbe9a5752e39b715103585911cc5edba400e4c05e72f7c` |
| 工作区 | 干净；当前分支 `v0.4.21-fix`，非 detached HEAD；无残留 worktree |
| main / origin/main | `4ff6189d95bf390e9d99f1a6054618bb820c276681677986c7ebe8b0c2b28298`，本轮未改变 |
| 推送 | 未推送、未修改/合入 `main`、未 force push、未改写已交付历史 |
| Git 身份 | `traeagent <traeagent@users.noreply.github.com>`（仅本仓库 local config） |

## 2. 本轮提交（v0.4.20..HEAD）

| 顺序 | 完整 SHA | 提交信息 |
|---|---|---|
| 1 | `2ad188b4a0b5653a6dac8ccac1fdc0e777e76820a9b5253dd74125b311d59b3a` | `fix(ui): 修正窄栏章节选择命中区与密度焦点环 V0421-UI-ACCESSIBILITY` |
| 2 | `b049996463257813926c472b4a6f9b95874f09912705b08ae104ae633605e7c2` | `chore(release): 更新 v0.4.21 构建产物` |

第一个提交包含 `styles.css`、新增测试与 0.4.21 版本清单；第二个提交更新 example-vault 的 manifest 与 styles.css（`main.js` 与 v0.4.20 相同，无需变更）。v0.4.18 `13d8407`、v0.4.19 `ea575d6`、v0.4.20 `b1d5a21` 及 C8/I5/C10/C6 既有提交保留在 ancestry 中，未改写。

### 最终变更文件（相对 v0.4.20）

```text
M  example-vault/.obsidian/plugins/moxu-writing/manifest.json
M  example-vault/.obsidian/plugins/moxu-writing/styles.css
M  manifest.json
M  package-lock.json
M  package.json
M  styles.css
A  tests/v0421-accessibility.test.ts
```

产品净改动仅为 `styles.css`（+76/-1 行）：窄栏顶行局部换行与 24px 选择器/按钮不收缩、非侧栏 meta/panel 收缩换行、分段按钮主题焦点环。未改 `src/**`、`main.ts`、`styles.css` 中密度行高/列表布局规则或任何数据/事务代码。

## 3. 新测试在 v0.4.20 上的反证

在 `/tmp/moxu-v0421-baseline-wt` 的 `b1d5a21` detached worktree 中，仅复制最终 `tests/v0421-accessibility.test.ts`，产品代码与样式保持 v0.4.20：

```text
Test Files  1 failed (1)
Tests       4 failed | 1 passed (5)
```

- CSS 契约 2 项失败（缺少主题焦点环规则、缺少窄栏 wrap/min-width 规则）；
- 169px 矩阵失败：`sidebar-169` 选择器 16.0×24.0、`main-169` 选择器 8.0×24.0、主视图 `.moxu-main` 159→220 横溢（明暗各一组）；
- 焦点环矩阵失败：density 三档 `outline-style=none`（304 条明细，含同组分段与鼠标/Tab 路径）；
- 唯一通过项是 happy-dom 的“选择器可聚焦、Enter/Space 不被拦截、change 导航”，该行为在 v0.4.20 已存在，不作为新缺陷。

日志：`evidence/logs/baseline-v0420-new-tests.log`。临时 worktree 已删除并 prune，不属于交付物。

## 4. 测试、类型检查与构建

```text
最终定向文件：5/5 passed
相关回归 7 文件：116/116 passed
  （v0421 5、v0418 49、v0417 12、v0415 11、v0416 19、batch-focus-i5 9、draft-guard 11）
默认并行 npm test 连续 5 次：均为 84 files / 872 tests passed
串行单 fork：84 files / 872 tests passed
npx tsc --noEmit：通过
npm run build：通过（0.4.21，production esbuild）
node --check main.js：通过
提交后再次 npm run build：main.js SHA-256 不变，git status 干净
```

测试总数由 v0.4.20 的 867 增至 **872**（新增 1 个测试文件 5 项），测试文件 83→84。

日志：`evidence/logs/default-1.log` … `default-5.log`、`serial.log`、`tsc.log`、`build.log`、`build-after-commit.log`、`related-regression.log`。

## 5. 补丁 apply 与 tree 复验

在指定基线独立 detached worktree 执行 `git apply --check`、`git apply`、`git add -A && git write-tree`：

```text
changes.patch（954e91c..b049996）
  apply/check = OK
  write-tree  = 046c46e9ce0399c566bbe9a5752e39b715103585911cc5edba400e4c05e72f7c

v0.4.21.patch（b1d5a21..b049996）
  apply/check = OK
  write-tree  = 046c46e9ce0399c566bbe9a5752e39b715103585911cc5edba400e4c05e72f7c
```

两个补丁使用 `git diff --binary <base>..HEAD`。日志：`evidence/logs/patch-verify.log`。核验 worktree 已删除并 prune；bundle 在补丁核验前生成，不含临时 worktree 引用。

开始时本地为 shallow clone，缺少 `954e91c` 累计历史；已执行 `git fetch --unshallow origin main` 补齐。main/origin main 指向未变。

## 6. bundle 复验

```text
git bundle verify：通过（完整历史，SHA-256；6 个引用：v0.4.21-fix、v0.4.20-fix、main 等）
git clone --branch v0.4.21-fix v0.4.21.bundle <新目录>：成功
HEAD     = b049996463257813926c472b4a6f9b95874f09912705b08ae104ae633605e7c2
tree     = 046c46e9ce0399c566bbe9a5752e39b715103585911cc5edba400e4c05e72f7c
branch   = refs/heads/v0.4.21-fix（非 detached）
status   = clean（0 行）
manifest = 0.4.21
```

日志：`evidence/logs/bundle-verify.log`、`bundle-clone.log`。

## 7. 产物与版本一致性

- `package.json`、`package-lock.json` 顶层及 `packages[""].version`、根 manifest、example-vault manifest 均为 **0.4.21**。
- 根目录与 example-vault 的 `main.js`、`manifest.json`、`styles.css` 逐字节 `cmp` 一致。
- `main.js` SHA-256：`5e8a2bfa7db2d992dbe6bdd61127600fb6e643260a6c6351c497e9d946743f47`（与 v0.4.20 相同，仅 CSS/版本变化）。
- `manifest.json` SHA-256：`2ad16718baf0931dbc67e1ed129c953a29b3feb03271e00823fd5ae7d230026d`。
- `styles.css` SHA-256：`a96d5a8fa53aa9a363c19a89736cbd40ce85209890d9ae899786c1f79e0ed843`。
- 交付目录复制件以 `SHA256SUMS.txt` 为准，并已执行 `sha256sum -c` 核验。

## 8. 复验边界

本沙箱无 Obsidian 桌面宿主；以上为开发沙箱 happy-dom、本机 Chromium 独立渲染与 Git/构建核验，不是真实 Obsidian 实机通过。测试工程师需在 0.4.21 安装包上复验：真实 Obsidian 1.15.x 的 169px 侧栏/窄主视图实际几何与鼠标/键盘选择、原生 `<select>` 弹层 Enter/Space、明暗主题焦点环与像素/对比度截图、MD 零差异与无新增 data 键；并按 v0.4.20 台账回归 C8 动态 430 24 组、密度选择 32 组、I5 48 场景、C10/C6 冒烟。UI 设计复核与整体验收不由本记录代签。
