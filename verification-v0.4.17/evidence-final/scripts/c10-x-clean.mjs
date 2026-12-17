import { connect,saveJson,sleep,V_EXPR } from "./cdp.mjs";
const c=await connect();const out={startedAt:new Date().toISOString(),cases:[],failures:[]};
const prefix='C10X干净';
const sleepMs=ms=>new Promise(r=>setTimeout(r,ms));
async function setup(){await c.eval(`(async()=>{document.querySelectorAll('.notice').forEach(n=>n.remove());for(const m of [...document.querySelectorAll('.modal-container .modal')])m.querySelector('.modal-header-button')?.click();await new Promise(r=>setTimeout(r,300));const p=app.plugins.plugins['moxu-writing'];for(let i=1;i<=3;i++){const path='雾港/正文/${prefix}0'+i+'.md';const text='---\\ntype: chapter\\ntitle: ${prefix}0'+i+'\\norder: 980'+i+'\\nstatus: draft\\ncharacters: []\\n---\\n# ${prefix}0'+i+'\\n';const f=app.vault.getAbstractFileByPath(path);if(f)await app.vault.modify(f,text);else await app.vault.create(path,text);}await p.reloadSnapshot(true);const v=${V_EXPR};v.tab='threads';v.threadSubview='foreshadow';v.render();await p.openReorder();return true})()`,"setup");await c.waitFor(`document.querySelector('.moxu-reorder-list')`,10000);await sleep(400)}
async function clickX(label,title){const info=await c.eval(`(()=>{const m=[...document.querySelectorAll('.modal-container .modal')].find(m=>m.querySelector('.modal-title')?.textContent.includes(${JSON.stringify(title)}));const b=m?.querySelector('.modal-header-button');if(!b)return null;const r=b.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;return{x,y,hit:document.elementFromPoint(x,y)?.tagName+'.'+String(document.elementFromPoint(x,y)?.className)}})()`,label+" locate");if(!info)throw new Error(label+' no X');await c.send('Input.dispatchMouseEvent',{type:'mousePressed',x:info.x,y:info.y,button:'left',buttons:1,clickCount:1});await c.send('Input.dispatchMouseEvent',{type:'mouseReleased',x:info.x,y:info.y,button:'left',buttons:0,clickCount:1});await sleep(700);const state=await c.eval(`(()=>({titles:[...document.querySelectorAll('.modal-title')].map(x=>x.textContent),count:document.querySelectorAll('.modal-container .modal').length,discard:[...document.querySelectorAll('button')].some(b=>b.textContent.includes('放弃修改并关闭'))}))()`,label+" state");out.cases.push({label,info,state});return state}
try{
 await setup();
 let s=await clickX('first-clean-x','整理章节顺序');
 if(s.count!==0)out.failures.push('干净第一层 X 未直接关闭');
 await setup();
 await c.eval(`(()=>{const row=[...document.querySelectorAll('.moxu-reorder-row')].find(r=>r.innerText.includes('${prefix}03'));[...row.querySelectorAll('button')].find(b=>b.textContent==='上移').click();return true})()`,"dirty");await sleep(300);
 s=await clickX('first-dirty-x','整理章节顺序');
 if(!s.discard)out.failures.push('脏顺序 X 未出现放弃确认');
 await c.eval(`[...document.querySelectorAll('button')].find(b=>b.textContent.includes('放弃修改并关闭'))?.click()`,"discard");await sleep(600);
 if(await c.eval(`document.querySelectorAll('.modal-container .modal').length`)!==0)out.failures.push('放弃后残留');
 await setup();
 await c.eval(`(()=>{const row=[...document.querySelectorAll('.moxu-reorder-row')].find(r=>r.innerText.includes('${prefix}03'));[...row.querySelectorAll('button')].find(b=>b.textContent==='上移').click();return true})()`,"dirty2");await sleep(300);
 await c.click(`[...document.querySelectorAll('.moxu-reorder-list')][0]?.closest('.modal')?.querySelector('.mod-cta')`,"preview");await c.waitFor(`[...document.querySelectorAll('.modal-title')].some(x=>x.textContent.includes('确认写入'))`,10000);await sleep(400);
 s=await clickX('second-clean-x','确认写入章节编号');
 if(!s.titles.includes('整理章节顺序')||s.titles.includes('确认写入章节编号'))out.failures.push('第二层 X 未返回第一层');
 out.passed=out.failures.length===0;
}catch(e){out.error=String(e.stack||e);out.failures.push(out.error)}
finally{try{await c.eval(`(async()=>{for(const f of app.vault.getMarkdownFiles().filter(f=>f.basename.startsWith('${prefix}')))await app.vault.delete(f);await app.plugins.plugins['moxu-writing'].reloadSnapshot(true);return true})()`,"cleanup")}catch{}out.finishedAt=new Date().toISOString();saveJson('c10-x-clean.json',out);console.log(JSON.stringify(out,null,2));c.close()}
