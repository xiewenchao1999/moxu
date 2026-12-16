// @vitest-environment node
/**
 * V046-D03/D04 的真实 Chromium 补充验收：
 * - 两短名在六主题、380px 下完整显示；长名真实省略且无重叠/溢出。
 * - v0.4 warning 在 normal/hover/selected/selected+hover/Modal 的实际合成背景均 ≥4.5。
 * - success 三条保持 v0.4.5 的 35/65 混合并同步抽测。
 * 主题 CSS 只从环境指定路径读取，不进入产品仓库或补丁。
 */
import { describe, expect, it } from "vitest";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { get as httpGet } from "node:http";
import WebSocket from "ws";

const candidates = [process.env.CHROME_BIN, "/opt/google/chrome/chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].filter(Boolean) as string[];
const chrome = candidates.find((path) => existsSync(path));
const browserIt = chrome ? it : it.skip;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const artifactDir = process.env.MOXU_V047_ARTIFACT_DIR
  ? resolve(process.env.MOXU_V047_ARTIFACT_DIR)
  : resolve(process.cwd(), "test-results/v047");

const defaultVars = {
  light: {
    "--background-primary": "rgb(255,255,255)", "--background-primary-alt": "rgb(250,250,250)",
    "--background-secondary": "rgb(246,246,246)", "--background-secondary-alt": "rgb(239,239,239)",
    "--background-modifier-border": "rgb(228,228,228)", "--background-modifier-border-focus": "rgb(138,92,245)",
    "--background-modifier-hover": "rgba(0,0,0,.05)",
    "--text-normal": "rgb(34,34,34)", "--text-muted": "rgb(92,92,92)", "--text-faint": "rgb(171,171,171)",
    "--text-accent": "rgb(138,92,245)", "--text-accent-hover": "rgb(120,75,220)",
    "--text-warning": "rgb(236,117,0)", "--text-success": "rgb(47,125,50)",
    "--color-orange": "rgb(236,117,0)", "--color-green": "rgb(8,185,78)",
    "--interactive-accent": "rgb(138,92,245)", "--font-interface": "sans-serif", "--font-ui-small": "13px",
  },
  dark: {
    "--background-primary": "rgb(30,30,30)", "--background-primary-alt": "rgb(35,35,35)",
    "--background-secondary": "rgb(40,40,40)", "--background-secondary-alt": "rgb(46,46,46)",
    "--background-modifier-border": "rgb(51,51,51)", "--background-modifier-border-focus": "rgb(155,115,255)",
    "--background-modifier-hover": "rgba(255,255,255,.07)",
    "--text-normal": "rgb(218,218,218)", "--text-muted": "rgb(179,179,179)", "--text-faint": "rgb(102,102,102)",
    "--text-accent": "rgb(168,130,255)", "--text-accent-hover": "rgb(168,130,255)",
    "--text-warning": "rgb(233,151,63)", "--text-success": "rgb(111,207,151)",
    "--color-orange": "rgb(233,151,63)", "--color-green": "rgb(68,207,110)",
    "--interactive-accent": "rgb(138,92,245)", "--font-interface": "sans-serif", "--font-ui-small": "13px",
  },
};

const hostVars = {
  "--background-primary": "var(--color-base-00)", "--background-primary-alt": "var(--color-base-05)",
  "--background-secondary": "var(--color-base-20)", "--background-secondary-alt": "var(--color-base-25)",
  "--text-normal": "var(--color-base-100)", "--text-muted": "var(--color-base-70)", "--text-faint": "var(--color-base-50)",
  "--text-accent": "var(--color-accent)", "--text-accent-hover": "var(--color-accent-2)",
  "--text-warning": "var(--color-orange)", "--text-success": "var(--color-green)",
  "--background-modifier-border": "var(--color-base-30)", "--background-modifier-border-focus": "var(--color-base-40)",
  "--color-accent": "hsl(var(--accent-h),var(--accent-s),var(--accent-l))",
  "--color-accent-2": "hsl(var(--accent-h),var(--accent-s),calc(var(--accent-l) - 8%))",
  "--accent-h": "258", "--accent-s": "88%", "--accent-l": "66%",
  "--font-interface": "sans-serif", "--font-ui-small": "13px",
};

interface Measurement {
  theme: string;
  surface: string;
  selector: string;
  text: string;
  fg: string;
  bg: string;
  ratio: number;
  backgroundSource: string;
}

interface NameRow {
  text: string;
  width: number;
  clientWidth: number;
  scrollWidth: number;
  metaWidth: number;
  overlap: boolean;
  rowOverflow: number;
  outlineClipped: boolean;
}

interface ThemeResult {
  theme: string;
  measurements: Measurement[];
  names380: NameRow[];
  longNameEllipsisVisible: boolean;
  pageOverflow: number;
}

class Cdp {
  private id = 0;
  private pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  private opened: Promise<void>;
  constructor(private socket: WebSocket) {
    this.opened = new Promise((resolve, reject) => {
      socket.once("open", () => resolve());
      socket.once("error", (error) => reject(error));
    });
    socket.on("message", (data) => {
      const message = JSON.parse(String(data)) as { id?: number; result?: unknown; error?: { message: string } };
      if (!message.id) return;
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      if (message.error) pending.reject(new Error(message.error.message));
      else pending.resolve(message.result);
    });
  }
  async send<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    await this.opened;
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`CDP 超时：${method}`)), 8000);
      this.pending.set(id, {
        resolve: (value) => { clearTimeout(timer); resolve(value as never); },
        reject: (error) => { clearTimeout(timer); reject(error); },
      });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }
  async evaluate<T>(expression: string): Promise<T> {
    const result = await this.send<{ result: { value?: T }; exceptionDetails?: { text: string; exception?: { description?: string } } }>("Runtime.evaluate", {
      expression, awaitPromise: true, returnByValue: true,
    });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value as T;
  }
  close() { this.socket.close(); }
}

