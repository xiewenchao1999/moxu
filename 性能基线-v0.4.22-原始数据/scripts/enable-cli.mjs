import { connect, sleep } from "./cdp.mjs";
const c = await connect();
try {
  const r = await c.eval(`(async()=>{
    if(!app.setting.isOpen) app.setting.open();
    await new Promise(r=>setTimeout(r,400));
    const item=[...app.setting.modalEl.querySelectorAll('.vertical-tab-nav-item')].find(e=>e.dataset.settingId==='about');
    item.click();
    await new Promise(r=>setTimeout(r,400));
    const setting=[...app.setting.modalEl.querySelectorAll('.setting-item')].find(s=>s.querySelector('.setting-item-name')?.textContent?.includes('命令行界面'));
    if(!setting) return {error:'not found'};
    const cb=setting.querySelector('input[type=checkbox]');
    const before=cb.checked;
    if(!before) cb.click();
    await new Promise(r=>setTimeout(r,600));
    return {before, after:cb.checked};
  })()`);
  console.log(JSON.stringify(r));
  await sleep(500);
  // close settings
  await c.eval(`(()=>{app.setting.close(); return true;})()`);
} finally { c.close(); }
