// 确定性性能夹具生成器：不依赖网络/随机源，所有文本、章节与元数据由固定种子推导。
// 用法：node generate-fixture.mjs <章数> <目标每章汉字数> <输出目录>
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";

const chapters = Number(process.argv[2] || 200);
const targetHanPerChapter = Number(process.argv[3] || 3000);
const outDir = process.argv[4];
if (!outDir) throw new Error("usage: generate-fixture.mjs <chapters> <hanPerChapter> <outDir>");

const seed = 20261218;
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(seed);
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];

const scale = chapters / 200;
const entityCount = Math.round(100 * scale);
const changeCount = Math.round(500 * scale);
const foreshadowCount = Math.round(40 * scale);
const arcCount = Math.max(5, Math.round(5 * scale));
const sensitiveHitTotal = chapters * 5;
const sensitiveWords = ["暴风", "密道", "旧印", "灯塔", "潮汐", "誓言", "钥匙", "暗门", "雾港", "守夜人"];
const hitsPerWord = Math.floor(sensitiveHitTotal / sensitiveWords.length);

// 素材句库：刻意不含任何敏感词与实体名称，避免意外多命中。
const sentences = [
  "雨水沿着屋檐落进石槽，发出细碎而连续的声响。",
  "他把信纸折成四折，又慢慢展开，确认边角没有新的裂口。",
  "远处传来船笛，低沉的尾音在夜色里散开。",
  "她停在门槛前，没有立刻迈步，只把手里的提灯举高了一些。",
  "巷子尽头的窗子亮着，帘影晃动，却看不清里面的人。",
  "桌上的茶已经凉了，杯沿留下一圈浅褐色的痕迹。",
  "风从破损的窗缝钻进来，把摊开的纸页掀起一角。",
  "他们没有交谈，各自听着楼板下传来的脚步。",
  "旧木箱的锁扣锈住，需要用力往上抬才能打开。",
  "天空压得很低，云层里偶尔掠过一道苍白的光。",
  "母亲留下的手札夹在账簿之间，纸页已经发黄。",
  "有人在门外放下一只竹篮，篮底垫着潮湿的布。",
  "钟声敲过三下，街上最后一家铺子也熄了灯。",
  "他沿着石阶往下走，鞋底沾了一层细沙。",
  "桌上的烛火跳了一下，墙上的影子随之倾斜。",
  "她把听到的每一句话都记下来，连停顿也没有放过。",
  "河面漂着断木和浮叶，缓缓绕过桥墩。",
  "安全起见，他们决定在天亮前把东西送回原处。",
  "抽屉深处有一枚旧铜扣，边缘磨得发亮。",
  "这一页的墨迹比前文更浅，像是匆忙之间写下的。",
  "门轴发出很长的一声响，屋里的人才抬起头。",
  "他数了数封皮上的折痕，确认这不是第一次被打开。",
  "窗外的雨势稍缓，石板路却仍然泛着水光。",
  "她问得很轻，对方却沉默了很久才回答。",
  "柜子顶层放着几只空瓶，瓶口的封蜡早已开裂。",
  "走廊尽头挂着一面圆镜，镜面蒙着薄薄的水汽。",
  "他们约好第二天午后碰面，地点选在旧码头旁边。",
  "纸上只写了日期和一行数字，没有署名。",
  "她把灯放低，仔细辨认木板上的刻痕。",
  "屋里的空气带着霉味，角落里堆着没拆封的木箱。",
  "雨停之后，屋檐还滴了很久的水。",
  "他听见身后有人合上门，却没有回头。",
  "这封信被反复读过，折线处已经快要断开。",
  "她沿着河岸走了一段，直到看不见那盏灯。",
  "旧钟的指针停在四点一刻，谁也没有去拨动它。",
  "桌上摊着一张地图，角落用铅笔标了几个圆圈。",
  "风里夹着咸味，说明潮水正在慢慢涨上来。",
  "他把铜牌收进内袋，又确认了一次袋口是否扣紧。",
  "院子里的树叶积了半尺厚，踩上去几乎没有声音。",
  "那个人坐在窗边，手里握着一只没有点燃的烟斗。",
  "她翻到册子的最后一页，发现那里被人撕去了一角。",
  "微弱的灯光照着台阶，每一级都留着深浅不同的水痕。",
  "他们沉默地收拾好东西，把门重新锁上。",
  "夜里的街巷很安静，只偶尔传来狗叫和车轮声。",
  "他在纸上写下几个名字，又逐个划掉。",
  "潮气从地板缝里渗出来，让整个房间显得更冷。",
  "她把信封举到灯下，隐约看见里面还有一层纸。",
  "远处的钟楼只露出上半截，其余都隐在雾里。",
  "船夫收起缆绳，动作熟练得不需要旁人帮忙。",
  "桌角的灰积了很薄一层，中间却有一个清楚的方形印子。",
  "她在门口停了一会儿，把要说的话在心里重新排了一遍。",
  "雨点敲在铁皮顶上，像有人在暗处不停叩门。",
  "巷口的灯忽明忽暗，照得墙上的字迹难以辨认。",
  "他翻遍所有抽屉，也没有找到那枚印章。",
  "房间里只剩下一张椅子和半截蜡烛。",
  "他们把湿透的外衣搭在椅背上，水滴慢慢落向地面。",
  "楼下的门响了两声，随后一切又归于安静。",
  "那本册子的封皮已经脱落，只剩线装的书脊还连着。",
  "她抬眼看向窗外，天际线露出一条很窄的亮色。",
  "他记得那条路，却不确定转弯处的房子是否还在。",
  "纸面上的字迹有些晕开，只能辨认出前半句。",
  "夜风穿过空院子，把晾着的布吹得鼓起来。",
];

