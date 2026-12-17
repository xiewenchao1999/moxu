# moxu v0.4.14-domain 提交 SHA 记录

## 基线与分支

| 项 | 值 |
|---|---|
| 仓库 | `xiewenchao1999/moxu` |
| 本轮基线 | `45092138aa08d58da7da688e63cfeecf10213e71fb3e40c7de6b46f5eee6285a`（`v0.4.13-fix` HEAD） |
| 累计补丁起点 | `954e91cdc28c67aa315bab186a2b20b583d51678dd5b1b9c0ecf000f83222bd2`（v0.3.11） |
| 本轮分支 | `v0.4.14-domain` |
| 最终 HEAD | `77273d9fa797d33dfa8d0a5b368fbf284d598854a5d005083d3e955e9dca3ec8` |
| 最终 tree | `b7df9886e8cae1fad03e0921c9ed0042de11a8edcd0314154ec8aa6d7e39da4f` |
| 工作区 | 干净；当前分支 `v0.4.14-domain`，非 detached HEAD |
| 推送 | 未推送、未修改/合入 `main`、未 force push、未改写已交付历史 |
| `main` 指向 | `4ff6189d95bf390e9d99f1a6054618bb820c276681677986c7ebe8b0c2b28298`（本轮未改变） |

开始时沙箱为浅克隆，基线对象来自 v0.4.13 bundle。首次生成的完整 bundle 在独立 clone 时因 `main` 父历史缺失而报 “remote did not send all necessary objects”；已执行 `git fetch --unshallow origin main` 补齐对象（未推送、未改变 `main` 指向），重新生成 bundle 后 clone 通过。过程日志保留为 `evidence/logs/fetch-unshallow.log`，首次失败的 clone 日志已被复验成功结果覆盖，不在最终结论中隐瞒该过程。

本地 Git 作者沿用仓库既有设置 `traeagent <traeagent@users.noreply.github.com>`，未修改全局配置。

## 本轮提交

| 顺序 | 完整 SHA | 提交信息 |
|---|---|---|
| 1 | `77273d9fa797d33dfa8d0a5b368fbf284d598854a5d005083d3e955e9dca3ec8` | `fix(vault): 批量章节属性写入失败时回滚 V0413-C6-ATOMIC` |

## 最终改动文件

```text
example-vault/.obsidian/plugins/moxu-writing/main.js
main.js
main.ts
src/vault/repository.ts
tests/batch-atomic-fs.test.ts
tests/batch-atomic.test.ts
```

`manifest.json`、`package.json`、`package-lock.json`、`styles.css`、`src/ui/view.ts`、`src/ui/modals.ts` 均未修改。示例 vault 的 manifest/styles 与根目录原本一致，因此没有出现在提交文件列表。

## 补丁与 bundle 复验

在独立 worktree 的指定基线上执行 `git apply --check`、`git apply`，再 `git add -A && git write-tree`：

```text
changes.patch（954e91c..77273d9）:
  基线 954e91cdc28c67aa315bab186a2b20b583d51678dd5b1b9c0ecf000f83222bd2
  apply --check / apply 成功
  write-tree = b7df9886e8cae1fad03e0921c9ed0042de11a8edcd0314154ec8aa6d7e39da4f

v0.4.14-domain.patch（4509213..77273d9）:
  基线 45092138aa08d58da7da688e63cfeecf10213e71fb3e40c7de6b46f5eee6285a
  apply --check / apply 成功
  write-tree = b7df9886e8cae1fad03e0921c9ed0042de11a8edcd0314154ec8aa6d7e39da4f
```

`git bundle verify v0.4.14-domain.bundle` 通过；实际执行：

```text
git clone --branch v0.4.14-domain v0.4.14-domain.bundle <临时目录>
HEAD = 77273d9fa797d33dfa8d0a5b368fbf284d598854a5d005083d3e955e9dca3ec8
tree = b7df9886e8cae1fad03e0921c9ed0042de11a8edcd0314154ec8aa6d7e39da4f
branch = v0.4.14-domain
shallow = false
status = clean
```

日志：`evidence/logs/bundle.log`、`bundle-verify.log`、`bundle-clone.log`、`patch-apply.log`。

## 测试与构建

```text
默认并行 npm test 连续 5 次通过：77 files / 764 tests passed
串行单 fork：77 files / 764 tests passed
npx tsc --noEmit：通过
npm run build：通过（tsc --noEmit + production esbuild）
提交后再次 npm run build：main.js SHA-256 不变，git status 干净
```

最终日志：

```text
evidence/logs/final-default-1.log … final-default-5.log
evidence/logs/final-serial.log
evidence/logs/final-tsc.log
evidence/logs/final-build.log
evidence/logs/final-build-after-commit.log
```

## v0.4.13 基线反证

在纯净 `4509213` worktree 中仅加入最终的 `tests/batch-atomic.test.ts` 与 `tests/batch-atomic-fs.test.ts`，产品代码保持 v0.4.13：

```text
Test Files  2 failed (2)
Tests       12 failed | 2 passed (14)
```

失败包括同层第 3 个 `updateProperty` 目标、第 1/3/5 次写入失败、写后异常、回滚失败处理、坏 YAML、复杂字段、回滚前外部修改、重复提交、真实只读文件和真实文件系统回滚。两项通过为“快照后、提交前外部修改被旧版本/元数据预检发现”的既有冲突拦截，以及“成功路径只改变 status”；并非原子性反证失败（详细逐项以日志为准）。

日志：`evidence/baseline/v0413-final-new-atomic-tests.log`。早期反证 `v0413-new-atomic-tests.log` 对应同组测试的稍早草稿，仅作过程留痕，最终结论以 `v0413-final-new-atomic-tests.log` 为准。

## 产物 SHA-256

见 `SHA256SUMS.txt`。根目录与示例 vault 插件目录的 `main.js`、`manifest.json`、`styles.css` 均一致；交付目录复制件另由校验命令核对。

## 实机与范围边界

本环境未运行 Obsidian 桌面实例，不能宣称已完成真机 C6/I5 复验。自动化覆盖真实仓库转换、Node 字节读写与插件批量入口，但测试工程师仍需在 Obsidian 中用原第 3 次 `repo.updateProperty` 注入验证全库零差异。

**V0413-I5-FOCUS 未处理，留给插件开发后续任务。** 未修改焦点、alert 语义、按钮顺序/宽度或失败弹窗交互。
