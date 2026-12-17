#!/usr/bin/env python3
import json,pathlib,collections
EV=pathlib.Path('/tmp/moxu-v0414-final/evidence/runtime')
OUT=pathlib.Path('/tmp/moxu-v0414-final/output')
d=json.loads((EV/'assertion169-v0414.json').read_text())
rows=d['rows']
labels={
 'CARRY_HISTORICAL_STATUS':'沿用历史状态/未新增整项证据',
 'CLOSED_TEST_PASS_REQ_R_PENDING':'指定实测关闭，待需求最终R',
 'CLOSED_TEST_PASS_UI_SIGN_PENDING':'指定实测关闭，待UI签字',
 'D-R_ACCEPTED_UNVERIFIED_NOT_PASS':'D-R 已接受未验证，不是通过',
 'FAIL_KNOWN_P3_RESIDUE':'失败/已知偏差/P3验证债',
 'FAIL_NEW_P2':'本轮新确认P2',
 'FUNCTIONAL_R_PERFORMANCE_DEFERRED':'功能R；性能延期/未认证',
 'KNOWN_DEVIATION_LIMITED_EXEMPTION':'已知偏差/限定豁免',
 'PARTIAL_NEW_P2_SCOPE':'部分通过；范围P2开放',
 'R_SIGNED_CLOSED_WITH_L4':'需求R闭合（L4条件解除）',
 'R_SIGNED_HISTORICAL_LIMIT':'需求R（历史证据限定）',
 'R_SIGNED_WITH_LIMITS':'需求R（限定范围）',
 'SPECIFIED_PASS_OTHERS_DE_P3':'指定子项通过；其余P3/D-E',
 'SPECIFIED_PASS_RECOVERY_LIMIT':'指定通过；恢复子句有限制',
 'SPECIFIED_PASS_UI_SIGNED':'指定通过，UI已签',
 'SPECIFIED_PASS_UI_SIGN_PENDING':'指定实测完成，待UI判定',
}
def esc(s):return str(s or '').replace('|','\\|').replace('\n',' ')
text=['# moxu v0.4.14 断言覆盖表','',
 '生成时间：'+d['generatedAt'],'',
 '**169 条并非全部测试通过。** 本表保留 v0.4.12 原状态与 v0.4.13 去向；v0.4.14“最终处置”区分需求 R、指定实测、D-R、历史状态和新缺陷。R 不是全场景通过，UI 接受也不是测试通过。','',
 '```json',json.dumps(d['counts'],ensure_ascii=False,indent=2),'```','',
 '| ID | v0.4.12状态 | v0.4.13去向 | v0.4.14最终处置 | 证据、范围与限制 |','|---|---|---|---|---|']
for r in rows:
 text.append(f"| {r['id']} | {esc(r['v0412Status'])} | {esc(r['v0413'].get('v0413Disposition',''))} | {esc(labels.get(r['v0414Disposition'],r['v0414Disposition']))} | {esc(r['v0414Note'])}<br>证据：`{esc(r['evidence'])}` |")
(OUT/'断言覆盖表.md').write_text('\n'.join(text)+'\n')

core=[r for r in rows if r['core37']]
ct=['# M1–M3 37项收口表（v0.4.14）','',f"37 个核心 ID 与 v0.4.12 集合一致。计数只表示本轮台账去向，**不等于 37 项全部关闭**。",'',
 '```json',json.dumps(d['core37']['counts'],ensure_ascii=False,indent=2),'```','',
 '| ID | v0.4.12状态 | v0.4.14结论 | 证据/限制 |','|---|---|---|---|']