const hanRe = /\p{Script=Han}/gu;
const countHan = (s) => (s.match(hanRe) ?? []).length;

function buildFiller(needHan) {
  let text = "";
  let han = 0;
  let i = 0;
  while (han < needHan) {
    // 用确定性顺序轮转句库并做轻微扰动，保证文本不重复且可压缩性接近真实中文。
    const base = sentences[(i * 7 + 3) % sentences.length];
    const s = i % 5 === 4 ? base + " " + sentences[(i * 13 + 5) % sentences.length] : base;
    if (han + countHan(s) > needHan) {
      // 截断到剩余汉字数：按字符逐个累加，句号补在末尾。
      let partial = "";
      let ph = 0;
      for (const ch of s) {
        if (/[\u4e00-\u9fff]/.test(ch)) {
          if (ph >= needHan - han) break;
          ph++;
        }
        partial += ch;
      }
      text += partial + "。";
      han += ph;
      break;
    }
    text += s;
    han += countHan(s);
    i++;
  }
  return { text, han };
}

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
const root = "性能库";
const write = (rel, content) => {
  const full = join(outDir, rel);
  const dir = full.slice(0, full.lastIndexOf("/"));
  mkdirSync(dir, { recursive: true });
  writeFileSync(full, content, "utf8");
};

const entityNames = [];
const locationNames = [];
const ruleNames = [];
const itemNames = [];
const charsTotal = Math.max(4, Math.round(entityCount * 0.6));
const locsTotal = Math.max(2, Math.round(entityCount * 0.2));
const rulesTotal = Math.max(1, Math.round(entityCount * 0.1));
const itemsTotal = Math.max(1, entityCount - charsTotal - locsTotal - rulesTotal - 1);
const pad = (n, w = 3) => String(n).padStart(w, "0");

for (let i = 1; i <= charsTotal - 1; i++) entityNames.push(`人物${pad(i)}`);
// 第 100 个实体留作“同名歧义”：两个同名文件位于不同目录，各为独立设定。
entityNames.push("重名人物");
for (let i = 1; i <= locsTotal; i++) locationNames.push(`地点${pad(i)}`);
for (let i = 1; i <= rulesTotal; i++) ruleNames.push(`规则${pad(i)}`);
for (let i = 1; i <= itemsTotal; i++) itemNames.push(`物品${pad(i)}`);

const arcNames = [];
const arcSuffixes = ["潮起", "暗流", "回响", "归岸", "余烬", "长夜", "破晓", "远灯", "旧岸", "风讯", "尾声", "余波", "归潮"];
for (let i = 1; i <= arcCount; i++) arcNames.push(`第${String(i).padStart(2, "0")}卷 ${arcSuffixes[(i - 1) % arcSuffixes.length]}`);
const arcArcs = [...new Set(arcNames)];

