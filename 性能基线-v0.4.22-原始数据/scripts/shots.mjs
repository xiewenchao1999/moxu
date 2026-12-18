import { connect, sleep } from "./cdp.mjs";
const c = await connect();
const OUT = "/tmp/moxu-perf/results/vault-500/screenshots";
try {
  await c.eval(`(async()=>{ app.commands.executeCommandById('moxu-writing:open-moxu'); await new Promise(r=>setTimeout(r,800)); return true; })()`);
  await c.eval(`(async()=>{ document.querySelector('.moxu-tab[data-tab="threads"]')?.click(); await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))); document.querySelector('.moxu-toolbar [data-subview="checks"]')?.click(); await new Promise(r=>setTimeout(r,500)); return true; })()`);
  await c.screenshot(`${OUT}/feature-checks.png`);
  await c.eval(`(async()=>{ document.querySelector('.moxu-toolbar [data-subview="changes"]')?.click(); await new Promise(r=>setTimeout(r,300)); const i=document.querySelector('.moxu-change-query input'); i.value='变化'; i.dispatchEvent(new InputEvent('input',{bubbles:true,data:'变化',inputType:'insertText'})); await new Promise(r=>setTimeout(r,600)); return true; })()`);
  await c.screenshot(`${OUT}/feature-change-search.png`);
  await c.eval(`(async()=>{ document.querySelector('.moxu-tab[data-tab="bible"]')?.click(); await new Promise(r=>setTimeout(r,500)); const s=document.querySelector('.moxu-reference-section > summary'); if(s){ s.click(); await new Promise(r=>setTimeout(r,400)); } return true; })()`);
  await c.screenshot(`${OUT}/feature-references.png`);
  console.log("screenshots done");
} finally { c.close(); }
