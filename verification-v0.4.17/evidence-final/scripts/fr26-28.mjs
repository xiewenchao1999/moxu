import { open, saveJson, shot, sleep, V_EXPR, realClick, setViewport } from './window-runtime.mjs';
import { mdSnapshot, mdDiff, dataSnapshot, dataDiff } from './vault-hash-v0415-format.mjs';

const c=await open();
const result={schema:'moxu-v0417-fr26-28/v1',startedAt:new Date().toISOString(),fr:{},c10:{},failures:[]};
const ev=c.ev;
const person='雾港/人物/林澈.md';
const change='雾港/变化/林澈决定查阅旧册.md';
const chapter='雾港/正文/第1章 雨夜归港.md';

async function prepare(tab='bible') {
  await ev(`(async()=>{
    const appRef=app,p=appRef.plugins.plugins['moxu-writing'];
    appRef.workspace.leftSplit?.collapse?.();appRef.workspace.rightSplit?.collapse?.();
    let leaf=appRef.workspace.getLeavesOfType('moxu-writing-view').find(l=>l.getRoot()===appRef.workspace.rootSplit&&l.view.contentEl.clientWidth>0);
    if(!leaf){leaf=appRef.workspace.getLeaf('tab');await leaf.setViewState({type:'moxu-writing-view',active:true});}
    await appRef.workspace.revealLeaf(leaf);
    const v=leaf.view;v.tab=${JSON.stringify(tab)};v.tabTouched=true;
    if(v.tab==='bible'){v.bibleSubview='cards';v.bibleKind='character';v.bibleFilter='林澈';v.selectedBiblePath=${JSON.stringify(person)};v.expandedEntityCards.add(${JSON.stringify(person)});}
    await p.reloadSnapshot(true);v.render();await new Promise(r=>setTimeout(r,600));return true;
  })()`,'prepare main view');
}

