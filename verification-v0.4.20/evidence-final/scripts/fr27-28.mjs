// FR27/28 定点补跑：宽窗口、真实复核按钮；成功后精确清理本测试回执。
import { connect, saveJson, sleep, V_EXPR } from "./cdp.mjs";
import { mdSnapshot, mdDiff } from "./vault-hash-v0415-format.mjs";
const c=await connect();const out={startedAt:new Date().toISOString(),failures:[]};
const person='雾港/人物/林澈.md';const project='雾港/雾港.md';
try{
 await c.send('Emulation.clearDeviceMetricsOverride');await sleep(400);
 await c.send('Emulation.setDeviceMetricsOverride',{width:1400,height:1000,deviceScaleFactor:1,mobile:false});await sleep(600);
 await c.eval(`(async()=>{app.workspace.leftSplit?.collapse?.();app.workspace.rightSplit?.collapse?.();const p=app.plugins.plugins['moxu-writing'];await p.reloadSnapshot(true);let leaf=app.workspace.getLeavesOfType('moxu-writing-view').find(l=>l.getRoot()===app.workspace.rootSplit&&l.view.contentEl.clientWidth>100);if(!leaf){leaf=app.workspace.getLeaf('tab');await leaf.setViewState({type:'moxu-writing-view',active:true});}await app.workspace.revealLeaf(leaf);const v=leaf.view;v.tab='bible';v.bibleSubview='cards';v.bibleKind='character';v.bibleFilter='林澈';v.selectedBiblePath=${JSON.stringify(person)};v.render();await new Promise(r=>setTimeout(r,500));return true})()`,"准备人物");
 out.before=mdSnapshot();
 const expr=`(()=>{const v=${V_EXPR};return [...v.contentEl.querySelectorAll('.moxu-review-row[data-review-kind="entity-state"] .moxu-review-button')].find(b=>b.getBoundingClientRect().width>0)})()`;
 const point=await c.eval(`(()=>{const b=(${expr});if(!b)return null;b.scrollIntoView({block:'center'});const r=b.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2,h=document.elementFromPoint(x,y);return{x,y,w:r.width,h:r.height,hit:h?.tagName+'.'+String(h?.className),text:b.textContent}})()`,"定位 FR27 按钮");
 out.point=point;
 if(!point)throw new Error("无 FR27 按钮");
 await c.send("Input.dispatchMouseEvent",{type:"mouseMoved",x:point.x,y:point.y});await c.send("Input.dispatchMouseEvent",{type:"mousePressed",x:point.x,y:point.y,button:"left",buttons:1,clickCount:1});await c.send("Input.dispatchMouseEvent",{type:"mouseReleased",x:point.x,y:point.y,button:"left",buttons:0,clickCount:1});
 await sleep(800);
 out.modalAfterClick=await c.eval(`(()=>{const m=document.querySelector('.moxu-review-modal');return {exists:!!m,title:m?.querySelector('.modal-title')?.textContent,text:m?.innerText,buttons:[...(m?.querySelectorAll('button')??[])].map(b=>b.textContent.trim()),allModals:[...document.querySelectorAll('.modal-title')].map(x=>x.textContent)}})()`,"FR27 点击后");
 if(!out.modalAfterClick.exists)throw new Error("FR27 确认框未打开");
 await c.click(`[...document.querySelectorAll('.moxu-review-modal button')].find(b=>b.textContent.includes('确认已复核'))`,"确认复核");
 await c.waitFor(`!document.querySelector('.moxu-review-modal')`,10000);await sleep(800);
 out.receipt=await c.eval(`(()=>{const p=app.plugins.plugins['moxu-writing'];const items=p.reviewReceiptData[${JSON.stringify(project)}]?.items??{};const row=document.querySelector('.moxu-review-row[data-review-kind="entity-state"]');return {items,row:row?.innerText,notices:[...document.querySelectorAll('.notice')].map(n=>n.innerText)}})()`,"读取回执");
 out.fr27Pass=Object.keys(out.receipt.items).some(k=>k.includes('林澈')&&JSON.stringify(out.receipt.items[k]).includes('entity-state'))&&out.receipt.row.includes('当前版本已复核');
 if(!out.fr27Pass)out.failures.push("FR27 回执/状态未更新");
 out.afterReview=mdSnapshot();out.mdDiff=mdDiff(out.before,out.afterReview);
 // FR28 全作品扫描。
 await c.eval(`(()=>{const v=${V_EXPR};v.tab='threads';v.threadSubview='checks';v.render();return true})()`,"进入核对");
 await c.waitFor(`!!document.querySelector('.moxu-scan-actions button')`,15000);
 // 上一轮实体回链可能把范围设为“仅本章”；通过真实筛选按钮切到全作品，避免把1/3误判为3/3失败。
 const scope=await c.eval(`(()=>{const v=${V_EXPR};const b=[...v.contentEl.querySelectorAll('.moxu-checks-filters button')].find(b=>b.offsetParent&&b.textContent.trim()==='仅本章');if(b&&b.getAttribute('aria-pressed')==='true')b.click();return{clicked:!!b,onlyChapter:v.checks.onlyChapter,pressed:b?.getAttribute('aria-pressed')};})()`,"切换全作品范围");
 out.scopeToggle=scope;
 await c.waitFor(`(${V_EXPR})?.checks?.onlyChapter===false`,5000);
 await sleep(350);
 await c.eval(`(()=>{const b=[...document.querySelectorAll('.moxu-scan-actions button')].find(b=>/重新扫描|开始扫描/.test(b.textContent));b?.click();return !!b})()`,"开始扫描");
 await c.waitFor(`(()=>{const v=${V_EXPR};const s=v.checks?.session;return s&&!v.checks.scanning&&['complete','partial'].includes(s.coverage?.status)})()`,30000);
 await sleep(700);
 out.scan=await c.eval(`(()=>{const v=${V_EXPR};return {coverage:v.checks.session.coverage,counts:[...v.contentEl.querySelectorAll('.moxu-checks-count-line')].map(x=>x.textContent),mentions:[...v.contentEl.querySelectorAll('.moxu-mention-occurrence')].length}})()`,"FR28 扫描");
 out.fr28Pass=out.scan.coverage.status==='complete'&&out.scan.coverage.completed===3;
 if(!out.fr28Pass)out.failures.push("FR28 未完成 3/3");
 out.after=mdSnapshot();out.finalDiff=mdDiff(out.before,out.after);
 out.passed=out.fr27Pass&&out.fr28Pass&&out.finalDiff.zeroDiff;
}catch(e){out.error=String(e.stack||e);out.failures.push(out.error)}
finally{
 try{
  const cleanup=await c.eval(`(async()=>{const p=app.plugins.plugins['moxu-writing'];const project=${JSON.stringify(project)};const items=p.reviewReceiptData[project]?.items??{};const targets=Object.keys(items).filter(k=>k.includes('雾港/人物/林澈.md')||JSON.stringify(items[k]).includes('entity-state'));await p.pluginData.update(draft=>{const store=draft.reviewReceipts?.[project]?.items;if(store)for(const k of targets)delete store[k];return draft.reviewReceipts});p.reviewReceiptData=await p.reviewReceipts.load();return {targets,remaining:p.reviewReceiptData[project]?.items??{}}})()`,"清理 FR27 回执");
  out.cleanup=cleanup;
 }catch(e){out.cleanupError=String(e)}
 out.finishedAt=new Date().toISOString();saveJson("fr27-28-real.json",out);console.log(JSON.stringify({passed:out.passed,failures:out.failures,point:out.point,modal:out.modalAfterClick,fr27:out.fr27Pass,scan:out.scan,diff:out.finalDiff,cleanup:out.cleanup?.targets},null,2));c.close();
}
