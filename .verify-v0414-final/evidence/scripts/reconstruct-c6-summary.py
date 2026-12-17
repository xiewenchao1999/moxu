#!/usr/bin/env python3
"""从 CDP 原始 JSONL 重建 v2 案例摘要；不修改原始日志。哈希结果以执行时 stdout/文件快照为辅。"""
import json, pathlib, re, hashlib, datetime
ROOT=pathlib.Path('/tmp/moxu-v0414-final')
EV=ROOT/'evidence/runtime'
logs=[EV/'cdp-c6-i5-v2.jsonl', EV/'cdp-i5-redraw.jsonl']

def value(entry):
    r=entry.get('result',{}).get('result',{})
    return r.get('value')

events=[]
for log in logs:
    for n,line in enumerate(log.read_text(errors='replace').splitlines(),1):
        try:o=json.loads(line)
        except:continue
        o['_line']=n;o['_file']=log.name;events.append(o)

# 每个 install injection 开启一个失败案例；read focus/modal/calls 按顺序归入。
cases=[];cur=None
for o in events:
    lab=o.get('label','')
    if lab.startswith('install injection '):
        if cur:cases.append(cur)
        cur={'config':json.loads(lab[len('install injection '):]),'source':[],'injectionLine':o['_line'],'log':o['_file']}
    if not cur:continue
    cur['source'].append({'line':o['_line'],'file':o['_file'],'label':lab})
    if lab=='read focus probe':cur.setdefault('focus',[]).append(value(o))
    elif lab=='modal failure':cur['modal']=value(o)
    elif lab=='calls':cur['calls']=value(o)
    elif lab=='process calls':cur['processCalls']=value(o)
    elif lab=='external path':cur['externalPath']=value(o)
if cur:cases.append(cur)

names=['C6-third-before-write','C6-failure-1','C6-failure-5','C6-third-after-write','C6-rollback-write-failure','C6-unknown-external-on-rollback','C6-readonly-third-preflight','I5-Esc','I5-X','I5-backdrop','I5-cancel','I5-redraw','I5-redraw-pass']
# 去掉 concurrent/badYaml 之间的无注入案例不影响：这里只有 install injection 的 13 个序列。
for i,c in enumerate(cases):
    c['sequence']=i+1
    c['name']=names[i] if i<len(names) else f'extra-{i+1}'
    modal=c.get('modal') or {}
    text=modal.get('text') or ''
    focus=c.get('focus') or []
    # 第一个 probe 是失败；后续是关闭。
    fp=focus[0] if focus else None
    cp=focus[1] if len(focus)>1 else None
    c['failureFocus']=(fp or {}).get('samples')
    c['closeFocus']=(cp or {}).get('samples')
    c['facts']={
        'modalExists':bool(modal.get('exists')),
        'rows':modal.get('rows'),
        'roleAlert':(modal.get('alert') or {}).get('role')=='alert',
        'ariaLive':(modal.get('alert') or {}).get('aria-live'),
        'selectionSize':(modal.get('selection') or {}).get('size'),
        'statusValue':(modal.get('selection') or {}).get('status'),
        'buttonOrder':[b.get('text') for b in modal.get('buttons',[])],
        'failureFocusValid':bool(c['failureFocus']) and len(c['failureFocus'])>=4 and all(s.get('tag') not in ('BODY','HTML') and s.get('insideModal') and s.get('connected') for s in c['failureFocus']),
        'closeFocusValid':not c['closeFocus'] or (len(c['closeFocus'])>=4 and all(s.get('tag') not in ('BODY','HTML') and s.get('connected') for s in c['closeFocus'])),
        'closeAnchor':[s.get('cls') for s in (c['closeFocus'] or [])],
        'pathShown':any(x.get('path') in text for x in (c.get('calls') or []) if x.get('call')==c['config'].get('failCall')),
        'rollbackWarning':'无法确认恢复' in text or '回滚失败' in text,
        'externalWarning':'无法确认的外部修改' in text,
        'updatedZeroNotice':'updated=0' in text,
        'text':text,
        'calls':c.get('calls'),
        'externalPath':c.get('externalPath'),
    }

out={'schema':'moxu-v0414-c6-i5-reconstructed-from-cdp/v1','generatedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'note':'由原始CDP JSONL重建，仅包含可从日志恢复的UI/调用事实；MD哈希见每轮独立vault-hash记录与报告，不从此JSON虚构。','cases':cases}
(EV/'C6-I5-reconstructed.json').write_text(json.dumps(out,ensure_ascii=False,indent=2))
for c in cases:
    f=c['facts']
    print(c['sequence'],c['name'],'rows',f['rows'],'alert',f['roleAlert'],'sel',f['selectionSize'],'focus',f['failureFocusValid'],'close',f['closeFocusValid'],'path',f['pathShown'],'rollbackWarn',f['rollbackWarning'],'externalWarn',f['externalWarning'])
print('cases',len(cases))
