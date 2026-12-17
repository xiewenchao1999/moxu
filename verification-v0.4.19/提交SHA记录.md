# moxu v0.4.19 提交 SHA 与复验记录

## 1. 基线、分支与最终状态

| 项 | 值 |
|---|---|
| 仓库 | `xiewenchao1999/moxu` |
| v0.4.18 基线 | `13d8407cdc6419d881b667058c3023bdf41369fe6b8b79c9486773f166c966f3` |
| v0.4.18 tree | `b5bf1a5e4be5c79d8206c49a48ed02d4193fee88d84102f76fb04aed89da92a6` |
| 累计 patch 起点 | `954e91cdc28c67aa315bab186a2b20b583d51678dd5b1b9c0ecf000f83222bd2`（v0.3.11） |
| 增量 patch 起点 | `13d8407cdc6419d881b667058c3023bdf41369fe6b8b79c9486773f166c966f3`（v0.4.18） |
| 修复分支 | `v0.4.19-fix` |
| 最终 HEAD | `cbc9e9b368397247096a2ad315a1ef2c284d77e49af79bf37298f63ad912f891` |
| 最终 tree | `0fff3293d8039628254a618087997c76ceff13c44ff52908b24fbe8f9bf36803` |
| 工作区 | 干净；当前分支 `v0.4.19-fix`，非 detached HEAD |
| main / origin/main | `4ff6189d95bf390e9d99f1a6054618bb820c276681677986c7ebe8b0c2b28298`，本轮未改变 |
| 推送 | 未推送、未修改/合入 `main`、未 force push、未改写已交付历史 |
| Git 身份 | `traeagent <traeagent@users.noreply.github.com>`（仅本仓库 local config） |

## 2. 本轮提交（v0.4.18..HEAD）

| 顺序 | 完整 SHA | 提交信息 |
|---|---|---|
| 1 | `ea575d672d4c998ec4856840ee5c39efe0dfc3eabf70aa94516fbb64630f3111` | `fix(ui): 修正窄屏密度按钮迁焦顺序 V0418-C8-DYNAMIC-430-FOCUS` |
| 2 | `cbc9e9b368397247096a2ad315a1ef2c284d77e49af79bf37298f63ad912f891` | `chore(release): 更新 v0.4.19 构建产物` |

第一个提交包含 `src/ui/view.ts`、强化测试与 0.4.19 版本清单；第二个提交只更新根目录及 example-vault 的发布产物。I5、dense 伏笔摘要、C10、C6、B2G3 与 C8 既有提交均保留在 ancestry 中，未改写。

### 最终变更文件（相对 v0.4.18）

```text
M  example-vault/.obsidian/plugins/moxu-writing/main.js
M  example-vault/.obsidian/plugins/moxu-writing/manifest.json
M  main.js
M  manifest.json
M  package-lock.json
M  package.json
M  src/ui/view.ts
M  tests/v0418-final-p2.test.ts
```

产品净改动仅为 `syncDensityWidth()`：禁用 dense 前保存其持焦状态并先迁至可操作的 standard，其他控件持焦时不抢焦；恢复宽度时显式解除 dense 的 `disabled`。未改 `styles.css`、`src/domain/**`、`src/vault/repository.ts`、C10 `openReorder()` 或 C6 事务实现。

## 3. 新测试在 v0.4.18 上的反证

在 `/tmp/moxu-v0419-baseline-wt` 的 `13d8407` detached worktree 中，仅复制当时强化后的 `tests/v0418-final-p2.test.ts`（13 项版本，尚未加入明暗参数），产品代码保持 v0.4.18。测试对 dense 的 `disabled` setter 模拟 Chromium 禁用当前持焦按钮后 `activeElement` 归 BODY：

```text
Test Files  1 failed (1)
Tests       2 failed | 11 passed (13)
```

失败为 pointer 与 keyboard 两组连续 resize；均在 `plan/380` 得到 `<body tabindex="-1">`，期望焦点位于 standard。该结果复现了 `V0418-C8-DYNAMIC-430-FOCUS`，证明新增前置条件能区分旧实现。

