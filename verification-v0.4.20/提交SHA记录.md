# moxu v0.4.20 提交 SHA 与复验记录

## 1. 基线、分支与最终状态

| 项 | 值 |
|---|---|
| 仓库 | `xiewenchao1999/moxu` |
| v0.4.19 基线 | `cbc9e9b368397247096a2ad315a1ef2c284d77e49af79bf37298f63ad912f891` |
| v0.4.19 tree | `0fff3293d8039628254a618087997c76ceff13c44ff52908b24fbe8f9bf36803` |
| 累计 patch 起点 | `954e91cdc28c67aa315bab186a2b20b583d51678dd5b1b9c0ecf000f83222bd2`（v0.3.11） |
| 累计起点 tree | `0adbb306ef806c41acfdf43dc2c584c3f39d342d21a0ed67130128c32785903e` |
| 增量 patch 起点 | `cbc9e9b368397247096a2ad315a1ef2c284d77e49af79bf37298f63ad912f891`（v0.4.19） |
| 修复分支 | `v0.4.20-fix` |
| 最终 HEAD | `b1d5a21c6f5bcc424b36e8047fd548e379f5f627ef8708ae445dea5655423190` |
| 最终 tree | `b22c4d432d5f75b4363e1f65c56ba3575131d66d95144b8fa5512f14a06f05d1` |
| 工作区 | 干净；当前分支 `v0.4.20-fix`，非 detached HEAD；无残留 worktree 引用 |
| main / origin/main | `4ff6189d95bf390e9d99f1a6054618bb820c276681677986c7ebe8b0c2b28298`，本轮未改变 |
| 推送 | 未推送、未修改/合入 `main`、未 force push、未改写已交付历史 |
| Git 身份 | `traeagent <traeagent@users.noreply.github.com>`（仅本仓库 local config） |

## 2. 本轮提交（v0.4.19..HEAD）

| 顺序 | 完整 SHA | 提交信息 |
|---|---|---|
| 1 | `e1bd0e572244d2ca4643ead48b7be10ad5504e2ed601381ac6f94305e196d104` | `fix(ui): 恢复密度选择重绘后的按钮焦点 V0419-C8-DENSITY-SELECTION-FOCUS-BODY` |
| 2 | `b1d5a21c6f5bcc424b36e8047fd548e379f5f627ef8708ae445dea5655423190` | `chore(release): 更新 v0.4.20 构建产物` |

第一个提交包含 `src/ui/view.ts`、强化测试与 0.4.20 版本清单；第二个提交只更新根目录及 example-vault 的发布产物。v0.4.18 `13d8407`、v0.4.19 `ea575d6` 以及 I5/C10/C6/B2G3/C8 既有提交均已用 `git merge-base --is-ancestor` 确认保留在 ancestry 中，未改写。

### 最终变更文件（相对 v0.4.19）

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

产品净改动只有密度 click 闭包中的 5 行焦点恢复；测试净增 34 项。未改 `styles.css`、`src/domain/**`、`src/vault/repository.ts`、C10 `openReorder()`、C6 事务或动态 430 分支。

## 3. 新测试在 v0.4.19 上的反证

在 `/tmp/moxu-v0420-baseline-wt` 的 `cbc9e9b` detached worktree 中，仅复制最终 `tests/v0418-final-p2.test.ts`，产品代码与版本保持 v0.4.19：

```text
Test Files  1 failed (1)
Tests       32 failed | 17 passed (49)
```

32 个失败全部是四页 × 明暗 × 700/380 × mouse/Enter 选择矩阵，均在选择后的首个 0ms 样本得到 BODY/非预期 activeElement；原有 15 项和另外 2 项通过。测试通过模拟 Chromium 移除持焦节点后落 BODY，避免 happy-dom 假绿。

日志：`evidence/logs/baseline-v0419-new-tests-final.log`。临时 worktree 已删除并 prune；不属于交付物。

## 4. 测试、类型检查与构建

