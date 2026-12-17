import { connect, sleep } from './cdp.mjs';
const c = await connect();
const result = await c.eval(`({
  app: !!window.app,
  vault: app?.vault?.getName(),
  version: app?.appVersion,
  plugins: app?.plugins ? Object.keys(app.plugins.plugins) : null,
  enabled: [...(app?.plugins?.enabledPlugins ?? [])],
  body: document.body.innerText.slice(0, 1600),
  pages: app?.workspace?.getLeavesOfType?.('moxu-writing-view').length,
  active: document.activeElement?.textContent?.slice(0,100),
  outer: [innerWidth, innerHeight],
  cdp: true
})`, 'initial-probe');
console.log(JSON.stringify(result, null, 2));
if (result?.body?.includes('信任仓库作者')) {
  await c.click(`[...document.querySelectorAll('button')].find(b=>b.textContent.includes('信任仓库作者并启用插件'))`, '信任作者并启用插件');
  await sleep(5000);
  console.log('AFTER_TRUST', JSON.stringify(await c.eval(`({plugins:Object.keys(app.plugins.plugins), version:app.plugins.plugins['moxu-writing']?.manifest.version, leaves:app.workspace.getLeavesOfType('moxu-writing-view').length, body:document.body.innerText.slice(0,800)})`, 'after-trust')));
}
c.close();
