import { connect, sleep } from "./cdp.mjs";
const c = await connect();
try {
  const info = await c.eval(`(()=>{
    const p=app.plugins.plugins['moxu-writing'];
    return {
      version: app.apiVersion ?? null,
      appVersion: app?.appVersion ?? (window.electron?.ipcRenderer ? 'electron' : null),
      platform: app.platform ?? null,
      vault: app.vault.getName(),
      files: app.vault.getMarkdownFiles().length,
      pluginEnabled: !!p,
      pluginManifest: p?.manifest,
      settings: p?.settings ?? null,
      projects: p?.projects?.map(x=>x.path) ?? null,
      currentProject: p?.currentProject?.path ?? null,
      tabs: [...document.querySelectorAll('.moxu-tab')].map(b=>b.textContent.trim()),
      bodyClass: document.body.className,
      trustDialog: [...document.querySelectorAll('button')].map(b=>b.textContent).filter(t=>t.includes('信任')),
      modalTitles: [...document.querySelectorAll('.modal-title')].map(e=>e.textContent),
    };
  })()`, "probe");
  console.log(JSON.stringify(info, null, 2));
  console.log("eval errors? none");
} finally { c.close(); }
