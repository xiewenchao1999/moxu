# moxu v0.4.18 提交 SHA 与复验记录

## 1. 基线、分支与最终状态

| 项 | 值 |
|---|---|
| 仓库 | `xiewenchao1999/moxu` |
| v0.4.17 基线 | `ac833c3622ce9b71f42d9a90b93a1554ab8c72743c035fe52ce5c3ccf526a11d` |
| v0.4.17 tree | `e486dcdc00914677efe423b7a33e7270597bf59e11cd255c6b925367dbbb057a` |
| 累计 patch 起点 | `954e91cdc28c67aa315bab186a2b20b583d51678dd5b1b9c0ecf000f83222bd2`（v0.3.11） |
| 增量 patch 起点 | `ac833c3622ce9b71f42d9a90b93a1554ab8c72743c035fe52ce5c3ccf526a11d`（v0.4.17） |
| 修复分支 | `v0.4.18-fix` |
| 最终 HEAD | `13d8407cdc6419d881b667058c3023bdf41369fe6b8b79c9486773f166c966f3` |
| 最终 tree | `b5bf1a5e4be5c79d8206c49a48ed02d4193fee88d84102f76fb04aed89da92a6` |
| 工作区 | 干净；当前分支 `v0.4.18-fix`，非 detached HEAD |
| main / origin/main | `4ff6189d95bf390e9d99f1a6054618bb820c276681677986c7ebe8b0c2b28298`，本轮未改变 |
| 推送 | 未推送、未修改/合入 `main`、未 force push、未改写已交付历史 |
| Git 身份 | `traeagent <traeagent@users.noreply.github.com>`（仅本仓库 local config） |

## 2. 本轮提交（v0.4.17..HEAD）

| 顺序 | 完整 SHA | 提交信息 |
|---|---|---|
| 1 | `8192f6452d5b501652c95fa7c6e8edc8ebc46bda5eaf885dfe1c8495a4356d1e` | `fix(ui): 保持批量写入焦点并恢复紧凑伏笔摘要 V0417-I5-C8` |
| 2 | `13d8407cdc6419d881b667058c3023bdf41369fe6b8b79c9486773f166c966f3` | `chore(release): 更新 v0.4.18 构建产物` |

第一个提交包含产品代码、样式、新测试与版本清单；第二个提交只更新根目录及 example-vault 的发布产物。C10/C6/B2G3/C8/I5 既有提交均保留在 ancestry 中，未改写。

### 最终变更文件（相对 v0.4.17）

```text
M  example-vault/.obsidian/plugins/moxu-writing/main.js
M  example-vault/.obsidian/plugins/moxu-writing/manifest.json
M  example-vault/.obsidian/plugins/moxu-writing/styles.css
M  main.js
M  manifest.json
M  package-lock.json
M  package.json
M  src/ui/modals.ts
M  styles.css
A  tests/v0418-final-p2.test.ts
```

产品净改动：`src/ui/modals.ts` 在禁用确认按钮前同步转移持焦（5 行含注释）；`styles.css` 将 `.moxu-thread-summary` 从 dense 隐藏组移到单行摘要组。未改 `src/domain/**`、`src/vault/repository.ts`、C10 `openReorder()` 或 C6 事务实现。

## 3. 新测试在 v0.4.17 上的反证

在 `/tmp/moxu-v0418-baseline-wt` 的 `ac833c3` detached worktree 中，仅复制最终 `tests/v0418-final-p2.test.ts`，产品代码与 CSS 保持 v0.4.17：

```text
Test Files  1 failed (1)
Tests       10 failed | 1 passed (11)
```

失败覆盖：9/20/50 行的指针/Enter 首次与失败重试等待、慢写入成功等待，以及 dense 伏笔摘要仍为 `display:none`。唯一通过项是四页 700→380→700 有效 dense 持焦与 430/431 边界；该项在 v0.4.17 已修复，本轮只补防回归证据，不冒充新缺陷。

日志：`evidence/logs/baseline-v0417-new-tests.log`。临时 worktree 不属于交付物。

## 4. 测试、类型检查与构建

```text
最终定向：11/11 passed
I5/C10/C8/C6/draft-guard 相关 6 文件：75/75 passed
默认并行 npm test 连续 5 次：83 files / 829 tests passed
串行单 fork：83 files / 829 tests passed
npx tsc --noEmit：通过
npm run build：通过（0.4.18，production esbuild）
提交后再次 npm run build：main.js SHA-256 不变，git status 干净
node --check main.js：通过
```

日志：`evidence/logs/default-1.log` … `default-5.log`、`serial.log`、`tsc.log`、`build.log`、`build-after-commit.log`、`related-regression.log`。

## 5. 补丁 apply 与 tree 复验

在指定基线独立 detached worktree 执行 `git apply --check`、`git apply`、`git add -A && git write-tree`：

```text
changes.patch（954e91c..13d8407）
  apply --check / apply：成功
  write-tree = b5bf1a5e4be5c79d8206c49a48ed02d4193fee88d84102f76fb04aed89da92a6

v0.4.18.patch（ac833c3..13d8407）
  apply --check / apply：成功
  write-tree = b5bf1a5e4be5c79d8206c49a48ed02d4193fee88d84102f76fb04aed89da92a6
```

两个补丁使用 `git diff --binary <base>..HEAD`。日志：`evidence/logs/patch-verify.log`。

开始时本地为 shallow clone，`954e91c` 不在对象库；先取入 v0.4.17 bundle 引用，再 `git fetch --unshallow origin main` 补齐历史。main/origin/main 指向未变。

## 6. bundle 复验

```text
git bundle verify：通过（完整历史，v0.4.18-fix 与 main）
git clone --branch v0.4.18-fix v0.4.18.bundle <新目录>：成功
HEAD    = 13d8407cdc6419d881b667058c3023bdf41369fe6b8b79c9486773f166c966f3
tree    = b5bf1a5e4be5c79d8206c49a48ed02d4193fee88d84102f76fb04aed89da92a6
branch  = v0.4.18-fix（非 detached）
status  = clean
manifest = 0.4.18
```

日志：`evidence/logs/bundle-verify.log`、`bundle-clone.log`。

## 7. 产物与版本一致性

- `package.json`、`package-lock.json` 顶层及 `packages[""].version`、根 manifest、example-vault manifest 均为 **0.4.18**。
- 根目录与 example-vault 的 `main.js`、`manifest.json`、`styles.css` 逐字节 `cmp` 一致。
- `main.js` SHA-256：`ccf078f4960df954390f016170d2ddd4c81b0fe9ea04be725614c2f0c9098abb`。
- 交付目录复制件经 `sha256sum -c SHA256SUMS.txt` 核验，以该清单为准。

## 8. 复验边界

以上是开发沙箱自动化、构建与 Git 核验，不是真实 Obsidian 鼠标/Enter、明暗和视口签署。测试工程师需在最终安装包覆盖 I5 慢写入 0/5/30/120/800ms、首次/重试、成功/失败，以及 dense 伏笔列表/看板实际高度、无横溢、选择/滚动；并继续 C8 有效窗口焦点、C10/C6/B2G3 冒烟。UI 设计复核与整体验收不由本记录代签。
