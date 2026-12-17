# moxu v0.4.17 提交 SHA 与复验记录

## 1. 基线、分支与最终状态

| 项 | 值 |
|---|---|
| 仓库 | `xiewenchao1999/moxu` |
| v0.4.16 基线 | `c5a3c3a2fb97fedb1bdd7ee3d999df64505a3d52ec8b71b6eee11c776cbc70f0` |
| v0.4.16 tree | `9b497e0b315bd68eaadabd6350ba42d798962408d9b93bcf0f8f70ccc695e7fc` |
| 累计 patch 起点 | `954e91cdc28c67aa315bab186a2b20b583d51678dd5b1b9c0ecf000f83222bd2`（v0.3.11） |
| 增量 patch 起点 | `c5a3c3a2fb97fedb1bdd7ee3d999df64505a3d52ec8b71b6eee11c776cbc70f0`（v0.4.16） |
| 修复分支 | `v0.4.17-fix` |
| 最终 HEAD | `ac833c3622ce9b71f42d9a90b93a1554ab8c72743c035fe52ce5c3ccf526a11d` |
| 最终 tree | `e486dcdc00914677efe423b7a33e7270597bf59e11cd255c6b925367dbbb057a` |
| 工作区 | 干净；当前分支 `v0.4.17-fix`，非 detached HEAD |
| main / origin/main | `4ff6189d95bf390e9d99f1a6054618bb820c276681677986c7ebe8b0c2b28298`，本轮未改变 |
| 推送 | 未推送、未修改/合入 `main`、未 force push、未改写已交付历史 |
| Git 身份 | `traeagent <traeagent@users.noreply.github.com>`（仅本仓库 local config） |

## 2. 本轮提交（v0.4.16..HEAD）

| 顺序 | 完整 SHA | 提交信息 |
|---|---|---|
| 1 | `a7df94a1a4a616fb6db4bbc3b9bcb3623236e68eb784cb89787248c0b3c45f5f` | `fix(ui): 收敛动态密度、长摘要与批量错误键盘焦点 V0415-C8-I5` |
| 2 | `ac833c3622ce9b71f42d9a90b93a1554ab8c72743c035fe52ce5c3ccf526a11d` | `chore(release): 更新 v0.4.17 构建产物` |

第一个提交包含源码、测试、样式与版本清单；第二个提交只包含根目录和 example-vault 的发布产物。v0.4.16 的 C10 提交 `a5ff18c`、`de3ffeb`、`cfdd596`、`c5a3c3a`，以及 C6/B2G3/C8/I5 历史提交均保留在 ancestry 中，未改写。

### 最终变更文件（相对 v0.4.16）

```text
M  example-vault/.obsidian/plugins/moxu-writing/main.js
M  example-vault/.obsidian/plugins/moxu-writing/manifest.json
M  example-vault/.obsidian/plugins/moxu-writing/styles.css
M  main.js
M  manifest.json
M  package-lock.json
M  package.json
M  src/ui/draft-guard.ts
M  src/ui/modals.ts
M  src/ui/view.ts
M  styles.css
M  tests/batch-focus-i5.test.ts
M  tests/v0415-ui-final.test.ts
A  tests/v0417-design-p2.test.ts
```

未修改 `src/domain/**`、`src/vault/repository.ts`、C10 `openReorder()` 或 C6 事务实现。

## 3. 新测试在 v0.4.16 上的反证

在 `/tmp/moxu-v0417-baseline-wt` 的 `c5a3c3a` detached worktree 中，仅复制最终 `tests/v0417-design-p2.test.ts` 及两处更新后的旧 I5 断言文件，产品代码与 CSS 保持 v0.4.16：

```text
Test Files  1 failed (1)
Tests       10 failed | 2 passed (12)
```

失败覆盖：四页动态 430、ResizeObserver、standard 长摘要规则、9/20/50 行错误区 Tab，以及失败重试后的错误区状态。两个通过项是项目页既有行高保护、隐藏错误区不占首尾的新增防回归断言；后者不是原始缺陷反证。

日志：`evidence/logs/baseline-v0416-new-tests.log`。临时 worktree 不属于交付物。

## 4. 测试、类型检查与构建

```text
最终 HEAD 默认并行 npm test 连续 5 次：82 files / 818 tests passed
最终 HEAD 串行单 fork：82 files / 818 tests passed
npx tsc --noEmit：通过
npm run build：通过（0.4.17，production esbuild）
提交后再次 npm run build：main.js SHA-256 不变，git status 干净
node --check main.js：通过
```

相关定向：最终 C8/I5 12/12；C10 19/19；C6 原子写入、B2G3/C8 既有 11 项、I5 焦点、draft-guard 等回归通过。日志：`evidence/logs/frozen-default-1.log` … `frozen-default-5.log`、`frozen-serial.log`、`tsc.log`、`build.log`、`build-after-commit.log`、`related-regression.log`。

## 5. 补丁 apply 与 tree 复验

在指定基线的独立 detached worktree 执行 `git apply --check`、`git apply`、`git add -A && git write-tree`：

```text
changes.patch（954e91c..ac833c3）
  apply --check / apply：成功
  write-tree = e486dcdc00914677efe423b7a33e7270597bf59e11cd255c6b925367dbbb057a

v0.4.17.patch（c5a3c3a..ac833c3）
  apply --check / apply：成功
  write-tree = e486dcdc00914677efe423b7a33e7270597bf59e11cd255c6b925367dbbb057a
```

两个补丁使用 `git diff --binary <base>..HEAD`。日志：`evidence/logs/patch-verify.log`。

## 6. bundle 复验

```text
git bundle verify：通过（完整历史，v0.4.17-fix 与 main 两个引用）
git clone --branch v0.4.17-fix v0.4.17.bundle <新目录>：成功
HEAD    = ac833c3622ce9b71f42d9a90b93a1554ab8c72743c035fe52ce5c3ccf526a11d
tree    = e486dcdc00914677efe423b7a33e7270597bf59e11cd255c6b925367dbbb057a
branch  = v0.4.17-fix（非 detached）
status  = clean
manifest = 0.4.17
```

日志：`evidence/logs/bundle-verify.log`、`bundle-clone.log`。

## 7. 产物与版本一致性

- `package.json`、`package-lock.json` 顶层及 `packages[""].version`、根 manifest、example-vault manifest 均为 **0.4.17**。
- 根目录与 example-vault 的 `main.js`、`manifest.json`、`styles.css` 逐字节 `cmp` 一致。
- 交付目录复制件经 `sha256sum -c SHA256SUMS.txt` 核验，以该清单为准。
- `main.js` SHA-256：`bad6369304026c9439e0dc29f3115d59f5c0a8e3c9bf5d32a411016909ff90c9`。

## 8. 复验边界

以上是开发沙箱自动化、构建与 Git 核验，不是真实 Obsidian/Chromium 几何签署。最终安装包仍需测试工程师连续 resize、测量长摘要实际高度和 9/20/50 行 × 960×540/380×800 的键盘几何，并回归 C10/C6/B2G3/I5。UI 设计复核与整体验收不由本记录代签。
