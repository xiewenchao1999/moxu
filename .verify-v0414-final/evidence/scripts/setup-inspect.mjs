import { connect, sleep } from './cdp.mjs';
const c = await connect();
const expression = `(async () => {
  const plugin = app.plugins.plugins['moxu-writing'];
  const folder = '雾港/正文';
  const paths = [];
  for (let i=1;i<=5;i++) {
    const id=String(i).padStart(2,'0');
    const path=folder+'/C6批测章'+id+'.md';
    const text='---\\ntype: chapter\\ntitle: C6批测章'+id+'\\norder: 100'+id+'\\nstatus: draft\\ncharacters: []\\nsummary: C6终验夹具\\n---\\n# C6批测章'+id+'\\n\\n正文标记 ORIGINAL-'+id+'。\\n';
    const old=app.vault.getAbstractFileByPath(path);
    if (old) await app.vault.modify(old,text); else await app.vault.create(path,text);
    paths.push(path);
  }
  await plugin.reloadSnapshot(true);
  await new Promise(r=>setTimeout(r,800));
  return paths;
})()`;
console.log('FIXTURES', JSON.stringify(await c.eval(expression,'setup five C6 fixtures')));
await c.eval("app.commands.executeCommandById('moxu-writing:open-moxu')", 'open moxu');
await sleep(1000);
await c.click("[...document.querySelectorAll('.moxu-tab')].find(b=>b.dataset.tab==='plan' && b.offsetParent)", '规划页');
await sleep(800);
console.log('PLAN', JSON.stringify(await c.eval(`(() => {
 const views=[...document.querySelectorAll('.moxu-view')].filter(v=>v.clientWidth>0&&v.querySelector('.moxu-tab'));
 const root=views.sort((a,b)=>b.clientWidth-a.clientWidth)[0];
 if(!root)return {none:true,body:document.body.innerText.slice(0,1000)};
 return {width:root.clientWidth, tab:root.querySelector('.moxu-tab.is-active')?.dataset.tab,
  inputs:[...root.querySelectorAll('input')].map(x=>({type:x.type,cls:x.className,aria:x.getAttribute('aria-label'),placeholder:x.placeholder})),
  buttons:[...root.querySelectorAll('button')].filter(b=>b.offsetParent).map(b=>({text:b.textContent.trim().slice(0,40),cls:b.className,aria:b.getAttribute('aria-label')})).slice(0,60),
  rows:[...root.querySelectorAll('.moxu-plan-item')].slice(0,5).map(r=>({cls:r.className,text:r.innerText.slice(0,160),html:r.outerHTML.slice(0,1400)}))
 };
})()`,'inspect plan controls'),null,2));
await c.screenshot('/tmp/moxu-v0414-final/evidence/screenshots/setup-plan.png');
c.close();