for r in core:ct.append(f"| {r['id']} | {esc(r['v0412Status'])} | {esc(labels.get(r['v0414Disposition'],r['v0414Disposition']))} | {esc(r['v0414Note'])} |")
ct += ['', '## M1–M8 模块结论','',
 '| 模块 | 结论 |','|---|---|',
 '| M1 引用/检索/列表 | D04 普通人物与来源章契约、D03-C 灯塔 R52 往返通过；L4/L6/L12/L14/L18 按限定 R；其他实体×原因、所有筛选与返回形态仍 D-R/P3。B2/G3 的 CTA 光标反例开放 P2。 |',
 '| M2 复核/回执/字段 | L23 随 L4 解除条件；I3 四种关闭/继续编辑/放弃不恢复通过，未伪造未放弃重开；C8 密度范围 P2；复核/清除历史 R 与当前自动化承接。 |',
 '| M3 扫描/连续性/忽略 | L44/L47/L49/L53 故障包与定向 38 项通过，L52/L54 历史 R；当前架构“计算下一批 I/O 失败”N/A；忽略生命周期未在本轮重新全跑。 |',
 '| M4 边界/主链/持久化 | 无新增数据库/网络/AI/导出路径；C6 不写 data.json；成功批量只改预期 status；FR26→27→28 未独立新巡游，沿用已签 L9/L14 与定向回归。 |',
 '| M5 键盘/焦点/Modal | I5 原 5 章失败/关闭/重绘焦点通过；B2/G3 编辑器焦点 P2；I5 长列表错误区/按钮可达性 P2；完整 Tab、所有 Modal、焦点环与读屏仍待 UI/残留。 |',
 '| M6 92项D类 | 43 D-R 仍是未验证残留；49 D-E 是历史总数而非当前开放数；C6/I5 指定关闭，B2/G3/C8 有新反例，A4/C9/I3/K2/K5 只关闭指定代表或转 UI P3，其余不得涂抹。 |',
 '| M7 构建/性能/数据安全 | npm ci、tsc、build、5×79/776 并行与串行通过；patch/bundle/tree/SHA 通过；C6 P1 关闭。L56 性能未认证并延期，不能写性能通过。 |',
 '| M8 视觉/响应式/窗口 | 本轮真实初始/最大/半屏/1/4 与明暗五页代表、K2/K5 断点、C8 规划行已测；C8 四页范围 P2、长列表布局 P2；D04 窄宽/S2、完整侧栏/写作/六主题/F11/2560/280–315 等仍为环境或覆盖残留，UI 最终验收不通过。 |']
(OUT/'M1-M3-37项收口表.md').write_text('\n'.join(ct)+'\n')

cum=['# moxu v0.4.14 累计收口表','',
 '- 169 个互斥 ID 不变；v0.4.12/v0.4.13 历史状态不改写。',
 '- 需求 R 以《需求R签署-v0.4.14.md》为准；本表不代签需求或 UI。',
 '- 43 项 D-R 是“已接受的未验证残留”，不是通过；49 项 D-E 是历史分类总数，不是最终仍未关闭数。',
 '- 性能延期、环境矩阵、H2/H3 与 UI P3 不得计入测试全通过。','',
 '## 重点 ID','',
 '| ID | v0.4.14 最终去向 |','|---|---|']
focus=['C5','C6','I5','B2','G3','I3','K2','K5','C8','A4','C9','L4','L6','L9','L12','L14','L18','L23','L44','L47','L49','L52','L53','L54','L56','H2','H3']
by={r['id']:r for r in rows}
for i in focus:
 r=by[i];cum.append(f"| {i} | **{labels.get(r['v0414Disposition'])}**：{esc(r['v0414Note'])} |")
cum += ['', '### D04 / D03-C 专项（不是额外的169 ID）','',
 '| 专项 | 结论 |','|---|---|',
 '| D04 / C-chapter | 普通人物真机 `source=null/only=false/project`、T=7/V=1/L=1/remaining=0、R=5/返回焦点通过；显式来源章 C、活动章切换与三空态 6 项集成通过；无真实来源章按钮。 |',
 '| D03-C / C-batch | 灯塔 R=52、50→52 唯一、shown=100、顺序/360px 滚动/焦点往返、零 MD 差异；仅地点代表。 |']
cum += ['', '## 43 项 D-R（不得改写为通过）','', '、'.join(d['D_R43']['ids']),'',
 '## D-E 49 项与本轮差集','',
 '历史 D-E：'+'、'.join(d['D_E49']['historicalIds']),'',
 '本轮重点变化：A4/C9 仅指定代表；B2/G3/C8 出现新反例；C6 与原 I5 必关项实测关闭；I3/K2/K5 完成指定证据。其余 ID 仍按历史 UI 接受、具体 P3 或未验证分支处理，不能用“81+11”旧分类替代本轮差集。','',
 '## 性能统一口径','',
 'v0.4.14 只签 L56 功能安全、读取次数、分页零重读、扫描中输入与 MD 零写入；**60 万字、≤3s 全开、严格 ABAB、全部 Obsidian 主线程/编辑延迟和帧率均未认证，书面延期至 v0.5 或性能专项。** 未认证不等于已证实不达标；不得出现“性能认证通过”。']
(OUT/'累计收口表.md').write_text('\n'.join(cum)+'\n')
print('rendered',len(rows),'rows and',len(core),'core')
