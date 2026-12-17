#!/usr/bin/env python3
import json,pathlib,datetime,hashlib
EV=pathlib.Path('/tmp/moxu-v0414-final/evidence/runtime')
ledger=json.loads((EV/'assertion169-v0414.json').read_text())
final={
 'schema':'moxu-v0414-final-test-verdict/v1',
 'generatedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),
 'candidate':{
  'version':'0.4.14','branch':'v0.4.14-fix',
  'head':'1e913f24f9a5d010dc585dca3423b82ffb01090e851df91473a5141d6cb8ce13',
  'tree':'1e30815de0b7536ec289ef08d9e149afb673479f220dce803062db95e31d9b54',
  'baselineV0413':'45092138aa08d58da7da688e63cfeecf10213e71fb3e40c7de6b46f5eee6285a',
  'baselineV0311':'954e91cdc28c67aa315bab186a2b20b583d51678dd5b1b9c0ecf000f83222bd2',
  'obsidian':'1.15.1','screen':[1364,1024],'display':':99',
  'mainJsSha256':'469224fe8339a6c48c3cb8ac8479159c31a7fd763fd76592b4a4100f1e72e129',
  'stylesSha256':'f7f3c691227d1d1430dc207f89190e93a6ae369014195f190cecec4ebd676545',
  'manifestSha256':'0bf562153ba0665dd4b2bacf60d06ce36f576179e08b811bbfc2a02aa0a1a676'
 },
 'P0':0,'P1':0,'P2':3,'P3':'itemized-not-single-count',
 'C6':{
  'status':'CLOSED_TEST_PASS_REQ_R_PENDING','p1Closed':True,
  'thirdBeforeWrite':'PASS_ZERO_MD_DIFF','firstAndFifth':'PASS_ZERO_MD_DIFF',
  'afterWriteException':'PASS_RESTORED','readonly':'PASS','badYaml':'PASS','concurrent':'PASS_CONFLICT_PRESERVED',
  'rollbackFailure':'DISCLOSED_NOT_FALSE_SUCCESS','unknownExternalModification':'PRESERVED_AND_DISCLOSED',
  'success':'ONLY_STATUS_EXPECTED_5_FILES','dataJson':'NO_NEW_KEY_PATHS',
  'evidence':['evidence/runtime/C6-I5-reconstructed.json','evidence/runtime/C6-cleanup-restoration.json']
 },
 'I5':{
  'originalFiveChapterRequiredItems':'CLOSED_PENDING_UI_VISUAL_SIGNOFF',
  'originalDefect':'V0413-I5-FOCUS','originalP2Closed':True,
  'failureModalSelectionAlertFocus':'PASS','closeEscXBackdropCancel':'PASS_FOCUS_APPLY_SELECTED',
  'asyncRedraw':'PASS','successPath':'PASS',
  'longList':'FAIL_NEW_P2_V0414_I5_LONGLIST_LAYOUT',
  'note':'不得写I5全场景通过；长列表是扩展样本中新确认的独立P2。'
 },
 'openP2':[
  {'id':'V0414-B2G3-CURSOR','title':'回到光标后可见Markdown编辑器不获焦','owner':'插件开发；测试/UI复验','evidence':'evidence/runtime/B2-G3-companion-real.json','minimumAction':'修复主区/侧栏Markdown叶子定位与focus，再测0/30/120/800ms和selection。'},
  {'id':'V0414-UI-C8-SCOPE','title':'密度只用于规划行且≤430隐藏整个控件，违反四页范围规范','owner':'插件开发；需求+UI先确认范围','evidence':'evidence/runtime/C8-A4-C9-real.json；设计验收-v0.4.14.md §2.5','minimumAction':'按签署规范统一四页密度与窄屏禁用态，或正式修改规范。'},
  {'id':'V0414-I5-LONGLIST-LAYOUT','title':'长批量失败时按钮超出Modal或错误区滚出视口，表格无独立滚动','owner':'插件开发；UI复核','evidence':'evidence/runtime/I5-longlist-geometry.json','minimumAction':'修正Modal表格作用域、高度/overflow、底部操作和错误定位；补9/20/50行几何。'}
 ],
 'D04':{'status':'SPECIFIED_CLOSED','ordinaryReal':'PASS','T':7,'V':1,'L':1,'remaining':0,'coverage':'3/3 complete after cleanup','R':5,'returnFocus':'PASS','sourceChapter':'6/6 integration contract; no real sourceChapterPath UI button','emptyStates':'AUTOMATION_PASS'},
 'D03C':{'status':'SPECIFIED_CLOSED_LOCATION_R52','R':52,'domBefore':50,'domAfter':52,'unique':52,'shown':100,'scroll':360,'orderAndFocus':'PASS','mdZeroDiff':True,'fixturesDeleted':51},
 'automation':{
  'npmCi':'PASS','tsc':'PASS','build':'PASS_MAIN_JS_BYTE_IDENTICAL',
  'defaultParallel':'5/5 PASS; 79 files / 776 tests each','serial':'PASS; 79/776',
  'targetedRSmoke':'38/38 PASS','d04Integration':'6/6 PASS',
  'patches':'BOTH_APPLIED_WRITE_TREE_MATCH','bundle':'VERIFY_AND_CLONE_PASS','sha256':'RELEASE_30_30_PASS'
 },
 'assertion169':{'total':169,'uniqueIds':169,'dispositionCounts':ledger['counts'],'D_R43':43,'D_E49Historical':49,'note':'不是169项全部通过；R/指定通过/UI接受/D-R/历史状态分列。'},
 'core37':{'total':37,'counts':ledger['core37']['counts'],'M1_M8':'见M1-M3-37项收口表.md'},
 'windowMatrix':{
  'validStateRows':46,'additionalBreakpointRows':16,'pageLevelOverflowRows':0,'screen':[1364,1024],
  'states':[{'state':'initial','outer':[1364,962],'view':[1320,884]},{'state':'maximized','outer':[1364,962],'view':[1320,884]},{'state':'half-left','outer':[682,962],'view':[638,884]},{'state':'quarter','outer':[682,512],'view':[638,435]}],
  'K2':'four bidirectional pairs executed; exact widths recorded; 360 pair 359/360',
  'uncovered':['OS Snap','F11 Fullscreen API','2560x1440','280-315 main panel','six-theme-full-page','complete-sidebar-writing-modal-popout-cartesian','D04 narrow/S2 representative','frame-by-frame flicker proof']
 },
 'performance':{'L56Functional':'R_WITH_LIMITS','certified':False,'deferred':True,'target':'v0.5或性能专项','items':['60万字','≤3s全开','严格ABAB','Obsidian主线程/编辑延迟','帧率'],'warning':'未认证不等于已证实不达标；不得写性能通过。'},
 'restoration':{'mdCount':18,'combinedSha256':'d6790cd82e356c3aaa537957e1b4b2dcc6350db26bae5a6a5fbcee13d4c93880','matchesOriginalExampleVaultByteForByte':True,'temporaryChaptersDeleted':True,'residualModals':0},
 'archiveAllowed':False,'designAcceptanceReady':False,'uiDesignVerdict':'NOT_PASS（设计验收-v0.4.14.md；需结合本轮新证据复核）',
 'remainingHardItems':[
  {'item':'三个开放P2','minimumAction':'修复并在v0.4.15复验B2/G3、C8、I5长列表。'},
  {'item':'G4 UI最终签字','owner':'UI设计师','minimumAction':'原5章焦点环/视觉、K2/K5、C8范围、长列表和新证据复核后重新出具通过或需调整。'},
  {'item':'G5环境矩阵','owner':'测试+UI','minimumAction':'补D04窄宽/S2代表；OS Snap/F11/2560/280–315/六主题/完整笛卡尔逐项书面接受或补测。'},
  {'item':'G6性能延期','owner':'需求+测试+团队助理','minimumAction':'登记owner、v0.5/专项、日期/计划、接受人；不得写成通过。'},
  {'item':'G7 169/37/D-R/D-E/P3','owner':'需求+UI+团队助理','minimumAction':'将机器台账与UI具体P3、43 D-R、H2/H3、K12/D7K13/F3/F-02和历史夹具残留逐项入账。'},
  {'item':'FR26→27→28与C10独立新巡游','owner':'测试','minimumAction':'本轮未单独重跑完整新巡游；若归档负责人不接受已签L9/L14与定向回归映射，补一次连续主链和共用写入端。'}
 ],
 'reports':['实机验证报告.md','缺陷清单.md','断言覆盖表.md','累计收口表.md','M1-M3-37项收口表.md','C6-I5关闭证据.md','B2-G3-I3-K2-K5-C8证据.md','最终结论.json'],
 'evidenceDir':'evidence'
}
path=pathlib.Path('/tmp/moxu-v0414-final/output/最终结论.json')
path.write_text(json.dumps(final,ensure_ascii=False,indent=2)+'\n')
print(json.dumps({k:final[k] for k in ['P0','P1','P2','archiveAllowed','designAcceptanceReady']},ensure_ascii=False))