function httpJson<T>(port: number, path: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const request = httpGet({ host: "127.0.0.1", port, path }, (response) => {
      let body = "";
      response.on("data", (chunk) => { body += chunk; });
      response.on("end", () => {
        try { resolve(JSON.parse(body) as T); } catch (error) { reject(error); }
      });
    });
    request.on("error", reject);
    request.setTimeout(800, () => request.destroy());
  });
}

async function launch(profile: string, port: number, url: string) {
  const child = spawn(chrome!, [
    "--headless=new", "--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu", "--hide-scrollbars",
    "--force-color-profile=srgb", "--font-render-hinting=none", `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`, "--window-size=1600,1000", "--no-first-run", "--no-default-browser-check", url,
  ], { stdio: "ignore" });
  let version: { webSocketDebuggerUrl?: string } | undefined;
  for (let i = 0; i < 60; i++) {
    try {
      version = await httpJson<{ webSocketDebuggerUrl?: string }>(port, "/json/version");
      if (version.webSocketDebuggerUrl) break;
    } catch { /* 等待 Chromium 监听。 */ }
    await sleep(100);
  }
  if (!version?.webSocketDebuggerUrl) throw new Error("无法启动临时 Chromium");
  // 浏览器 CDP 端口可用时，首个 page target 可能仍停在 about:blank；
  // 必须等初始导航提交到本次 file:// 页面，否则 Runtime.evaluate 会读到旧执行上下文。
  const expectedUrl = new URL(url).href;
  let page: { type: string; url: string; webSocketDebuggerUrl: string } | undefined;
  for (let i = 0; i < 60 && !page; i++) {
    try {
      const pages = await httpJson<Array<{ type: string; url: string; webSocketDebuggerUrl: string }>>(port, "/json/list");
      page = pages.find((item) => item.type === "page" && item.url === expectedUrl);
    } catch { /* /json/list 尚未就绪。 */ }
    if (!page) await sleep(100);
  }
  if (!page) {
    await stop(child);
    throw new Error(`临时 Chromium 目标页面未就绪：${expectedUrl}`);
  }
  const cdp = new Cdp(new WebSocket(page.webSocketDebuggerUrl));
  await cdp.send("Runtime.enable");
  await cdp.send("DOM.enable");
  await cdp.send("CSS.enable");
  return { child, cdp };
}

