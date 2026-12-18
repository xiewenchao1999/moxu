import {open,saveJson,sleep,V_EXPR,realClick,key} from './moxu-runtime.mjs';
const c=await open();const out={schema:'moxu-v0415-i5-redraw-only/v1',startedAt:new Date().toISOString(),samples:[],failures:[]};const ev=c.ev;
try{
 // 使用真实5章失败弹窗；若当前无夹具，直接以现有 UI 无法构造时明确失败。
 out.hasModal=await ev(`!!document.querySelector('.moxu-batch-confirm-modal')`);
 if(!out.hasModal){
  // 建立5个只读布局夹具并通过真实批量 UI 打开，再注入失败。
  await ev(`(async()=>{for(let i=1;i<=5;i++){const p='雾港/正文/I5重绘临时0'+i+'.md';const text='---\\ntype: chapter\\ntitle: I5重绘临时0'+i+'\\norder: 920'+i+'\\nstatus: draft\\ncharacters: []\\n---\\n正文 '+i+'\\n';const f=app.vault.getAbstractFileByPath(p);if(f)await app.vault.modify(f,text);else await app.vault.create(p,text)}await app.plugins.plugins['moxu-writing'].reloadSnapshot(true);return true})()`);await sleep(600);
  await ev(`(()=>{const v=${V_EXPR};v.tab='plan';v.multiSelect=true;v.selectedPaths=new Set(app.plugins.plugins['moxu-writing'].snapshot.chapters.filter(c=>c.title.startsWith('I5重绘临时')).map(c=>c.path));v.batchStatusValue='final';v.render();const p=app.plugins.plugins['moxu-writing'];if(!p.__i5RedrawOriginal){p.__i5RedrawOriginal=p.batchUpdateChapters;p.batchUpdateChapters=async paths=>({updated:0,failed:[{path:paths[2],title:'03',reason:'I5重绘注入失败'}],rollbackFailures:[]})}return true})()`);
  await realClick(c,`(()=>{const v=${V_EXPR};return [...v.contentEl.querySelectorAll('.moxu-batch-apply')].find(b=>b.getBoundingClientRect().width>0)})()`,'apply');
  await c.waitFor(`document.querySelector('.moxu-batch-confirm-modal')`,10000);
  await realClick(c,`[...document.querySelectorAll('.moxu-batch-confirm-modal .modal-button-container button')].find(b=>b.textContent.trim()==='确认写入')`,'confirm');
  await c.waitFor(`document.querySelector('.moxu-batch-error')?.style.display!=='none'`,10000);await sleep(900);out.createdFixture=true;
 }
 // 真实取消。
 await realClick(c,`[...document.querySelectorAll('.moxu-batch-confirm-modal .modal-button-container button')].find(b=>b.textContent.trim()==='取消')`,'cancel');
 await c.waitFor(`!document.querySelector('.moxu-batch-confirm-modal')`,10000);await sleep(100);
 await ev(`(()=>{const v=${V_EXPR};v.render();return true})()`,'redraw 1');await sleep(250);
 await ev(`(()=>{const v=${V_EXPR};v.render();return true})()`,'redraw 2');
 const start=Date.now();
 for(const d of [0,30,120,800]){const wait=d-(Date.now()-start);if(wait>0)await sleep(wait);out.samples.push(await ev(`(()=>{const a=document.activeElement,r=a?.getBoundingClientRect();return {delay:${d},tag:a?.tagName,cls:typeof a?.className==='string'?a.className:'',text:(a?.textContent||'').trim().slice(0,100),connected:a?.isConnected,insideModal:!!a?.closest('.modal-container'),apply:!!a?.classList?.contains('moxu-batch-apply'),rect:r?{top:r.top,bottom:r.bottom}:null,modalOpen:!!document.querySelector('.moxu-batch-confirm-modal')}})()`));}
 out.pass=out.samples.every(s=>s.connected&&!['BODY','HTML'].includes(s.tag)&&!s.modalOpen&&s.rect?.bottom>0);
 if(!out.pass)out.failures.push('关闭/重绘后焦点无效');
}catch(e){out.error=String(e.stack||e);out.pass=false;out.failures.push(out.error)}
finally{
 try{await ev(`(async()=>{const p=app.plugins.plugins['moxu-writing'];if(p.__i5RedrawOriginal){p.batchUpdateChapters=p.__i5RedrawOriginal;delete p.__i5RedrawOriginal}for(const f of app.vault.getMarkdownFiles())if(f.basename.startsWith('I5重绘临时'))await app.vault.delete(f);await p.reloadSnapshot(true);return true})()`)}catch{}
 out.finishedAt=new Date().toISOString();await saveJson('i5-redraw-only.json',out);console.log(JSON.stringify({pass:out.pass,failures:out.failures,error:out.error,samples:out.samples},null,2));c.close();
}
