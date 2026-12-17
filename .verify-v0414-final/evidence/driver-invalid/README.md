# 无效或受污染的测试驱动记录

这些文件只用于保留测试执行过程，不能作为产品通过/失败的唯一依据：

- `driver-aborted-initial.json`：状态序列化脚本在点击前出现未定义变量，首例中断。
- `driver-attempt-1-contaminated.json` / `C6-I5-real.json`：旧 Modal 未逐例清理、选择器与注入点不完整、部分布尔断言使用固定路径；其中的失败标记不直接等于产品缺陷。
- 有效结论以 `../runtime/C6-I5-reconstructed.json`、对应 CDP JSONL、焦点/弹窗原始返回值及 `C6-cleanup-restoration.json` 为准。
- 主 v2 JSON 曾被异步重绘补跑覆盖；未覆盖的首轮事实保留在上述文件、控制台日志与 `cdp-c6-i5-v2.jsonl`，重建脚本只提取可恢复字段，不虚构哈希。
- `K2-K5-361-extra.json` 误选 61px 侧栏叶子，已排除，不作 361 主面板证据。