const chapterPaths = [];
const chapterTitles = [];
for (let i = 1; i <= chapters; i++) {
  const title = `第${i}章 ${pick(["雨夜", "旧信", "潮声", "门后", "空舱", "归途", "薄雾", "石阶", "灯火", "回港"])}${i}`;
  chapterTitles.push(title);
  chapterPaths.push(`${root}/正文/${title}.md`);
}

// 项目索引
write(`${root}/性能库.md`, `---
type: project
title: 性能库
chapterFolder: "${root}/正文"
dailyGoal: 1000
wordTarget: ${chapters * targetHanPerChapter}
premise: 确定性性能测试作品：用于观测大库扫描、切页、输入保存与长时编辑的表现。
---
# 性能库

只用于性能基线；所有内容由 generate-fixture.mjs 固定种子生成。
`);

// 实体
for (let i = 0; i < entityNames.length; i++) {
  const name = entityNames[i];
  const body = `${name}的设定卡。${buildFiller(120).text}\n\n关联：[[${chapterTitles[(i * 3) % chapters]}]]、[[${locationNames[i % locationNames.length]}]]。\n`;
  const writeCharacter = (rel) => write(rel, `---
type: character
title: ${name}
aliases: [${name}别名]
state: ${buildFiller(20).text}
desire: ${buildFiller(18).text}
fear: ${buildFiller(18).text}
flaw: ${buildFiller(18).text}
boundary: ${buildFiller(16).text}
voice: ${buildFiller(16).text}
summary: ${buildFiller(26).text}
---
# ${name}

${body}`);
  writeCharacter(`${root}/人物/${name}.md`);
  // 同名歧义：另一个目录下存在同名设定笔记（独立实体），用于提及歧义与文件名冲突样本。
  if (name === "重名人物") writeCharacter(`${root}/人物/旧档/${name}.md`);
}
for (let i = 0; i < locationNames.length; i++) {
  const name = locationNames[i];
  write(`${root}/地点/${name}.md`, `---
type: location
title: ${name}
state: ${buildFiller(24).text}
summary: ${buildFiller(30).text}
---
# ${name}

${buildFiller(100).text}
`);
}
for (let i = 0; i < ruleNames.length; i++) {
  const name = ruleNames[i];
  write(`${root}/世界观/${name}.md`, `---
type: rule
title: ${name}
summary: ${buildFiller(26).text}
rule: ${buildFiller(34).text}
limit: ${buildFiller(22).text}
cost: ${buildFiller(22).text}
state: ${buildFiller(20).text}
---
# ${name}

${buildFiller(90).text}
`);
}
for (let i = 0; i < itemNames.length; i++) {
  const name = itemNames[i];
  write(`${root}/物品/${name}.md`, `---
type: item
title: ${name}
state: ${buildFiller(20).text}
summary: ${buildFiller(26).text}
---
# ${name}

${buildFiller(80).text}
`);
}
// 卷弧
for (let i = 0; i < arcNames.length; i++) {
  const name = arcNames[i];
  write(`${root}/卷弧/${name}.md`, `---
type: arc
title: ${name}
order: ${(i + 1) * 10}
status: drafting
goal: ${buildFiller(28).text}
conflict: ${buildFiller(34).text}
outcome: ${buildFiller(28).text}
---
# ${name}

${buildFiller(160).text}
`);
}

// 敏感词表：10 词，每个词重复出现到约 5 次/章。
write("敏感词表.txt", sensitiveWords.join("\n") + "\n");

