import { connect,sleep } from './cdp.mjs';
import { mdSnapshot,mdDiff,VAULT } from './vault-hash.mjs';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
const c=await connect();
const out={startedAt:new Date().toISOString()};
const before=mdSnapshot();
out.before={count:before.count,combined:before.combined};
out.deleted=[];
const paths=Array.from({length:5},(_,i)=>`雾港/正文/C6批测章${String(i+1).padStart(2,'0')}.md`);
out.result=await c.eval(`(async()=>{const deleted=[];for(const path of ${JSON.stringify(paths)}){const f=app.vault.getAbstractFileByPath(path);if(f){await app.vault.delete(f);deleted.push(path);}}const p=app.plugins.plugins['moxu-writing'];await p.reloadSnapshot(true);await new Promise(r=>setTimeout(r,500));return deleted})()`,'delete C6 fixtures');
await sleep(600);
const after=mdSnapshot();out.after={count:after.count,combined:after.combined};
out.diff=mdDiff(before,after);
// 与原始 example-vault 的 MD 逐文件对比（忽略测试产生的 data.json/偏好）。
const originalRoot='/workspace/moxu-e6nezeze/example-vault';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { relative } from 'node:path';
function originalMap(){const map={};function walk(dir){for(const name of readdirSync(dir)){const full=join(dir,name);const st=readdirSync(full,{withFileTypes:true});} }
 // 直接用 find 等价递归。
 function rec(dir){for(const ent of readdirSync(dir,{withFileTypes:true})){const full=join(dir,ent.name);if(ent.isDirectory())rec(full);else if(ent.name.endsWith('.md'))map[relative(originalRoot,full).replaceAll('\\','/')]=createHash('sha256').update(readFileSync(full)).digest('hex');}}
 rec(originalRoot);return map;
}
const orig=originalMap();
out.originalComparison={missing:[],added:[],changed:[]};
for(const [p,h] of Object.entries(orig)){if(!(p in after.map))out.originalComparison.missing.push(p);else if(after.map[p]!==h)out.originalComparison.changed.push(p);}
for(const p of Object.keys(after.map))if(!(p in orig))out.originalComparison.added.push(p);
out.restored=out.originalComparison.missing.length===0&&out.originalComparison.added.length===0&&out.originalComparison.changed.length===0;
out.finishedAt=new Date().toISOString();
writeFileSync('/tmp/moxu-v0414-final/evidence/runtime/C6-cleanup-restoration.json',JSON.stringify(out,null,2));
console.log(JSON.stringify({deleted:out.result,before:before.count,after:after.count,diff:out.diff,originalComparison:out.originalComparison,restored:out.restored},null,2));
c.close();