随后加入 dark/light 参数，形成最终 15 项；修复后 15/15 通过。日志：`evidence/logs/baseline-v0418-new-tests.log`。临时 worktree 不属于交付物。

## 4. 测试、类型检查与构建

```text
最终定向：15/15 passed
I5/C8/C10/C6 相关 4 文件：53/53 passed
默认并行 npm test 连续 5 次：均为 83 files / 833 tests passed
串行单 fork：83 files / 833 tests passed
npx tsc --noEmit：通过
npm run build：通过（0.4.19，production esbuild）
提交后再次 npm run build：main.js SHA-256 不变，git status 干净
node --check main.js：通过
```

日志：`evidence/logs/default-1.log` … `default-5.log`、`serial.log`、`tsc.log`、`build.log`、`build-after-commit.log`、`related-regression.log`。

## 5. 补丁 apply 与 tree 复验

在指定基线独立 detached worktree 执行 `git apply --check`、`git apply`、`git add -A && git write-tree`：

```text
changes.patch（954e91c..cbc9e9b）
  apply/check = OK
  write-tree  = 0fff3293d8039628254a618087997c76ceff13c44ff52908b24fbe8f9bf36803

v0.4.19.patch（13d8407..cbc9e9b）
  apply/check = OK
  write-tree  = 0fff3293d8039628254a618087997c76ceff13c44ff52908b24fbe8f9bf36803
```

两个补丁使用 `git diff --binary <base>..HEAD`。日志：`evidence/logs/patch-verify.log`。

开始时本地为 shallow clone，缺少 `954e91c`；已执行 `git fetch --unshallow origin main` 补齐累计历史。该操作只取入历史，main/origin/main 指向未变。

## 6. bundle 复验

```text
git bundle verify：通过（完整历史，v0.4.19-fix 与 main；SHA-256）
git clone --branch v0.4.19-fix v0.4.19.bundle <新目录>：成功
HEAD     = cbc9e9b368397247096a2ad315a1ef2c284d77e49af79bf37298f63ad912f891
tree     = 0fff3293d8039628254a618087997c76ceff13c44ff52908b24fbe8f9bf36803
branch   = v0.4.19-fix（refs/heads/v0.4.19-fix，非 detached）
status   = clean
manifest = 0.4.19
```

日志：`evidence/logs/bundle-verify.log`、`bundle-clone.log`。

## 7. 产物与版本一致性

- `package.json`、`package-lock.json` 顶层及 `packages[""].version`、根 manifest、example-vault manifest 均为 **0.4.19**。
- 根目录与 example-vault 的 `main.js`、`manifest.json`、`styles.css` 逐字节 `cmp` 一致。
- `main.js` SHA-256：`288ced3dc5b44f598c6300025f7a0c48f9549fd7601c70313577664e9acead94`。
- `manifest.json` SHA-256：`36f0fb9fefaed50cf8ee808f85fde98f930e6ea557dd156ee8801d2e4bb377bd`。
- `styles.css` SHA-256：`db08a2a10a0d4c454d6f40aa532fd9e703713a94f5c65c42f75e5c936eb08c24`，与 v0.4.18 相同。
- 交付目录复制件以 `SHA256SUMS.txt` 为准，并已执行 `sha256sum -c` 核验。

## 8. 复验边界

以上是开发沙箱自动化、构建与 Git 核验，不是真实 Obsidian 窗口激活、原生鼠标/Enter、可见焦点环、明暗主题或实际像素签署。测试工程师需在 0.4.19 安装包上重跑四页 700→380→430→431→700，记录 before dense、380/430 standard、431/700 焦点，并核对 density、44px/32px、disabled、同一 DOM 保留、无横溢与滚动位置；同时复验 I5/C8 摘要/C10/C6 既有修复。UI 设计复核与整体验收不由本记录代签。