// 章节正文：每章精确约 targetHanPerChapter 个汉字（含 wikilink 内汉字），并嵌入可控的敏感词命中。
const sensitiveHitsPerChapter = Math.floor(sensitiveHitTotal / chapters);
let totalBodyHan = 0;
let actualHits = 0;
for (let i = 1; i <= chapters; i++) {
  const title = chapterTitles[i - 1];
  const entA = entityNames[(i * 3) % entityNames.length];
  const entB = entityNames[(i * 5 + 1) % entityNames.length];
  const loc = locationNames[(i * 7) % locationNames.length];
  const arc = arcNames[i % arcNames.length];
  const linkLine = `\n[[${entA}]]沿着[[${loc}]]的石阶往前走，[[${entB}]]在门廊下等她。[[${i % 11 === 0 ? "不存在的旧档" : entA}]]。\n`;
  // 可控敏感词命中：每章 5 次，均匀从词表轮转（同一词连续出现时按每次出现计数）。
  const hitWords = [];
  for (let k = 0; k < sensitiveHitsPerChapter; k++) {
    const wIdx = (i * 3 + k) % sensitiveWords.length;
    hitWords.push(sensitiveWords[wIdx]);
  }
  const hitSentence = `\n${hitWords.join("，")}。\n`;
  // 校对样例：每 4 章插入一处连续标点与重复词。
  const proofLine = i % 4 === 0 ? `\n她停了一下，，又看了看在在门边的影子。\n` : "";
  const fixedHan = countHan(title) + countHan(linkLine) + countHan(hitSentence) + countHan(proofLine);
  const needFiller = Math.max(100, targetHanPerChapter - fixedHan);
  const filler = buildFiller(needFiller);
  // 将长段落按句号切成多段，模拟真实长章排版。
  const paragraphs = filler.text.split("。").filter((s) => s.length > 0);
  const bodyFiller = paragraphs.map((s) => s + "。").join("\n\n");
  const body = `# ${title}\n\n${bodyFiller}${linkLine}${hitSentence}${proofLine}`;
  totalBodyHan += countHan(body);
  actualHits += hitWords.length;
  const front = `---
title: ${title}
order: ${i * 10}
status: ${i % 10 === 0 ? "revising" : i % 17 === 0 ? "outlined" : "draft"}
pov: "[[${entA}]]"
characters:
  - "[[${entA}]]"
  - "[[${entB}]]"
location: "[[${loc}]]"
summary: ${buildFiller(30).text}
goal: ${buildFiller(24).text}
conflict: ${buildFiller(26).text}
outcome: ${buildFiller(24).text}
hook: ${buildFiller(20).text}
arc: "[[${arc}]]"
outline: ${buildFiller(36).text}
information: ${buildFiller(26).text}
---
${body}`;
  write(`${root}/正文/${title}.md`, front);
}

// 伏笔
for (let i = 1; i <= foreshadowCount; i++) {
  const title = `伏笔${pad(i)}`;
  const status = i % 5 === 0 ? "abandoned" : i % 3 === 0 ? "paid" : "open";
  const plant = chapterTitles[(i * 11) % chapters];
  const payoff = chapterTitles[(i * 17 + 5) % chapters];
  write(`${root}/伏笔/${title}.md`, `---
type: foreshadow
title: ${title}
status: ${status}
planted: "[[${plant}]]"
payoff: "[[${payoff}]]"
deadline: 2027-${String((i % 12) + 1).padStart(2, "0")}-15
summary: ${buildFiller(28).text}
---
# ${title}

${buildFiller(80).text}
`);
}

// 人物变化：actual/planned 混合，含显式 prior 链与一个闭环样本。
const changeTitles = [];
for (let i = 1; i <= changeCount; i++) changeTitles.push(`变化${pad(i, 4)}`);
for (let i = 1; i <= changeCount; i++) {
  const title = changeTitles[i - 1];
  const status = i % 2 === 0 ? "actual" : "planned";
  const chapter = chapterTitles[(i * 13) % chapters];
  const c1 = entityNames[(i * 3) % entityNames.length];
  const c2 = entityNames[(i * 11 + 2) % entityNames.length];
  // 显式 prior：大多数指向前一条；第 1/2 条形成闭环，验证连续性不崩溃。
  let prior = "";
  if (i <= 2 && changeCount >= 2) {
    const prev = changeTitles[i === 1 ? 1 : 0];
    prior = `prior:\n  - "[[${prev}]]"`;
  } else if (i > 2 && i % 3 === 0) {
    prior = `prior:\n  - "[[${changeTitles[i - 3]}]]"`;
  } else {
    prior = "prior: []";
  }
  write(`${root}/变化/${title}.md`, `---
type: change
title: ${title}
status: ${status}
chapter: "[[${chapter}]]"
evidence: ${status === "actual" ? buildFiller(18).text : "null"}
characters:
  - "[[${c1}]]"
  - "[[${c2}]]"
pressure: ${buildFiller(20).text}
options: ${status === "actual" ? buildFiller(18).text : "null"}
plan: ${buildFiller(24).text}
choice: ${status === "actual" ? buildFiller(20).text : "null"}
inaction: null
action: ${status === "actual" ? buildFiller(22).text : "null"}
consequence: ${status === "actual" ? buildFiller(22).text : "null"}
cost: ${status === "actual" ? buildFiller(16).text : "null"}
after: ${status === "actual" ? buildFiller(18).text : "null"}
${prior}
---
# ${title}

${buildFiller(90).text}
`);
}

