import { connect, sleep } from "./cdp.mjs";
const c = await connect();
try {
  const r = await c.eval(`(async()=>{
    const p=app.plugins.plugins['moxu-writing'];
    app.commands.executeCommandById('moxu-writing:open-moxu');
    await new Promise(r=>setTimeout(r,1500));
    const view=app.workspace.getLeavesOfType('moxu-writing-view').map(l=>l.view).find(v=>v.contentEl.clientWidth>0);
    const tabs=[...document.querySelectorAll('.moxu-tab')].map(b=>({id:b.dataset.tab,text:b.textContent.trim(),active:b.classList.contains('is-active')}));
    const page=document.querySelector('.moxu-page');
    const chapter=p.snapshot.chapters[0];
    const opened=await p.openChapter(chapter.path);
    await new Promise(r=>setTimeout(r,1200));
    const active=app.workspace.getActiveFile();
    const editors=[...document.querySelectorAll('.cm-editor')].map(e=>({w:e.clientWidth,h:e.clientHeight,content:e.querySelector('.cm-content')?.textContent?.slice(0,40)}));
    const view2=app.workspace.getLeavesOfType('moxu-writing-view').map(l=>l.view).find(v=>v.contentEl.clientWidth>0);
    return {viewExists:!!view, tabs, pageId:page?.id, chapter:chapter.path, opened, activeFile:active?.path, editors:editors.slice(0,3), tab2:view2?.tab, viewWidth:view2?.contentEl.clientWidth};
  })()`);
  console.log(JSON.stringify(r,null,2));
} finally { c.close(); }
