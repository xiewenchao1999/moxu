# moxu v0.4.11 提交 SHA 记录

## 基线与分支

| 项 | 值 |
|---|---|
| 仓库 | `xiewenchao1999/moxu` |
| 本轮基线 | `a6102e7b52ca6654dde2d7eab200b3ac422ddeb8f65f0da2bb09ca11c906ae14`（`v0.4.10-fix`） |
| 累计补丁起点 | `954e91cdc28c67aa315bab186a2b20b583d51678dd5b1b9c0ecf000f83222bd2`（v0.3.11） |
| 本轮分支 | `v0.4.11-fix` |
| 最终 HEAD | `c8f15f0c8ccdc05f9a66ef591525d6a043b82271dbb191cbfef930cf253458bb` |
| 最终 tree | `36011cfa968c9327326f70a782be3262d266e76401b98826fc05031e02089177` |
| 工作区 | 干净；当前分支 `v0.4.11-fix`，非 detached HEAD |
| 推送 | 未推送、未修改/合入 `main`、未 force push、未改写已交付历史 |

开始时沙箱是浅克隆 `4ff6189`。从 v0.4.10 共享 bundle 取回 `v0.4.10-fix` 及历史，确认 `a6102e7` 与 `954e91c` 可用后创建本轮分支。打包复验阶段发现旧浅边界导致 `--all` bundle 完整克隆缺少父对象，已仅执行 `git fetch --unshallow origin main` 补齐历史；未推送、未改 main 指向。

## 本轮提交

| 顺序 | 完整 SHA | 提交信息 |
|---|---|---|
| 1 | `71e5a2152616ff42021dbe8237fa6ef9b9071290b49c09e70dcf293bc1130c6f` | `fix(ui): 恢复跨页来源导航的列表滚动现场 V0410-D01` |
| 2 | `5df078987355e2a784064f7aba984889b7aa1c60945c6a5213a5acadb06d554b` | `chore(release): 更新 v0.4.11 构建产物` |
| 3 | `c8f15f0c8ccdc05f9a66ef591525d6a043b82271dbb191cbfef930cf253458bb` | `fix(ui): 保证返回瞬间与后续采样的焦点连续` |

> 第 3 个提交只收紧最终 0ms 焦点连续性与对应测试采样；最终 5 次并行、串行、tsc 和 build 均对应该提交内容。

## 最终改动文件

```text
example-vault/.obsidian/plugins/moxu-writing/main.js
example-vault/.obsidian/plugins/moxu-writing/manifest.json
main.js
manifest.json
package-lock.json
package.json
src/ui/checks-ui.ts
src/ui/reference-ui.ts
src/ui/view.ts
tests/v0411-scroll-return.test.ts
```

`styles.css` 内容未改，因此不在增量提交文件列表中；交付目录仍提供与 v0.4.10 相同的最终 `styles.css`。

## 补丁与 bundle 复验

在独立临时 worktree 实际执行 `git apply --check`、`git apply`，再 `git add -A && git write-tree`：

```text
changes.patch（954e91c..c8f15f0）:
  基线 954e91c → apply 成功
  write-tree = 36011cfa968c9327326f70a782be3262d266e76401b98826fc05031e02089177

v0.4.11.patch（a6102e7..c8f15f0）:
  基线 a6102e7 → apply 成功
  write-tree = 36011cfa968c9327326f70a782be3262d266e76401b98826fc05031e02089177

HEAD:
  c8f15f0c8ccdc05f9a66ef591525d6a043b82271dbb191cbfef930cf253458bb
  tree = 36011cfa968c9327326f70a782be3262d266e76401b98826fc05031e02089177
```

`git bundle verify v0.4.11.bundle` 通过；实际从 bundle clone、切换 `v0.4.11-fix`，HEAD 为上述最终 SHA。

## 测试与构建

```text
最终代码默认并行 npm test 连续 5 次：75 files / 737 tests passed
最终代码串行单 fork：75 files / 737 tests passed
npx tsc --noEmit：通过
npm run build：通过（tsc --noEmit + production esbuild）
```

日志：

- `evidence/logs/release-default-1.log` … `release-default-5.log`
- `evidence/logs/release-serial.log`
- `evidence/logs/release-tsc.log`
- `evidence/logs/release-build.log`

此前中间实现的 `default-*`、`final-default-*` 日志也保留，用于区分迭代过程；验收以 `release-*` 为准。

## 实机边界

本轮未运行真实 Obsidian 桌面实例。新增 9 个真实 DOM/控制器回归在 v0.4.10 基线上失败、在修复后通过；真实宿主的 V0410-D01 关闭与 L6/L12/L14 签署仍需测试工程师复验，不能用本记录替代。
