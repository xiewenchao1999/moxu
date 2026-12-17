# moxu v0.4.14 提交 SHA 与复验记录

## 基线、分支与最终状态

| 项 | 值 |
|---|---|
| 仓库 | `xiewenchao1999/moxu` |
| I5 修复直接基线 | `77273d9fa797d33dfa8d0a5b368fbf284d598854a5d005083d3e955e9dca3ec8`（`v0.4.14-domain`） |
| C6 基线 tree | `b7df9886e8cae1fad03e0921c9ed0042de11a8edcd0314154ec8aa6d7e39da4f` |
| v0.4.13 增量起点 | `45092138aa08d58da7da688e63cfeecf10213e71fb3e40c7de6b46f5eee6285a` |
| 累计补丁起点 | `954e91cdc28c67aa315bab186a2b20b583d51678dd5b1b9c0ecf000f83222bd2`（v0.3.11） |
| 修复分支 | `v0.4.14-fix` |
| 最终 HEAD | `1e913f24f9a5d010dc585dca3423b82ffb01090e851df91473a5141d6cb8ce13` |
| 最终 tree | `1e30815de0b7536ec289ef08d9e149afb673479f220dce803062db95e31d9b54` |
| 工作区 | 干净；当前分支 `v0.4.14-fix`，非 detached HEAD；无未提交源码或产物改动 |
| main | `4ff6189d95bf390e9d99f1a6054618bb820c276681677986c7ebe8b0c2b28298`，本轮未改变 |
| 推送 | 未推送、未修改/合入 `main`、未 force push、未改写已交付历史 |
| Git 身份 | `traeagent <traeagent@users.noreply.github.com>`（仅本仓库 local config） |

开始时当前沙箱只有较早的 main，C6 对象从交接 bundle 取入；随后执行 `git fetch --unshallow origin main` 补齐历史，仅读取远端，`main`/`origin/main` 均保持 `4ff6189`。日志：`evidence/logs/fetch-unshallow.log`。

## 本轮提交（77273d9..HEAD）

| 顺序 | 完整 SHA | 提交信息 |
|---|---|---|
| 1 | `cf027cd4ceea92a21385354df63b198ff502fcad1b8b56fed118b9f2de5e6d54` | `fix(ui,batch): 保留批量失败现场并恢复焦点 V0413-I5-FOCUS` |
| 2 | `1e913f24f9a5d010dc585dca3423b82ffb01090e851df91473a5141d6cb8ce13` | `chore(release): 更新 v0.4.14 构建产物` |

C6 提交 `77273d9fa797d33dfa8d0a5b368fbf284d598854a5d005083d3e955e9dca3ec8` 是本分支的直接父提交，未重新提交或改写。

## 最终变更文件（相对 C6）

```text
M  example-vault/.obsidian/plugins/moxu-writing/main.js
M  example-vault/.obsidian/plugins/moxu-writing/manifest.json
M  example-vault/.obsidian/plugins/moxu-writing/styles.css
M  main.js
M  main.ts
M  manifest.json
M  package-lock.json
M  package.json
M  src/domain/batch.ts
M  src/ui/modals.ts
M  src/ui/view.ts
M  styles.css
A  tests/batch-focus-i5.test.ts
A  tests/batch-ui-real-write.test.ts
```

`src/vault/repository.ts`、`tests/batch-atomic.test.ts`、`tests/batch-atomic-fs.test.ts` 相对 C6 均未修改。C6 已有的领域改动包含在累计 `changes.patch` 和 `v0.4.14.bundle` 中。

## 补丁 apply 与 tree 复验

在独立 worktree 的指定基线执行 `git apply --check`、`git apply`、`git add -A && git write-tree`：

```text
changes.patch（954e91c..1e913f24）
  apply --check / apply 成功
  write-tree = 1e30815de0b7536ec289ef08d9e149afb673479f220dce803062db95e31d9b54

v0.4.14.patch（4509213..1e913f24）
  apply --check / apply 成功
  write-tree = 1e30815de0b7536ec289ef08d9e149afb673479f220dce803062db95e31d9b54
```

日志：`evidence/logs/patch-full-worktree.log`、`patch-full-apply.log`、`patch-inc-worktree.log`、`patch-inc-apply.log`。

## bundle 复验

```text
git bundle verify v0.4.14.bundle：通过
git clone --branch v0.4.14-fix v0.4.14.bundle <临时目录>
HEAD   = 1e913f24f9a5d010dc585dca3423b82ffb01090e851df91473a5141d6cb8ce13
tree   = 1e30815de0b7536ec289ef08d9e149afb673479f220dce803062db95e31d9b54
branch = v0.4.14-fix
status = clean
```

日志：`evidence/logs/bundle.log`、`bundle-verify.log`、`bundle-clone.log`。

## 测试、反证与构建

最终 HEAD 的有效全绿轮次：

```text
默认并行 npm test 连续 5 次通过：79 files / 776 tests
串行单 fork：79 files / 776 tests passed
npx tsc --noEmit：通过
npm run build：通过（0.4.14，production esbuild）
提交后再次 npm run build：main.js SHA-256 不变，git status 干净
```

日志：`default-1.log` … `default-5.log`、`serial.log`、`tsc.log`、`build.log`、`build-after-commit.log`。

v0.4.13 反证仅加入最终 `tests/batch-focus-i5.test.ts`，产品代码保持 `4509213`：

```text
1 failed file；8 failed | 1 passed（9 tests）
```

通过的 1 项是成功路径控制；失败覆盖 Modal 关闭、alert/原因、BODY 焦点和关闭返回。日志：`v0413-i5-baseline.log`。

## 产物 SHA-256

以 `SHA256SUMS.txt` 为准。根目录与示例 vault 的 `main.js`、`manifest.json`、`styles.css` 已逐字节比较一致；交付目录复制件另经 `sha256sum -c` 核验。

## 环境边界

本沙箱没有可执行的 Obsidian 桌面应用及原隔离 vault，未进行 v0.4.14 实机启动、真实窗口矩阵、像素宽度、焦点环或明暗截图验证。以上测试是真实 DOM/视图/仓库自动化与补丁/bundle 独立复验，不替代测试工程师和 UI 设计师在 Obsidian 1.15.x 中的定点复验与最终签字。

C6 领域交接时的历史 SHA、77 文件/764 项结果和首次浅克隆处理记录保留在 `提交SHA记录-C6-domain.md`；本记录只把最终 HEAD 的 79 文件/776 项作为 v0.4.14 最终结果，不改写历史。