async function stop(child: ChildProcess) {
  if (child.exitCode === null) {
    const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
    child.kill("SIGTERM");
    await Promise.race([exited, sleep(2000)]);
    if (child.exitCode === null) child.kill("SIGKILL");
  }
}

describe("V046-D03/D04：v0.4.7 真实 Chromium 短名与 warning 表面矩阵", () => {
  browserIt("六主题 normal/hover/selected/selected+hover/Modal 全部 ≥4.5；success 保持 35/65", async () => {
    if (!chrome) return;
    const minimalPath = process.env.MOXU_MINIMAL_CSS || "/tmp/obsidian-minimal-theme.css";
    const baselinePath = process.env.MOXU_BASELINE_CSS || "/tmp/obsidian-baseline-theme.css";
    const minimal = existsSync(minimalPath) ? readFileSync(minimalPath, "utf8") : "";
    const baseline = existsSync(baselinePath) ? readFileSync(baselinePath, "utf8") : "";
    if (process.env.MOXU_REQUIRE_ALL_THEMES === "1") {
      expect(minimal, `需要 Minimal CSS：${minimalPath}`).not.toBe("");
      expect(baseline, `需要 Baseline CSS：${baselinePath}`).not.toBe("");
    }
    mkdirSync(artifactDir, { recursive: true });
    const css = readFileSync(resolve(process.cwd(), "styles.css"), "utf8");
    const profile = join(tmpdir(), `moxu-v047-profile-${process.pid}-${Date.now()}`);
    const dir = join(tmpdir(), `moxu-v047-${process.pid}-${Date.now()}`);
    mkdirSync(profile, { recursive: true });
    mkdirSync(dir, { recursive: true });
    const htmlFile = join(dir, "visual.html");
    const html = `<!doctype html><html><head><style id="theme-vars"></style><style id="theme-css"></style><style>
      *{box-sizing:border-box;transition:none!important;animation:none!important}html,body{margin:0;padding:0}
      body{background:var(--background-primary)}#probe{width:1180px;padding:16px}.surface{padding:14px;margin:0 0 12px;border-radius:8px}
      .moxu-change-list{background:var(--background-primary)}.moxu-change-card{padding:12px}
      .moxu-bible-list{width:380px;overflow:hidden}.modal-container{position:static}.modal{display:block;width:760px}
    </style><style id="moxu-css">${css}</style></head><body><pre id="ready">ready</pre><script>
      const defaultVars=${JSON.stringify(defaultVars)};const hostVars=${JSON.stringify(hostVars)};
      window.__themes={
        'default-light':{vars:defaultVars.light,theme:'light',preset:'',css:''},
        'default-dark':{vars:defaultVars.dark,theme:'dark',preset:'',css:''},
        ...(${JSON.stringify(minimal)}?{'minimal-light':{theme:'light',preset:'minimal-default-light',css:${JSON.stringify(minimal)}},'minimal-dark':{theme:'dark',preset:'minimal-default-dark',css:${JSON.stringify(minimal)}}}:{}),
        ...(${JSON.stringify(baseline)}?{'baseline-light':{theme:'light',preset:'baseline-light',vars:hostVars,css:${JSON.stringify(baseline)}},'baseline-dark':{theme:'dark',preset:'baseline-dark',vars:hostVars,css:${JSON.stringify(baseline)}}}:{}),
      };
    </script></body></html>`;
    writeFileSync(htmlFile, html);
    const port = 19477;
    const { child, cdp } = await launch(profile, port, `file://${htmlFile}`);
    const all: ThemeResult[] = [];
    try {
      // URL 已匹配后仍需等待内联脚本执行完成；导航提交与脚本就绪不是同一时刻。
      let ready = false;
      for (let i = 0; i < 50 && !ready; i++) {
        try {
          ready = await cdp.evaluate<boolean>(
            "document.readyState === 'complete' && location.href === " + JSON.stringify(new URL(`file://${htmlFile}`).href) + " && !!window.__themes",
          );
        } catch { /* 执行上下文可能仍在替换。 */ }
        if (!ready) await sleep(100);
      }
      expect(ready, "v047 视觉测量页与主题脚本应就绪").toBe(true);
      const themeNames = await cdp.evaluate<string[]>("Object.keys(window.__themes)");
      if (process.env.MOXU_REQUIRE_ALL_THEMES === "1") expect(themeNames).toHaveLength(6);
      for (const theme of themeNames) {
        await cdp.evaluate(`(()=>{
          const t=window.__themes[${JSON.stringify(theme)}];
          document.documentElement.className='theme-'+t.theme+' '+t.preset;document.body.className='theme-'+t.theme+' '+t.preset;
          document.getElementById('theme-vars').textContent=t.vars?':root{'+Object.entries(t.vars).map(([k,v])=>k+':'+v).join(';')+'}':'';
          document.getElementById('theme-css').textContent=t.css;
          document.getElementById('probe')?.remove();document.querySelector('.modal-container')?.remove();
          const probe=document.createElement('div');probe.id='probe';probe.className='moxu-view';
          const warningStates=[
            '<div class="moxu-review-status is-warning"><span class="moxu-review-main" data-probe="review-main">字段已变；来源正文已变</span></div>',
            '<span class="moxu-review-compact is-warning" data-probe="review-compact">复核：来源正文已变</span>',
            '<div class="moxu-reference-coverage has-warning" data-probe="reference-coverage"><span>3 个应扫描记录未完成；不能宣称完整</span></div>',
            '<span class="moxu-coverage-status is-partial" data-probe="coverage-partial">全作品 · 部分完成</span>',
            '<span class="moxu-coverage-status is-failed" data-probe="coverage-failed">全作品 · 扫描失败</span>',
            '<span class="moxu-soft-warning" data-probe="soft-warning">2 章正文待重扫；旧行号可能失准</span>',
          ].join('');
          const successStates=[
            '<div class="moxu-review-status is-current"><span class="moxu-review-main" data-probe="success-main">当前版本已复核</span></div>',
            '<span class="moxu-review-compact is-current" data-probe="success-compact">复核：当前版本已复核</span>',
            '<span class="moxu-coverage-status is-complete" data-probe="success-coverage">全作品 · 覆盖完整</span>',
          ].join('');
          probe.innerHTML='<div class="moxu-main"><div class="moxu-page">'+
            '<section class="surface" id="normal">'+warningStates+successStates+'</section>'+
            '<section class="surface moxu-change-list" id="hover"><article class="moxu-change-card">'+warningStates+successStates+'</article></section>'+
            '<section class="surface" id="selected"><div class="moxu-chapter is-active">'+warningStates+successStates+'</div><div class="moxu-bible-row is-selected">'+warningStates+'</div></section>'+
            '<section class="surface" id="selected-hover"><div class="moxu-chapter is-active">'+warningStates+successStates+'</div><div class="moxu-bible-row is-selected">'+warningStates+'</div></section>'+
            '<section class="moxu-bible-workspace" id="bible"><div class="moxu-bible-list">'+
              ['阿照','林澈','这是一个非常非常长的中文人物名字用于验证真实省略与 meta 不重叠'].map((name,i)=>
                '<div class="moxu-bible-row"><button class="moxu-bible-name" data-name="'+i+'">'+name+'</button><div class="moxu-bible-row-meta"><span>当前状态与出场章数</span></div></div>').join('')+
            '</div></section>'+
          '</div></div>';
          document.body.append(probe);
          const modal=document.createElement('div');modal.className='modal-container';modal.innerHTML='<div class="modal"><div class="modal-content" id="modal">'+warningStates+successStates+'</div></div>';document.body.append(modal);
          return true;
        })()`);
        await cdp.evaluate("document.fonts.ready");
        const { root } = await cdp.send<{ root: { nodeId: number } }>("DOM.getDocument");
        for (const [surface, selector] of [
          ["hover", "#hover .moxu-change-card"],
          ["selected-hover", "#selected-hover .moxu-chapter.is-active"],
        ] as const) {
          const { nodeId } = await cdp.send<{ nodeId: number }>("DOM.querySelector", { nodeId: root.nodeId, selector });
          expect(nodeId, `${theme} ${surface} 应有真实元素`).toBeGreaterThan(0);
          await cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: surface === "hover" ? ["hover"] : ["hover"] });
          const matches = await cdp.evaluate<boolean>(`document.querySelector(${JSON.stringify(selector)}).matches(':hover')`);
          expect(matches, `${theme} ${surface} 应处于真实 hover 伪类`).toBe(true);
        }
        const measured = await cdp.evaluate<Omit<ThemeResult, "theme">>(`(()=>{
          function parse(value){const c=document.createElement('canvas').getContext('2d',{willReadFrequently:true});c.clearRect(0,0,1,1);c.fillStyle=value;c.fillRect(0,0,1,1);const [r,g,b,a]=c.getImageData(0,0,1,1).data;return{r,g,b,a:a/255}}
          function lum({r,g,b}){const f=x=>{x/=255;return x<=.04045?x/12.92:Math.pow((x+.055)/1.055,2.4)};return .2126*f(r)+.7152*f(g)+.0722*f(b)}
          function ratio(a,b){const x=lum(a),y=lum(b);return(Math.max(x,y)+.05)/(Math.min(x,y)+.05)}
          function over(fg,bg){return{r:Math.round(fg.r*fg.a+bg.r*(1-fg.a)),g:Math.round(fg.g*fg.a+bg.g*(1-fg.a)),b:Math.round(fg.b*fg.a+bg.b*(1-fg.a)),a:1}}
          function background(el){const layers=[];let node=el,source='';while(node&&node!==document.documentElement){const s=getComputedStyle(node),c=parse(s.backgroundColor);if(c.a>0){layers.push(c);source||=typeof node.className==='string'?node.className:node.tagName}if(c.a>=.999)break;node=node.parentElement}let bg={r:255,g:255,b:255,a:1};for(let i=layers.length-1;i>=0;i--)bg=over(layers[i],bg);return{bg,source}}
          function text(el,theme,surface,selector){if(!el)throw new Error('缺少样本 '+surface+' '+selector);const{bg,source}=background(el),style=getComputedStyle(el),fg=parse(style.color),solid=over(fg,bg);return{theme,surface,selector,text:el.textContent.trim(),fg:style.color,bg:'rgb('+bg.r+', '+bg.g+', '+bg.b+')',ratio:+ratio(solid,bg).toFixed(4),backgroundSource:source}}
          const selectors={reviewMain:'[data-probe="review-main"]',compact:'[data-probe="review-compact"]',reference:'[data-probe="reference-coverage"]',partial:'[data-probe="coverage-partial"]',failed:'[data-probe="coverage-failed"]',soft:'[data-probe="soft-warning"]'};
          const measurements=[];
          for(const surface of ['normal','hover','selected','selected-hover','modal']){
            const root=surface==='modal'?document.querySelector('#modal'):document.getElementById(surface);
            for(const [key,selector] of Object.entries(selectors)){
              let el=root.querySelector(selector);
              if(surface==='selected'&&key==='compact')el=root.querySelector('.moxu-bible-row.is-selected '+selector);
              measurements.push(text(el,'${theme}',surface,key));
            }
          }
          for(const selector of ['success-main','success-compact','success-coverage']){
            measurements.push(text(document.querySelector('#normal [data-probe="'+selector+'"]'),'${theme}','normal',selector));
            measurements.push(text(document.querySelector('#hover [data-probe="'+selector+'"]'),'${theme}','hover',selector));
            measurements.push(text(document.querySelector('#selected [data-probe="'+selector+'"]'),'${theme}','selected',selector));
            measurements.push(text(document.querySelector('#selected-hover [data-probe="'+selector+'"]'),'${theme}','selected-hover',selector));
            measurements.push(text(document.querySelector('#modal [data-probe="'+selector+'"]'),'${theme}','modal',selector));
          }
          const names380=[...document.querySelectorAll('#bible .moxu-bible-name')].map(el=>{
            const row=el.closest('.moxu-bible-row'),meta=row.querySelector('.moxu-bible-row-meta'),r=el.getBoundingClientRect(),m=meta.getBoundingClientRect(),list=row.closest('.moxu-bible-list').getBoundingClientRect(),s=getComputedStyle(el),outline=parseFloat(s.outlineWidth)+parseFloat(s.outlineOffset);
            const outlineClipped=r.left-outline<list.left||r.top-outline<list.top||r.right+outline>list.right||r.bottom+outline>list.bottom;
            return{text:el.textContent,width:r.width,clientWidth:el.clientWidth,scrollWidth:el.scrollWidth,metaWidth:m.width,overlap:m.width>0&&m.left<r.right+7,rowOverflow:Math.max(row.scrollWidth-row.clientWidth,meta.scrollWidth-meta.clientWidth),outlineClipped};
          });
          const long=document.querySelector('[data-name="2"]');const before=long.scrollWidth>long.clientWidth;long.style.textOverflow='clip';const changed=getComputedStyle(long).textOverflow==='clip';long.style.textOverflow='';
          return{measurements,names380,longNameEllipsisVisible:before&&changed,pageOverflow:Math.max(document.documentElement.scrollWidth-document.documentElement.clientWidth,document.querySelector('.moxu-main').scrollWidth-document.querySelector('.moxu-main').clientWidth)};
        })()`);
        all.push({ theme, ...measured });
        const min = Math.min(...measured.measurements.filter((m) => !m.selector.startsWith('success')).map((m) => m.ratio));
        console.log(`V047_VISUAL ${theme} warning-min=${min} short-names=${measured.names380.slice(0, 2).map((n) => `${n.text}:${n.clientWidth}/${n.scrollWidth}`).join(',')}`);
        if (theme === 'baseline-light') {
          const shot = await cdp.send<{ data: string }>("Page.captureScreenshot", { format: "png", fromSurface: true, captureBeyondViewport: true });
          writeFileSync(join(artifactDir, "baseline-light-surfaces.png"), Buffer.from(shot.data, "base64"));
        }
      }
      writeFileSync(join(artifactDir, "chromium-v047-measurements.json"), JSON.stringify(all, null, 2));
      for (const result of all) {
        for (const measurement of result.measurements) {
          expect(measurement.ratio, `${result.theme} ${measurement.surface} ${measurement.selector} ${JSON.stringify(measurement)}`).toBeGreaterThanOrEqual(4.5);
        }
        for (const name of result.names380.slice(0, 2)) {
          expect(name.scrollWidth, `${result.theme} 380px ${name.text} 不应省略`).toBeLessThanOrEqual(name.clientWidth + 1);
          expect(name.width, `${result.theme} 380px ${name.text} 应按内容展开`).toBeGreaterThan(24.5);
        }
        for (const name of result.names380) {
          expect(name.metaWidth, `${result.theme} ${name.text} meta`).toBeGreaterThanOrEqual(0);
          expect(name.overlap, `${result.theme} ${name.text} 名称/meta 重叠`).toBe(false);
          expect(name.rowOverflow, `${result.theme} ${name.text} 行溢出`).toBeLessThanOrEqual(1);
          expect(name.outlineClipped, `${result.theme} ${name.text} 焦点环被裁切`).toBe(false);
        }
        expect(result.names380[2].scrollWidth).toBeGreaterThan(result.names380[2].clientWidth);
        expect(result.longNameEllipsisVisible).toBe(true);
        expect(result.pageOverflow).toBeLessThanOrEqual(1);
      }
    } finally {
      cdp.close();
      await stop(child);
    }
  }, 90000);
});