try {
  await setViewport(c,1400,1000);await prepare('bible');
  result.before=mdSnapshot();result.beforeData=dataSnapshot();
  // FR-26：同一人物详情中的显式引用与复核行；变化检索执行“码头”。
  result.fr.fr26=await ev(`(async()=>{
    const v=${V_EXPR};const root=v.contentEl;
    const refs=[...root.querySelectorAll('.moxu-reference-entry')].map(e=>e.innerText.replace(/\\s+/g,' ').trim()).slice(0,10);
    const review=root.querySelector('.moxu-review-row[data-review-kind="entity-state"]');
    v.tab='threads';v.threadSubview='changes';v.changeQuery='码头';v.render();await new Promise(r=>setTimeout(r,350));
    const cards=[...v.contentEl.querySelectorAll('.moxu-change-card,.moxu-change')].map(e=>e.innerText.replace(/\\s+/g,' ').trim().slice(0,300));
    return {referenceCount:root.querySelectorAll('.moxu-reference-entry').length,references:refs,reviewPresent:!!review,reviewText:review?.innerText,changeQuery:v.changeQuery,changeCards:cards,body:v.contentEl.querySelector('.moxu-main')?.innerText.slice(0,1500)};
  })()`,'FR26 references and change search');
  result.fr.fr26.pass=result.fr.fr26.reviewPresent&&result.fr.fr26.changeCards.some(t=>t.includes('林澈决定查阅旧册')&&t.includes('码头'));
  if(!result.fr.fr26.pass)result.failures.push('FR26 引用/变化检索主链未达预期');
  await shot(c,'fr26-change-search');

  // FR-27：回到人物详情，真实点击“标记已复核”并确认。
  await prepare('bible');
  const reviewButton=`(()=>{const v=${V_EXPR};return [...v.contentEl.querySelectorAll('.moxu-review-row[data-review-kind="entity-state"] .moxu-review-button')].find(b=>b.getBoundingClientRect().width>0)})()`;
  const beforeReview=await ev(`!!(${reviewButton})`);
  if(!beforeReview)throw new Error('找不到人物 state 复核按钮');
  await realClick(c,reviewButton,'FR27 标记已复核');await c.waitFor(`document.querySelector('.moxu-review-modal')`,10000);
  result.fr.fr27Modal=await ev(`(()=>{const m=document.querySelector('.moxu-review-modal');return {title:m.querySelector('.modal-title')?.textContent,text:m.innerText,buttons:[...m.querySelectorAll('button')].map(b=>b.textContent.trim())}})()`);
  await realClick(c,`[...document.querySelectorAll('.moxu-review-modal button')].find(b=>b.textContent.includes('确认已复核'))`,'FR27 确认');
  await c.waitFor(`!document.querySelector('.moxu-review-modal')`,10000);await sleep(900);
  result.fr.fr27=await ev(`(()=>{const p=app.plugins.plugins['moxu-writing'];const project=p.currentProject.path;const items=p.reviewReceiptData[project]?.items??{};const entry=Object.entries(items).find(([k,v])=>k.includes(${JSON.stringify(person)})||JSON.stringify(v).includes('entity-state'));const row=document.querySelector('.moxu-review-row[data-review-kind="entity-state"]');return {project,receiptKeys:Object.keys(items),matched:entry?{key:entry[0],value:entry[1]}:null,rowText:row?.innerText.replace(/\\s+/g,' ').trim(),notices:[...document.querySelectorAll('.notice')].map(n=>n.textContent)}})()`,'FR27 receipt');
  result.fr.fr27.pass=!!result.fr.fr27.matched&&result.fr.fr27.rowText?.includes('当前版本已复核');
  if(!result.fr.fr27.pass)result.failures.push('FR27 回执未保存或状态未更新');
  result.afterReview=mdSnapshot();result.fr.mdDiffAfterReview=mdDiff(result.before,result.afterReview);
  if(!result.fr.mdDiffAfterReview.zeroDiff)result.failures.push('FR27 修改了 MD');
  await shot(c,'fr27-current-receipt');

  // FR-28：进入线索核对，完整扫描；当前章提及继续分批。
  await ev(`(async()=>{const v=${V_EXPR};v.tab='threads';v.threadSubview='checks';v.render();await new Promise(r=>setTimeout(r,400));const b=[...v.contentEl.querySelectorAll('.moxu-scan-actions button')].find(b=>/重新扫描|开始扫描/.test(b.textContent));if(b)b.click();return !!b})()`,'FR28 start scan');
  await c.waitFor(`(()=>{const v=${V_EXPR};const s=v.checks?.session;return s&&!v.checks.scanning&&['complete','partial'].includes(s.coverage?.status)})()`,30000);
  await sleep(700);
  result.fr.fr28Scan=await ev(`(()=>{const v=${V_EXPR};const s=v.checks.session;return {coverage:s?.coverage,countLine:[...v.contentEl.querySelectorAll('.moxu-checks-count-line')].map(x=>x.textContent),text:v.contentEl.querySelector('.moxu-main')?.innerText.slice(0,3000)}})()`);
  // 切换到当前章/提及筛选（沿用现有控件状态 API，不虚构点击路径）。
  result.fr.fr28=await ev(`(async()=>{
    const v=${V_EXPR};const before=v.checks?.session?.coverage;
    const buttons=[...v.contentEl.querySelectorAll('button')].filter(b=>b.getBoundingClientRect().width>0);
    const mentionSection=[...v.contentEl.querySelectorAll('.moxu-checks-section')].find(s=>s.querySelector('summary')?.textContent.includes('提及'));
    if(mentionSection)mentionSection.querySelector('summary')?.click();
    await new Promise(r=>setTimeout(r,300));
    return {scanComplete:['complete','partial'].includes(before?.status),coverage:before,mentionSection:mentionSection?.innerText.slice(0,1600),hasContinue:buttons.some(b=>/继续显示|加载更多/.test(b.textContent))};
  })()`,'FR28 current chapter results');
  result.fr.fr28.pass=result.fr.fr28.scanComplete&&!!result.fr.fr28.mentionSection;
  if(!result.fr.fr28.pass)result.failures.push('FR28 扫描/提及结果未达预期');
  result.afterFr=mdSnapshot();result.fr.mdDiff=mdDiff(result.before,result.afterFr);
  if(!result.fr.mdDiff.zeroDiff)result.failures.push('FR26/28 主链修改 MD');
  await shot(c,'fr28-scan-current');

  result.c10={skipped:"SEPARATE_C10_RUN"};
  result.passed=result.failures.length===0;
} catch(e) {result.error=String(e.stack||e);result.passed=false;result.failures.push(result.error);await shot(c,'mainchain-ERROR');}
finally {
  try {
    result.final=mdSnapshot();result.finalDiffFromOriginal=mdDiff(result.before,result.final);
    const p=app.plugins.plugins['moxu-writing'];const project=p.currentProject.path;
    const beforeItems=p.reviewReceiptData[project]?.items??{};
    result.fr.reviewKeysBeforeCleanup=Object.keys(beforeItems);
    const targets=Object.keys(beforeItems).filter(key=>key.includes('雾港/人物/林澈.md')||JSON.stringify(beforeItems[key]).includes('entity-state'));
    result.fr.reviewCleanupTargets=targets;
    await p.pluginData.update(draft=>{
      const items=draft.reviewReceipts?.[project]?.items;
      if(items) for(const key of targets) delete items[key];
      return draft.reviewReceipts;
    });
    p.reviewReceiptData=await p.reviewReceipts.load();
    result.fr.reviewCleaned=targets.every(key=>!p.reviewReceiptData[project]?.items?.[key]);
  } catch(e){result.cleanupError=String(e.stack||e);}
  result.finishedAt=new Date().toISOString();await saveJson('fr26-28-real.json',result);
  console.log(JSON.stringify({passed:result.passed,failures:result.failures,error:result.error,fr26:result.fr.fr26&&{pass:result.fr.fr26.pass,refs:result.fr.fr26.referenceCount,cards:result.fr.fr26.changeCards},fr27:result.fr.fr27&&{pass:result.fr.fr27.pass,matched:!!result.fr.fr27.matched,row:result.fr.fr27.rowText},fr28:result.fr.fr28&&{pass:result.fr.fr28.pass,coverage:result.fr.fr28.coverage?.status},c10:{pass:result.c10.pass,orders:result.c10.orders,diff:result.c10.diff?.changed},md:result.fr.mdDiff?.zeroDiff,finalDiff:result.finalDiffFromOriginal&&{changed:result.finalDiffFromOriginal.changed,added:result.finalDiffFromOriginal.added,missing:result.finalDiffFromOriginal.missing}},null,2));
  c.close();
}
