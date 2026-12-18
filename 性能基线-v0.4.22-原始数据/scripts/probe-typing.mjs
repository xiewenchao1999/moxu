import { connect, sleep } from "./cdp.mjs";
import { readFileSync, statSync, appendFileSync } from "node:fs";
const c = await connect();
const file = "/tmp/moxu-perf/fixtures/vault-200/性能库/正文/第9章 空舱9.md";
try {
  const info = await c.eval(`(async()=>{
    const leaf=app.workspace.getLeavesOfType('markdown').find(l=>l.view.file?.path==='性能库/正文/第9章 空舱9.md');
    const ed=leaf?.view?.editor;
    if(!ed) return {err:'no editor'};
    ed.focus();
    ed.setCursor({line: ed.lastLine(), ch: ed.getLine(ed.lastLine()).length});
    window.__keys=[];
    document.querySelector('.cm-content')?.addEventListener('keydown',e=>window.__keys.push({type:'keydown',key:e.key,t:performance.now()}),true);
    document.querySelector('.cm-content')?.addEventListener('beforeinput',e=>window.__keys.push({type:'beforeinput',inputType:e.inputType,data:e.data,t:performance.now()}),true);
    document.querySelector('.cm-content')?.addEventListener('input',e=>window.__keys.push({type:'input',t:performance.now(),txt:document.querySelector('.cm-content').textContent.slice(-5)}),true);
    return {line:ed.lastLine(), focused:document.activeElement?.className, contentEnd:ed.getLine(ed.lastLine()).slice(-10)};
  })()`);
  console.log('info',info);
  await c.send('Input.insertText',{text:'测'});
  await sleep(200);
  console.log('after insertText', await c.eval(`({keys:window.__keys, end:document.querySelector('.cm-content').textContent.slice(-10)})`));
  // key event with text
  const t0=Date.now();
  await c.send('Input.dispatchKeyEvent',{type:'keyDown',key:'试',code:'KeyA',text:'试',unmodifiedText:'试',windowsVirtualKeyCode:229,nativeVirtualKeyCode:229});
  await c.send('Input.dispatchKeyEvent',{type:'keyUp',key:'试',code:'KeyA',windowsVirtualKeyCode:229,nativeVirtualKeyCode:229});
  await sleep(200);
  console.log('after keyEvent', await c.eval(`({keys:window.__keys, end:document.querySelector('.cm-content').textContent.slice(-10)})`));
  const before = readFileSync(file,'utf8').length;
  const st0 = statSync(file).mtimeMs;
  console.log('file before', {before, mtime:st0});
  await sleep(2700);
  const after = readFileSync(file,'utf8');
  console.log('file after', {afterLen: after.length, diff: after.length-before, mtime: statSync(file).mtimeMs, tail: after.slice(-20)});
} finally { c.close(); }
