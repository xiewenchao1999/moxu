// C10 X 与焦点补充：清除 Notice 遮挡，从真实核对页入口打开；逐层记录命中元素。
import { connect, saveJson, sleep, V_EXPR } from "./cdp.mjs";
const c=await connect();const out={startedAt:new Date().toISOString(),cases:[],failures:[]};
const prefix="C10X补测";
async function clean() {
  await c.eval(`(async()=>{document.querySelectorAll('.notice').forEach(n=>n.remove());for(let i=0;i<4;i++){for(const m of [...document.querySelectorAll('.modal-container .modal')]){const d=[...m.querySelectorAll('button')].find(b=>/放弃|不保存/.test(b.textContent));if(d)d.click();else{const x=m.querySelector('.modal-header-button');if(x)x.click();else[...m.querySelectorAll('button')].find(b=>b.textContent.includes('取消'))?.click();}}await new Promise(r=>setTimeout(r,250));}const p=app.plugins.plugins['moxu-writing'];if(p.__xOriginalOrder){p.repo.updateOrder=p.__xOriginalOrder;delete p.__xOriginalOrder;}const files=app.vault.getMarkdownFiles().filter(f=>f.basename.startsWith('C10终验'));for(const f of files)await app.vault.delete(f);for(let i=1;i<=3;i++){const path='雾港/正文/${prefix}0'+i+'.md';const text='---\\ntype: chapter\\ntitle: ${prefix}0'+i+'\\norder: 970'+i+'\\nstatus: draft\\ncharacters: []\\n---\\n# ${prefix}0'+i+'\\n';const f=app.vault.getAbstractFileByPath(path);if(f)await app.vault.modify(f,text);else await app.vault.create(path,text);}await p.reloadSnapshot(true);return true})()`, "清理并建立三章");
  await sleep(600);
}
async function openReal() {
  await c.eval(`(async()=>{const v=${V_EXPR};v.tab='threads';v.threadSubview='checks';v.render();return true})()`, "打开核对页");
  await c.waitFor(`!!document.querySelector('.moxu-reorder-trigger')`,15000);
  await c.eval(`document.querySelector('.moxu-reorder-trigger').focus()`, "聚焦真实入口");
  await c.key("Enter","Enter");await c.waitFor(`document.querySelector('.moxu-reorder-list')`,10000);await sleep(400);
}
async function moveAndPreview(fail) {
  await c.eval(`(()=>{const row=[...document.querySelectorAll('.moxu-reorder-row')].find(r=>r.innerText.includes('${prefix}03'));[...row.querySelectorAll('button')].find(b=>b.textContent==='上移').click();return true})()`, "上移");
  await sleep(200);
  await c.click(`[...document.querySelectorAll('.modal-container .modal')].find(m=>m.querySelector('.moxu-reorder-list'))?.querySelector('.modal-button-container button.mod-cta')`, "预览");
  await c.waitFor(`[...document.querySelectorAll('.modal-title')].some(x=>x.textContent.includes('确认写入'))`,10000);
  if(fail){
    await c.eval(`(()=>{const p=app.plugins.plugins['moxu-writing'];if(!p.__xOriginalOrder)p.__xOriginalOrder=p.repo.updateOrder;const orig=p.__xOriginalOrder.bind(p.repo);p.repo.updateOrder=async function(path,order,version){if(path.includes('${prefix}03'))throw new Error('X补测注入失败');return orig(path,order,version)};return true})()`, "注入首章失败");
    await c.click(`[...document.querySelectorAll('.modal-container .modal')].find(m=>m.querySelector('.modal-title')?.textContent.includes('确认写入'))?.querySelector('.mod-cta')`, "确认失败");
    await c.waitFor(`document.querySelector('.moxu-confirm-error')?.style.display!=='none'`,10000);await sleep(400);
    await c.eval(`document.querySelectorAll('.notice').forEach(n=>n.remove());true`,"清除 Notice 遮挡");
  }
}
async function xClick(label, titleIncludes) {
  const info=await c.eval(`(()=>{const m=[...document.querySelectorAll('.modal-container .modal')].find(m=>m.querySelector('.modal-title')?.textContent.includes(${JSON.stringify(titleIncludes)}));const b=m?.querySelector('.modal-header-button');if(!b)return null;const r=b.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2,h=document.elementFromPoint(x,y);return{x,y,hit:h?.tagName+'.'+String(h?.className),modalCount:document.querySelectorAll('.modal-container .modal').length}})()`, `${label} 定位 X`);
  if(!info)throw new Error(`${label} 无 X`);
  await c.send("Input.dispatchMouseEvent",{type:"mouseMoved",x:info.x,y:info.y});await c.send("Input.dispatchMouseEvent",{type:"mousePressed",x:info.x,y:info.y,button:"left",buttons:1,clickCount:1});await c.send("Input.dispatchMouseEvent",{type:"mouseReleased",x:info.x,y:info.y,button:"left",buttons:0,clickCount:1});await sleep(700);
  const after=await c.eval(`(()=>({titles:[...document.querySelectorAll('.modal-title')].map(x=>x.textContent),count:document.querySelectorAll('.modal-container .modal').length,preview:[...document.querySelectorAll('.moxu-reorder-list')].map(x=>x.closest('.modal').querySelector('.mod-cta')?.disabled),active:{tag:document.activeElement.tagName,cls:String(document.activeElement.className),text:document.activeElement.textContent?.trim().slice(0,80)},trigger:(()=>{const b=document.querySelector('.moxu-reorder-trigger');return{exists:!!b,connected:b?.isConnected,focused:b===document.activeElement}})()}))()`, `${label} after`);
  out.cases.push({label,info,after});return after;
}
try{
  await clean();await openReal();
  const before=await c.eval(`(()=>{const b=document.querySelector('.moxu-reorder-trigger');return {found:!!b,focus:b===document.activeElement}})()`,"入口焦点");
  out.triggerBefore=before;
  await moveAndPreview(true);
  let a=await xClick("second-x","确认写入");
  if(!a.titles.includes("整理章节顺序")||a.titles.includes("确认写入章节编号"))out.failures.push(`第二层 X 未返回第一层 ${JSON.stringify(a)}`);
  // 第一层此时为脏顺序，X 应弹放弃确认；点击“放弃修改并关闭”。
  a=await xClick("first-x","整理章节顺序");
  const discard=await c.eval(`(()=>{const m=[...document.querySelectorAll('.modal-container .modal')].find(x=>/放弃尚未保存/.test(x.innerText));const b=[...(m?.querySelectorAll('button')??[])].find(x=>/放弃修改并关闭/.test(x.textContent));if(b){b.click();return true}return false})()`,"放弃关闭");
  await sleep(800);
  const final=await c.eval(`(()=>({count:document.querySelectorAll('.modal-container .modal').length,active:{tag:document.activeElement.tagName,cls:String(document.activeElement.className)},trigger:(()=>{const b=document.querySelector('.moxu-reorder-trigger');return{exists:!!b,connected:b?.isConnected,focused:b===document.activeElement}})()}))()`,"X final");
  out.cases.push({label:"final",discard,final});
  if(final.count!==0)out.failures.push("X/放弃后 Modal 残留");
  out.passed=out.failures.length===0;
}catch(e){out.error=String(e.stack||e);out.failures.push(out.error)}
finally{
  try{await c.eval(`(async()=>{const p=app.plugins.plugins['moxu-writing'];if(p.__xOriginalOrder){p.repo.updateOrder=p.__xOriginalOrder;delete p.__xOriginalOrder;}const files=app.vault.getMarkdownFiles().filter(f=>f.basename.startsWith('${prefix}'));for(const f of files)await app.vault.delete(f);await p.reloadSnapshot(true);return true})()`,"删除 X 补测章");}catch{}
  out.finishedAt=new Date().toISOString();saveJson("c10-x-focus.json",out);console.log(JSON.stringify(out,null,2).slice(0,12000));c.close();
}
