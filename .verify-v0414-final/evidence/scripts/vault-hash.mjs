import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

export const VAULT = '/tmp/moxu-v0414-final/vault';
export const DATA = join(VAULT, '.obsidian/plugins/moxu-writing/data.json');

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, out);
    else if (name.toLowerCase().endsWith('.md')) out.push(full);
  }
  return out;
}

export function mdSnapshot() {
  const map = {};
  for (const full of walk(VAULT)) {
    const bytes = readFileSync(full);
    map[relative(VAULT, full).replaceAll('\\', '/')] = createHash('sha256').update(bytes).digest('hex');
  }
  const entries = Object.entries(map).sort(([a], [b]) => a.localeCompare(b));
  const combined = createHash('sha256').update(entries.map(([p, h]) => `${p}\0${h}\n`).join('')).digest('hex');
  return { at: new Date().toISOString(), count: entries.length, combined, map };
}

export function mdDiff(before, after) {
  const changed = [], missing = [], added = [];
  for (const [path, hash] of Object.entries(before.map)) {
    if (!(path in after.map)) missing.push(path);
    else if (after.map[path] !== hash) changed.push(path);
  }
  for (const path of Object.keys(after.map)) if (!(path in before.map)) added.push(path);
  return { changed, missing, added, countBefore: before.count, countAfter: after.count,
    combinedBefore: before.combined, combinedAfter: after.combined,
    zeroDiff: !changed.length && !missing.length && !added.length && before.combined === after.combined };
}

export function dataSnapshot() {
  let raw = null;
  try { raw = readFileSync(DATA, 'utf8'); } catch { return { exists: false, keys: [], raw: null }; }
  let parsed;
  try { parsed = JSON.parse(raw); } catch { parsed = null; }
  const keys = parsed && typeof parsed === 'object' ? Object.keys(parsed).sort() : [];
  const allPaths = [];
  const visit = (value, prefix) => {
    if (!value || typeof value !== 'object') return;
    for (const [k, v] of Object.entries(value)) {
      const p = prefix ? `${prefix}.${k}` : k;
      allPaths.push(p);
      visit(v, p);
    }
  };
  visit(parsed, '');
  return { exists: true, sha256: createHash('sha256').update(raw).digest('hex'), keys, allPaths: allPaths.sort(), raw };
}

export function dataDiff(before, after) {
  return {
    shaChanged: before.sha256 !== after.sha256,
    addedRootKeys: after.keys.filter(k => !before.keys.includes(k)),
    removedRootKeys: before.keys.filter(k => !after.keys.includes(k)),
    addedAnyPaths: after.allPaths.filter(k => !before.allPaths.includes(k)),
    removedAnyPaths: before.allPaths.filter(k => !after.allPaths.includes(k)),
    beforeKeys: before.keys, afterKeys: after.keys,
  };
}