```text
最终定向文件：49/49 passed
密度选择专项：34/34 passed（同文件其余 15 项 skipped）
动态 430/摘要分组：6/6 passed（同文件其余 43 项 skipped）
I5/C8/C10/C6/draft-guard 相关 6 文件：111/111 passed
默认并行 npm test 连续 5 次：均为 83 files / 867 tests passed
串行单 fork：83 files / 867 tests passed
npx tsc --noEmit：通过
npm run build：通过（0.4.20，production esbuild）
node --check main.js：通过
提交后再次 npm run build：main.js SHA-256 不变，git status 干净
```

日志：`evidence/logs/default-1.log` … `default-5.log`、`serial.log`、`tsc.log`、`build.log`、`build-after-commit.log`、`related-regression.log`、`density-selection.log`、`dynamic-430.log`。

测试总数由 v0.4.19 的 833 增至 **867**，正好增加本轮 34 项；测试文件仍为 83 个。

## 5. 补丁 apply 与 tree 复验

在指定基线独立 detached worktree 执行 `git apply --check`、`git apply`、`git add -A && git write-tree`：

```text
changes.patch（954e91c..b1d5a21）
  apply/check = OK
  write-tree  = b22c4d432d5f75b4363e1f65c56ba3575131d66d95144b8fa5512f14a06f05d1

v0.4.20.patch（cbc9e9b..b1d5a21）
  apply/check = OK
  write-tree  = b22c4d432d5f75b4363e1f65c56ba3575131d66d95144b8fa5512f14a06f05d1
```

两个补丁使用 `git diff --binary <base>..HEAD`。日志：`evidence/logs/patch-verify.log`。核验 worktree 已删除并 prune，避免其 HEAD 进入最终 bundle 引用。

开始时本地再次为 shallow clone，缺少 `954e91c`；已执行 `git fetch --unshallow origin main` 补齐累计历史。该操作只取入历史，main/origin/main 指向未变。

## 6. bundle 复验

最终 bundle 在清理所有临时 worktree 后以 `git bundle create v0.4.20.bundle --all` 重新生成：

```text
git bundle verify：通过（完整历史，SHA-256；v0.4.20-fix、v0.4.19-fix 与 main 等 6 个引用）
git clone --branch v0.4.20-fix v0.4.20.bundle <新目录>：成功
HEAD     = b1d5a21c6f5bcc424b36e8047fd548e379f5f627ef8708ae445dea5655423190
tree     = b22c4d432d5f75b4363e1f65c56ba3575131d66d95144b8fa5512f14a06f05d1
branch   = refs/heads/v0.4.20-fix（非 detached）
status   = clean（0 行）
manifest = 0.4.20
```

日志：`evidence/logs/bundle-verify.log`、`bundle-clone.log`。

## 7. 产物与版本一致性

- `package.json`、`package-lock.json` 顶层及 `packages[""].version`、根 manifest、example-vault manifest 均为 **0.4.20**。
- 根目录与 example-vault 的 `main.js`、`manifest.json`、`styles.css` 逐字节 `cmp` 一致。
- `main.js` SHA-256：`5e8a2bfa7db2d992dbe6bdd61127600fb6e643260a6c6351c497e9d946743f47`。
- `manifest.json` SHA-256：`c1df98937d5e99acd85272ca87f9a2cf1e3822c7e65d79c480cd2b2376270555`。
- `styles.css` SHA-256：`db08a2a10a0d4c454d6f40aa532fd9e703713a94f5c65c42f75e5c936eb08c24`，与 v0.4.19 相同。
- 交付目录复制件以 `SHA256SUMS.txt` 为准，并已执行 `sha256sum -c` 核验。

## 8. 复验边界

以上是开发沙箱自动化、构建与 Git 核验，不是真实 Obsidian 窗口激活、原生鼠标/Enter、实际 Tab/Shift+Tab、可见焦点环、明暗主题或实际像素签署。测试工程师需在 0.4.20 安装包上重跑 32 组密度选择矩阵及连续 Tab/Shift+Tab，并回归动态 430 的 24 组真实序列、I5 48 场景、C10/C6 冒烟和 dense 伏笔摘要。UI 设计复核与整体验收不由本记录代签。
