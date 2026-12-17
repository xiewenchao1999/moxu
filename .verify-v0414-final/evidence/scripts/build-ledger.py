#!/usr/bin/env python3
import json,re,pathlib,collections,datetime,hashlib
BASE=pathlib.Path('/trae/shared/agv2_66ee9636ad1d683be58f5692a396b735129f688b/moxu-req-v2')
V12=json.loads((BASE/'build-v0.4.12/evidence/measurements/assertion169-v0412.json').read_text())
V13_TEXT=(BASE/'build-v0.4.13/断言覆盖表.md').read_text()
V13={m.group(1):{'v0413Status':m.group(2),'v0413Disposition':m.group(3),'v0413Note':m.group(4)} for m in re.finditer(r'^\| ([A-Z]+\d+) \| ([^|]+) \| ([^|]+) \| (.*?) \|$',V13_TEXT,re.M)}
R=set('L4 L6 L9 L12 L14 L18 L23 L44 L47 L49 L53 L52 L54'.split())
CORE37=set('L9 L10 L11 L12 L13 L14 L15 L16 L17 L18 L19 L20 L21 L22 L23 L24 L30 L31 L32 L33 L35 L38 L39 L40 L41 L44 L45 L46 L48 L49 L50 L51 L52 L53 L54 L55 L56'.split())
DR=set('A6 A7 A12 B3 B4 B5 B6 B7 B9 C1 C2 C3 C4 C11 D1 D3 D5 D6 E1 E2 E5 E6 E10 E14 F1 F2 F4 F7 F9 F10 F11 G4 G5 G6 G7 I2 I6 I8 I9 J2 J3 J4 J5'.split())
assert len(DR)==43
SPECIAL={
 'C6':('CLOSED_TEST_PASS_REQ_R_PENDING','P1 V0413-C6-ATOMIC：真实Obsidian第1/3/5次、写后异常、只读、坏YAML、并发均按事务语义出证；完整回滚零MD差异，回滚失败/外部修改明确未恢复。需求需作最终R确认。','evidence/runtime/C6-I5-reconstructed.json；C6-third-after-write截图；C6-readonly；C6-concurrent；C6-bad-yaml-real-repository；C6-cleanup-restoration.json'),
 'I5':('CLOSED_TEST_PASS_UI_SIGN_PENDING','P2 V0413-I5-FOCUS：5行/5选择/目标值/按钮顺序保持，role=alert+assertive，失败与Esc/X/遮罩/取消/异步重绘四时点有效；成功路径仅status。UI需确认焦点环/长列表。','evidence/runtime/C6-I5-reconstructed.json；I5-close-*截图；I5-redraw-pass-raw.json；I5-longlist-geometry.json'),
 'B2':('FAIL_NEW_P2','V0414-B2G3-CURSOR：写作伴侣真实点击“回到光标”后按钮仍持焦，可见Markdown editorHasFocus=false，0/30/120/800ms未回编辑器。非正文→打开正文→回到光标文案与双向切换本身通过。','evidence/runtime/B2-G3-companion-real.json；B2-G3-companion-1.png'),
 'G3':('FAIL_NEW_P2','与B2同一“回到光标”反例；非正文/正文CTA切换通过，主区与侧栏均需修复后复测，不整项关闭。','evidence/runtime/B2-G3-companion-real.json；B2-G3-real.json'),
 'I3':('SPECIFIED_PASS_RECOVERY_LIMIT','真实Obsidian脏属性表单X/遮罩/取消/Esc均出确认条；继续编辑保留，放弃关闭后无恢复，MD零写入。未构造“未放弃却关闭后重开”的正常用户路径，该恢复子句由既有集成机制承接/待UI界定。','evidence/runtime/B2-G3-I3-real.json；I3-*.png；tests/draft-guard.test.ts'),
 'C8':('PARTIAL_NEW_P2_SCOPE','规划行实测32/44/56与三页往返保持、MD零写入；但UI已确认密度只作用规划，设定/线索/作品及≤430入口未满足签署范围。V0414-UI-C8-SCOPE P2开放。','evidence/runtime/C8-A4-C9-real.json；设计验收-v0.4.14.md §2.5'),
 'K2':('SPECIFIED_PASS_UI_SIGN_PENDING','真实主面板四组双向700↔701/560↔561/430↔431/360↔361均到达（360组实测359/360），S1/S2同宽638且结构一致；430/431与360/361结构未变是当前CSS事实，非未执行。','evidence/runtime/K2-K5-exact.json；window-k2-k5.json'),
 'K5':('SPECIFIED_PASS_UI_SIGN_PENDING','五档真实面板宽、标签/图标/计数display、aria-label/title已记录；≥701全标签、561–700非活动仅图标、431–560图标+标签、361–430两字、≤360无图标。真实无障碍树/视觉裁剪仍由UI验收。','evidence/runtime/K2-K5-exact.json'),
 'A4':('SPECIFIED_PASS_OTHERS_DE_P3','规划卷筛选+详情+180px滚动跨页保持；线索伏笔/变化筛选与子视图往返通过；设定既有D03/D04子项继续。其他规划行内/右详情、设定搜索、完整密度与部分线索形态未覆盖，按UI P3清单。','evidence/runtime/A4-C9-plan-first.json；A4-C9-threads.json；D04-real-clean3.json；设计验收-v0.4.14.md §2.6'),
 'C9':('SPECIFIED_PASS_OTHERS_DE_P3','规划代表与伏笔看板/列表、变化筛选往返通过；伏笔内容不足无非零滚动，滚动子项N/A。设定cards R52/人物返回通过；出场表、规划其他详情、看板选中/反向切换等仍为UI P3。','evidence/runtime/D03-C-location-R52-v0414.json；A4-C9-threads.json'),
 'D04':('R_SPECIFIED_CLOSED','普通人物真实入口source=null/only=false/project/chapter空/仅实体chip；干净3章T=7/V=1/L=1/remaining=0，R=5与返回焦点保持。显式来源章C、活动章切换和三空态6项集成通过；无真实sourceChapterPath按钮。','evidence/runtime/D04-real-clean3.json；d04-integration.json（6/6）'),
 'D03-C':('R_SPECIFIED_CLOSED','地点灯塔R=52、50→52唯一记录、shown=100、chapter/location、顺序/360px滚动/入口焦点往返、MD零差异；51临时章已删除恢复。其他非人物类型不穷举。','evidence/runtime/D03-C-location-R52-v0414.json'),
 'L4':('R_SIGNED_WITH_LIMITS','需求R已签八类有限动作；v0.4.14复用v0.4.13分组哈希与历史回链/忽略证据，本轮D04/D03/C6只读/失败路径另证。不是所有筛选/实体/组合。','需求R签署-v0.4.14.md §2；build-v0.4.13/L4动作矩阵.md'),
 'L6':('R_SIGNED_WITH_LIMITS','同session/order stale原位保留、三条返回与order-invalid历史证据有效；新结果/顺序变化不得套旧滚动。本轮D04/D03返回另证。','需求R签署-v0.4.14.md L6；build-v0.4.13/L6-sameSessionAndOrder.md'),
 'L9':('R_SIGNED_WITH_LIMITS','写作人物展开→同一实体引用区与无新增面板已签；非人物写作入口未穷举。','需求R签署-v0.4.14.md L9'),
 'L12':('R_SIGNED_WITH_LIMITS','D04/C-chapter指定范围与C-batch灯塔R52已签；别名/R历史映射，其他实体×reason仍D-R。','需求R签署-v0.4.14.md L12；D03证据'),
 'L14':('R_SIGNED_WITH_LIMITS','历史正文链接、原笔记/来源章、编辑取消和字段动作映射；共享打开/返回若变更需回归。','需求R签署-v0.4.14.md L14'),
 'L18':('R_SIGNED_WITH_LIMITS','人物001 18组合/R700历史+地点52；同步索引下异步窗口N/A，其他组合D-R。','需求R签署-v0.4.14.md L18'),
 'L23':('R_SIGNED_CLOSED_WITH_L4','L4条件已由需求解除；诊断/打开/零写入历史R继续。','需求R签署-v0.4.14.md L23'),
 'L44':('R_SIGNED_WITH_LIMITS','53断言/2 runs；渲染计算下一批I/O失败N/A（MAX_SAFE_INTEGER、无after），规则/章节失败与重试通过。','build-v0.4.13/evidence/runtime/controller-failures.json；当前全量测试'),
 'L47':('R_SIGNED_WITH_LIMITS','27断言；N=4/done1/4/failed2/pending1/未知总数/current complete≠project complete。','同上'),
 'L49':('R_SIGNED_WITH_LIMITS','46断言/2组；真实workspace A→B→C，迟到success/reject不回填，全作品选择保持。','同上'),
 'L52':('R_SIGNED_HISTORICAL_LIMIT','历史200章停止/继续/重试R有效，当前取消/代次自动化保持；v0.4.14未重做200章实机。','需求R签署-v0.4.14.md L52'),
 'L53':('R_SIGNED_WITH_LIMITS','27断言原子替换+历史输入/手动重扫；旧行0、scannedAt/context更新。','controller-failures.json；v0411-L53-input-manual-rescan.json'),
 'L54':('R_SIGNED_HISTORICAL_LIMIT','第199/200章旧缺位置与loadedChapters=0恢复历史R有效；当前分页/恢复自动化保持。','需求R签署-v0.4.14.md L54'),
 'L56':('FUNCTIONAL_R_PERFORMANCE_DEFERRED','功能读取/分页零重读/输入/MD零写入R；60万字≤3s全开、ABAB、主线程/帧率未认证并延期v0.5/性能专项。','需求R签署-v0.4.14.md §2.1/2.2；不得写性能通过'),
 'H2':('FAIL_KNOWN_P3_RESIDUE','footer反例修复与已测对比度保留；整条因20处抽样/混合背景/旧组件审计不足不通过。','设计验收-v0.4.14.md §4 H2'),
 'H3':('KNOWN_DEVIATION_LIMITED_EXEMPTION','仅主区页签装饰计数豁免；侧栏/线索/引用/覆盖等信息性faint不自动豁免。','设计验收-v0.4.14.md §4 H3'),
 'C5':('SPECIFIED_PASS_UI_SIGNED','筛选5行禁拖、dragStarts=0、批量范围正确；UI指定样本可签。','build-v0.4.13/C5-C6-I5证据.md；设计验收-v0.4.14.md §0.1'),
}
rows=[]
for old in V12['rows']:
    i=old['id'];v13=V13.get(i,{})
    final,note,ev=SPECIAL.get(i,('CARRY_HISTORICAL_STATUS',v13.get('v0413Note','沿用v0.4.12/v0.4.13历史状态；本轮无足以整项升级的新证据。'),'build-v0.4.13/断言覆盖表.md；build-v0.4.12/evidence/measurements/assertion169-v0412.json'))
    if i in DR and i not in SPECIAL: final='D-R_ACCEPTED_UNVERIFIED_NOT_PASS'
    rows.append({'id':i,'v0412Status':old['status'],'v0412Note':old['note'],'v0413':v13,'v0414Disposition':final,'v0414Note':note,'evidence':ev,'core37':i in CORE37,'D-R43':i in DR})