// 基础 Base 视图文件（与 example-vault 同结构）
const chapterFilter = `file.inFolder(${JSON.stringify(root + "/正文")})`;
write(`${root}/chapters.base`, `filters:\n  and:\n    - ${chapterFilter}\n    - 'file.ext == "md"'\nproperties:\n  order:\n    displayName: 顺序\nviews:\n  - type: table\n    name: 手稿\n    order:\n      - file.name\n      - order\n`);
write(`${root}/threads.base`, `filters:\n  and:\n    - 'type == "foreshadow"'\n    - 'file.inFolder(${JSON.stringify(root)})'\nviews:\n  - type: table\n    name: 伏笔\n    order:\n      - file.name\n      - status\n`);
write(`${root}/changes.base`, `filters:\n  and:\n    - 'type == "change"'\n    - 'file.inFolder(${JSON.stringify(root)})'\nviews:\n  - type: table\n    name: 人物变化\n    order:\n      - file.name\n      - status\n`);
write(`${root}/outline.base`, `filters:\n  and:\n    - ${chapterFilter}\n    - 'file.ext == "md"'\nviews:\n  - type: table\n    name: 章纲\n    order:\n      - file.name\n      - order\n`);

// 仓库与插件配置
mkdirSync(join(outDir, ".obsidian/plugins/moxu-writing"), { recursive: true });
write(".obsidian/app.json", JSON.stringify({ restrictedMode: false, safeMode: false }, null, 2));
write(".obsidian/appearance.json", JSON.stringify({ showRibbon: true, theme: "obsidian" }, null, 2));
write(".obsidian/community-plugins.json", JSON.stringify(["moxu-writing"], null, 2));
write(".obsidian/core-plugins.json", JSON.stringify({ "file-explorer": true, "global-search": true, switcher: true, graph: true, backlink: true, canvas: true, "outgoing-link": true, "tag-pane": true, properties: true, "page-preview": true, "command-palette": true, "editor-status": true, bookmarks: true, outline: true, "word-count": true, bases: true, sync: false, publish: false }, null, 2));
write(".obsidian/plugins/moxu-writing/data.json", JSON.stringify({
  overdueThreshold: 8,
  defaultDailyGoal: 1000,
  countMode: "mixed",
  activeProject: `${root}/性能库.md`,
  autoOpenCompanion: false,
  followActiveNote: true,
  sensitiveWordListPath: "敏感词表.txt",
}, null, 2));

const summary = {
  seed,
  chapters,
  targetHanPerChapter,
  totalBodyHanIncludingLinksAndHeadings: totalBodyHan,
  entityCount: entityNames.length + 1 + locationNames.length + ruleNames.length + itemNames.length,
  characters: entityNames.length + 1,
  locations: locationNames.length,
  rules: ruleNames.length,
  items: itemNames.length,
  changes: changeCount,
  foreshadows: foreshadowCount,
  arcs: arcNames.length,
  sensitiveWordCount: sensitiveWords.length,
  sensitiveHitTotalPlanned: sensitiveHitTotal,
  sensitiveHitsGenerated: actualHits,
  markdownFiles: chapters + entityNames.length + 1 + locationNames.length + ruleNames.length + itemNames.length + changeCount + foreshadowCount + arcCount + 1,
  root,
};
writeFileSync(join(outDir, "fixture-summary.json"), JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary, null, 2));
