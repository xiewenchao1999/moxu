import { connect, sleep } from "./cdp.mjs";
const c = await connect();
try {
  const hasTrust = await c.eval(`!![...document.querySelectorAll('button')].find(b=>b.textContent.includes('信任仓库作者'))`);
  if (hasTrust) {
    const pt = await c.eval(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.includes('信任仓库作者'));const r=b.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};})()`);
    await c.send("Input.dispatchMouseEvent",{type:"mousePressed",x:pt.x,y:pt.y,button:"left",buttons:1,clickCount:1});
    await c.send("Input.dispatchMouseEvent",{type:"mouseReleased",x:pt.x,y:pt.y,button:"left",buttons:0,clickCount:1});
    await sleep(2500);
  }
  const enabled = await c.eval(`(async()=>{
    if(!app.plugins.plugins['moxu-writing']) { try { await app.plugins.enablePluginAndSave('moxu-writing'); } catch(e) { return {error:String(e)}; } }
    await new Promise(r=>setTimeout(r,1500));
    return {enabled:!!app.plugins.plugins['moxu-writing'], dir: app.plugins.plugins['moxu-writing']?.manifest?.dir, version: app.plugins.plugins['moxu-writing']?.manifest?.version};
  })()`);
  console.log(JSON.stringify(enabled,null,2));
} finally { c.close(); }
