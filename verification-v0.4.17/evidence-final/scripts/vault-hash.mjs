// 仅从隔离 vault 的宿主机文件系统计算哈希，避免把 Obsidian 内部状态混入 MD 断言。
import { readdirSync, readFileSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { VAULT } from "./cdp.mjs";

export function mdSnapshot(root = VAULT) {
  const out = {};
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (name.startsWith(".obsidian") || name === ".git" || name === "_moxu") continue;
      const abs = `${dir}/${name}`;
      const st = statSync(abs);
      if (st.isDirectory()) walk(abs);
      else if (name.endsWith(".md")) {
        const rel = abs.slice(root.length + 1);
        out[rel] = createHash("sha256").update(readFileSync(abs)).digest("hex");
      }
    }
  };
  walk(root);
  return out;
}
export function mdDiff(before, after) {
  const changed = [], added = [], missing = [];
  for (const [path, hash] of Object.entries(after)) {
    if (!(path in before)) added.push(path);
    else if (before[path] !== hash) changed.push(path);
  }
  for (const path of Object.keys(before)) if (!(path in after)) missing.push(path);
  return { zeroDiff: !changed.length && !added.length && !missing.length, changed: changed.sort(), added: added.sort(), missing: missing.sort() };
}
export function dataSnapshot() {
  const path = `${VAULT}/.obsidian/plugins/moxu-writing/data.json`;
  try { return readFileSync(path, "utf8"); } catch { return null; }
}
export function dataJsonKeys() {
  try {
    const value = JSON.parse(dataSnapshot() ?? "{}");
    const paths = [];
    const walk = (v, prefix) => {
      if (!v || typeof v !== "object") return;
      for (const [k, child] of Object.entries(v)) {
        const p = prefix ? `${prefix}.${k}` : k;
        paths.push(p);
        walk(child, p);
      }
    };
    walk(value, "");
    return { raw: value, paths };
  } catch (error) { return { error: String(error), paths: [] }; }
}