counts=collections.Counter(r['v0414Disposition'] for r in rows)
core=[r for r in rows if r['core37']]
assert len(rows)==169 and len({r['id'] for r in rows})==169 and len(core)==37
# D-E差集：历史49，列出本轮有指定新证据/新反例的ID；其他仍D-E/UI历史接受。
de=[r['id'] for r in rows if r['v0412Status']=='D-E']
de_touched=[i for i in ['A4','B2','C5','C6','C8','C9','G3','I3','I5','K2','K5']]
out={'schema':'moxu-v0414-assertion169-final/v1','generatedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'total':169,'uniqueIds':169,'counts':dict(sorted(counts.items())),
 'note':'最终处置不是169项全部测试通过。R=限定需求签署；SPECIFIED_PASS=指定样本；D-R=已接受未验证残留；CARRY_HISTORICAL_STATUS须结合v0.4.12原状态与UI/需求接受，不得解释为通过。',
 'D_R43':{'ids':sorted(DR,key=lambda x:(x[0],int(x[1:]))),'count':43,'status':'accepted-unverified-not-pass'},
 'D_E49':{'historicalIds':de,'touchedThisRound':de_touched,'remainingNote':'49是历史分类总数，不是最终未关闭数；A4/C9仅指定子项，B2/G3/C8有新反例，C6/I5测试关闭，其余按UI逐项P3或D-E。'},
 'core37':{'total':37,'counts':dict(collections.Counter(r['v0414Disposition'] for r in core)),'ids':sorted(CORE37,key=lambda x:int(x[1:]))},
 'rows':rows}
path=pathlib.Path('/tmp/moxu-v0414-final/evidence/runtime/assertion169-v0414.json')
path.write_text(json.dumps(out,ensure_ascii=False,indent=2))
print(json.dumps({'counts':out['counts'],'core37':out['core37']['counts'],'D_R':len(DR),'D_E':len(de)},ensure_ascii=False,indent=2))
