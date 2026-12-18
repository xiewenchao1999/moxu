// @vitest-environment node

import { describe, expect, it } from "vitest";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { get as httpGet } from "node:http";
import WebSocket from "ws";

const browserCandidates = [
  process.env.CHROME_BIN,
  "/opt/google/chrome/chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].filter((path): path is string => Boolean(path));
const browser = browserCandidates.find((path) => existsSync(path));
const browserIt = browser ? it : it.skip;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const artifactDir = process.env.MOXU_V044_ARTIFACT_DIR
  ? resolve(process.env.MOXU_V044_ARTIFACT_DIR)
  : resolve(process.cwd(), "test-results/v044");

interface CdpMessage { id?: number; result?: unknown; error?: { message: string }; method?: string; params?: unknown }

class Cdp {
  private nextId = 1;
  private pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  private constructor(private socket: WebSocket) {
    socket.on("message", (data) => {
      const message = JSON.parse(String(data)) as CdpMessage;
      if (!message.id) return;
      const handler = this.pending.get(message.id);
      if (!handler) return;
      this.pending.delete(message.id);
      if (message.error) handler.reject(new Error(message.error.message));
      else handler.resolve(message.result);
    });
  }
  static async connect(url: string): Promise<Cdp> {
    const socket = new WebSocket(url);
    await new Promise<void>((resolve, reject) => {
      socket.once("open", () => resolve());
      socket.once("error", (error) => reject(error));
    });
    return new Cdp(socket);
  }
  send<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP 超时：${method}`));
      }, 8000);
      this.pending.set(id, {
        resolve: (value) => { clearTimeout(timer); resolve(value as T); },
        reject: (error) => { clearTimeout(timer); reject(error); },
      });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }
  async evaluate<T = unknown>(expression: string): Promise<T> {
    const result = await this.send<{
      result: { value?: T; description?: string };
      exceptionDetails?: { text: string; exception?: { description?: string } };
    }>("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    }
    return result.result.value as T;
  }
  close() { this.socket.close(); }
}

function httpJson<T>(port: number, path: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const request = httpGet({ host: "127.0.0.1", port, path }, (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => { body += chunk; });
      response.on("end", () => {
        try { resolve(JSON.parse(body) as T); } catch (error) { reject(error); }
      });
    });
    request.on("error", reject);
    request.setTimeout(800, () => request.destroy());
  });
}

async function launchChrome(profile: string, port: number, initialUrl: string): Promise<{ chrome: ChildProcess; cdp: Cdp }> {
  const child = spawn(browser!, [
    "--headless=new", "--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu", "--hide-scrollbars",
    "--force-color-profile=srgb", "--font-render-hinting=none",
    `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--window-size=1920,1080",
    "--no-first-run", "--no-default-browser-check", initialUrl,
  ], { stdio: "ignore" });
  let version: { webSocketDebuggerUrl?: string } | undefined;
  for (let i = 0; i < 60; i++) {
    try {
      version = await httpJson<{ webSocketDebuggerUrl?: string }>(port, "/json/version");
      if (version.webSocketDebuggerUrl) break;
    } catch { /* Chrome 尚未监听。 */ }
    await sleep(100);
  }
  if (!version?.webSocketDebuggerUrl) {
    child.kill("SIGTERM");
    throw new Error("无法连接临时 Chrome CDP");
  }
  const pages = await httpJson<Array<{ type: string; webSocketDebuggerUrl: string }>>(port, "/json/list");
  const page = pages.find((item) => item.type === "page")!;
  const cdp = await Cdp.connect(page.webSocketDebuggerUrl);
  await cdp.send("Runtime.enable");
  await cdp.send("DOM.enable");
  await cdp.send("CSS.enable");
  await cdp.send("Page.enable");
  return { chrome: child, cdp };
}

async function stopChrome(child: ChildProcess) {
  if (child.exitCode === null) {
    const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
    child.kill("SIGTERM");
    await Promise.race([exited, sleep(2000)]);
    if (child.exitCode === null) child.kill("SIGKILL");
  }
}

interface TextMeasurement {
  color: string;
  background: string;
  backgroundSource: string;
  ratio: number;
  text: string;
}

interface NameWidth {
  width: number;
  height: number;
  overflow: number;
  nameLeft: number;
  nameRight: number;
  metaLeft: number;
  metaWidth: number;
  metaRight: number;
  rowLeft: number;
  rowWidth: number;
  rowRight: number;
  nameFlex: string;
  metaFlex: string;
  metaMinWidth: string;
}

interface NameMeasurement {
  text: string;
  width: number;
  height: number;
  display: string;
  textAlign: string;
  lineHeight: string;
  padding: string;
  overflow: string;
  textOverflow: string;
  whiteSpace: string;
  clientWidth: number;
  scrollWidth: number;
  firstCharacterLeft: number;
  buttonLeft: number;
  firstCharacterPreserved: boolean;
  widths: Record<string, NameWidth>;
  focus: {
    outlineStyle: string;
    outlineWidth: string;
    outlineOffset: string;
    visible: boolean;
    outlineOutsideList: boolean;
    button: { left: number; top: number; right: number; bottom: number };
    listClip: { left: number; top: number; right: number; bottom: number };
  } | null;
}

interface ThemeResult {
  theme: string;
  warnings: Record<string, TextMeasurement>;
  success: Record<string, TextMeasurement>;
  legacyWarning: TextMeasurement & { unchanged: boolean };
  names: NameMeasurement[];
  ellipsisPixelsDiffer: boolean;
  ellipsisRightEdgePixelsDiffer: boolean;
  screenshot?: string;
}

const warningSelectors = {
  "review-main": ".moxu-review-status.is-warning .moxu-review-main",
  "review-compact": ".moxu-review-compact.is-warning",
  "reference-coverage": ".moxu-reference-coverage.has-warning",
  "coverage-partial": ".moxu-coverage-status.is-partial",
  "coverage-failed": ".moxu-coverage-status.is-failed",
  "soft-warning": ".moxu-soft-warning",
} as const;

const successSelectors = {
  "review-main-current": ".moxu-review-status.is-current .moxu-review-main",
  "review-compact-current": ".moxu-review-compact.is-current",
  "coverage-complete": ".moxu-coverage-status.is-complete",
} as const;

describe("DR-v043-01/02：v0.4.4 最小样式契约与文字原因", () => {
  it("人物名使用 block/left/20px 行高/2px padding；指定 warning 局部混合且未改全局令牌", () => {
    const css = readFileSync(resolve(process.cwd(), "styles.css"), "utf8");
    const name = /\.moxu-view \.moxu-bible-name\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(name).toMatch(/display:\s*block/);
    expect(name).toMatch(/text-align:\s*left/);
    expect(name).toMatch(/line-height:\s*20px/);
    expect(name).toMatch(/padding:\s*2px/);
    expect(name).toMatch(/min-width:\s*24px/);
    expect(name).toMatch(/min-height:\s*24px/);
    expect(name).toMatch(/flex:\s*0 1 auto/);
    expect(name).toMatch(/overflow:\s*hidden/);
    expect(name).toMatch(/text-overflow:\s*ellipsis/);
    expect(name).toMatch(/white-space:\s*nowrap/);
    expect(name).not.toMatch(/inline-flex|justify-content|align-items/);

    const expected = "color: color-mix(in srgb, var(--text-warning, var(--moxu-color-warning)) 35%, var(--text-normal));";
    for (const selector of [
      ":is(.moxu-view, .modal) .moxu-soft-warning",
      ".moxu-review-status.is-warning .moxu-review-main",
      ".moxu-review-compact.is-warning",
      ".moxu-reference-coverage.has-warning",
    ]) {
      const rule = new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{([^}]*)\\}`).exec(css);
      expect(rule?.[1], selector).toContain(expected);
    }
    const failed = /\.moxu-coverage-status\.is-partial,\s*\.moxu-coverage-status\.is-failed\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(failed).toContain(expected);
    expect(css).toContain("--moxu-color-warning: var(--color-orange, var(--text-warning, var(--color-accent)));");
    expect(css.match(/\.moxu-goal-warning\s*\{[^}]*45%/g)).toHaveLength(1);
    const meta = /\.moxu-view \.moxu-bible-row-meta\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(meta).toMatch(/flex:\s*1 1 0/);
    expect(meta).toMatch(/min-width:\s*0/);
    expect(css).toMatch(/\.moxu-overdue-note\s*\{[^}]*color:\s*var\(--moxu-color-warning\)/);
    // v0.4.5 起，三条 v0.4 success 按设计裁定使用 35% success + 65% normal。
    for (const selector of [
      ".moxu-review-status.is-current .moxu-review-main",
      ".moxu-review-compact.is-current",
      ".moxu-coverage-status.is-complete",
    ]) {
      const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const rule = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`).exec(css);
      expect(rule?.[1], selector).toContain("color: color-mix(in srgb, var(--moxu-color-success, var(--text-success)) 35%, var(--text-normal));");
    }

    const review = readFileSync(resolve(process.cwd(), "src/ui/review-ui.ts"), "utf8");
    expect(review).toContain('"字段已变"');
    expect(review).toContain('"来源正文已变"');
    expect(review).toContain('"当前版本已复核"');
    const reference = readFileSync(resolve(process.cwd(), "src/ui/reference-ui.ts"), "utf8");
    expect(reference).toContain("不能宣称全部显式引用已列出");
    const checks = readFileSync(resolve(process.cwd(), "src/ui/checks-ui.ts"), "utf8");
    expect(checks).toContain("扫描未完成");
    expect(checks).toContain("覆盖完整");
  });
});

describe("DR-v043-01/02：真实 Chromium 视觉省略、焦点环与六主题对比度", () => {
  browserIt("316/380/700/1100/1600 无横向溢出；warning 在主/次背景 ≥4.5；success 同步抽测", async () => {
    if (!browser) return;
    const minimalPath = process.env.MOXU_MINIMAL_CSS || "/tmp/obsidian-minimal-theme.css";
    const baselinePath = process.env.MOXU_BASELINE_CSS || "/tmp/obsidian-baseline-theme.css";
    const minimal = existsSync(minimalPath) ? readFileSync(minimalPath, "utf8") : "";
    const baseline = existsSync(baselinePath) ? readFileSync(baselinePath, "utf8") : "";
    if (process.env.MOXU_REQUIRE_ALL_THEMES === "1") {
      expect(minimal, `需要 Minimal CSS：${minimalPath}`).not.toBe("");
      expect(baseline, `需要 Baseline CSS：${baselinePath}`).not.toBe("");
    }
    const profile = join(tmpdir(), `moxu-v044-profile-${process.pid}-${Date.now()}`);
    const dir = join(tmpdir(), `moxu-v044-${process.pid}-${Date.now()}`);
    mkdirSync(profile, { recursive: true });
    mkdirSync(dir, { recursive: true });
    mkdirSync(artifactDir, { recursive: true });
    const htmlFile = join(dir, "style.html");
    const css = readFileSync(resolve(process.cwd(), "styles.css"), "utf8");
    const defaultVars = {
      light: {
        "--background-primary": "rgb(255,255,255)", "--background-primary-alt": "rgb(250,250,250)",
        "--background-secondary": "rgb(246,246,246)", "--background-secondary-alt": "rgb(239,239,239)",
        "--background-modifier-border": "rgb(228,228,228)", "--background-modifier-border-focus": "rgb(138,92,245)",
        "--background-modifier-hover": "rgba(0,0,0,.06)",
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
    const html = `<!doctype html><html><head><style id="theme-vars"></style><style id="theme-css"></style><style>
      *{box-sizing:border-box}html,body{margin:0;padding:0}body{background:var(--background-primary)}
      #probe-host{width:1876px}.probe-stack{display:flex;flex-direction:column;gap:12px}
      .probe-secondary{padding:12px 0}.moxu-bible-detail{min-width:0}
    </style><style id="moxu-css"></style></head><body><pre id="result">pending</pre><script>
      const defaultVars = ${JSON.stringify(defaultVars)};
      const hostLight = {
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
      const themes = {
        "default-light": { vars: defaultVars.light, theme: "light", preset: "", css: "" },
        "default-dark": { vars: defaultVars.dark, theme: "dark", preset: "", css: "" },
        ...(${JSON.stringify(minimal)} ? { "minimal-light": { theme: "light", preset: "minimal-default-light", css: ${JSON.stringify(minimal)} }, "minimal-dark": { theme: "dark", preset: "minimal-default-dark", css: ${JSON.stringify(minimal)} } } : {}),
        ...(${JSON.stringify(baseline)} ? { "baseline-light": { theme: "light", preset: "baseline-light", vars: hostLight, css: ${JSON.stringify(baseline)} }, "baseline-dark": { theme: "dark", preset: "baseline-dark", vars: hostLight, css: ${JSON.stringify(baseline)} } } : {}),
      };
      window.__themes = themes;
    </script></body></html>`;
    writeFileSync(htmlFile, html);
    const port = 19444;
    const { chrome, cdp } = await launchChrome(profile, port, `file://${htmlFile}`);
    try {
      let styleReady = false;
      for (let i = 0; i < 50 && !styleReady; i++) {
        try { styleReady = await cdp.evaluate<boolean>(`document.readyState === 'complete' && !!document.getElementById('moxu-css')`); } catch { /* 页面导航尚未提交。 */ }
        if (!styleReady) await sleep(100);
      }
      expect(styleReady, "测试 HTML 与样式节点应就绪").toBe(true);
      await cdp.evaluate(`document.getElementById('moxu-css').textContent = ${JSON.stringify(css)}`);
      const themeNames = await cdp.evaluate<string[]>(`Object.keys(window.__themes)`);
      if (process.env.MOXU_REQUIRE_ALL_THEMES === "1") expect(themeNames).toHaveLength(6);
      const results: ThemeResult[] = [];
      for (const theme of themeNames) {
        await cdp.evaluate(`(()=>{
          const t=window.__themes[${JSON.stringify(theme)}];
          document.documentElement.className='theme-'+t.theme+' '+t.preset;
          document.body.className='theme-'+t.theme+' '+t.preset;
          document.getElementById('theme-vars').textContent=t.vars?':root{'+Object.entries(t.vars).map(([k,v])=>k+':'+v).join(';')+'}':'';
          document.getElementById('theme-css').textContent=t.css;
          document.getElementById('probe-host')?.remove();
          const host=document.createElement('div');host.id='probe-host';host.className='moxu-view';
          host.style.setProperty('--font-interface','"Noto Sans CJK SC", "Microsoft YaHei", sans-serif');
          const states=[
            '<div class="moxu-review-status is-warning"><span class="moxu-review-main" data-state="review-main">字段已变；来源正文已变</span></div>',
            '<span class="moxu-review-compact is-warning" data-state="review-compact">复核：来源正文已变</span>',
            '<div class="moxu-reference-coverage has-warning" data-state="reference-coverage"><span>3 个应扫描记录未完成；不能宣称完整</span></div>',
            '<span class="moxu-coverage-status is-partial" data-state="coverage-partial">全作品 · 部分完成</span>',
            '<span class="moxu-coverage-status is-failed" data-state="coverage-failed">全作品 · 扫描失败</span>',
            '<span class="moxu-soft-warning" data-state="soft-warning">2 章正文待重扫；旧行号可能失准</span>',
            '<div class="moxu-review-status is-current"><span class="moxu-review-main" data-state="review-main-current">当前版本已复核</span></div>',
            '<span class="moxu-review-compact is-current" data-state="review-compact-current">复核：当前版本已复核</span>',
            '<span class="moxu-coverage-status is-complete" data-state="coverage-complete">全作品 · 覆盖完整</span>',
            '<div class="moxu-overdue-note" data-state="legacy-warning">旧页面逾期提醒</div><span id="raw-warning" style="color:var(--moxu-color-warning)">原始 warning</span>',
          ].join('');
          host.innerHTML='<div class="moxu-main"><div class="moxu-page"><div class="probe-stack">'+
            '<section class="moxu-panel" id="surface-primary"><div class="probe-stack">'+states+'</div></section>'+
            '<section class="probe-secondary" id="surface-secondary"><div class="probe-stack">'+states+'</div></section>'+
            '<section class="moxu-bible-workspace" id="bible-workspace"><div class="moxu-bible-list" id="bible-list">'+
              ['照','阿照','林澈','这是一个非常非常长的中文人物名字用于验证可视省略号和姓名开头保留'].map((name,index)=>
                '<div class="moxu-bible-row'+(index===0?' is-selected':'')+'"><button type="button" class="moxu-bible-name" data-name-index="'+index+'">'+name+'</button><div class="moxu-bible-row-meta"><span>正在查阅旧册与潮灾记录</span><span>出场 12 章</span></div></div>'
              ).join('')+
            '</div><div class="moxu-bible-detail"><p>人物详情与显式引用</p></div></section>'+
          '</div></div></div>';
          document.body.append(host);
          return true;
        })()`);
        await cdp.evaluate(`document.fonts.ready`);
        const measured = await cdp.evaluate<ThemeResult>(`(()=>{
          const view=document.querySelector('#probe-host');
          function parseColor(value){
            const canvas=document.createElement('canvas');canvas.width=1;canvas.height=1;
            const c=canvas.getContext('2d',{willReadFrequently:true});c.clearRect(0,0,1,1);c.fillStyle='#000';c.fillStyle=value;c.fillRect(0,0,1,1);
            const [r,g,b,a]=c.getImageData(0,0,1,1).data;return {r,g,b,a:a/255};
          }
          function lum({r,g,b}){const f=x=>{x/=255;return x<=.04045?x/12.92:Math.pow((x+.055)/1.055,2.4)};return .2126*f(r)+.7152*f(g)+.0722*f(b)}
          function ratio(a,b){const x=lum(a),y=lum(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)}
          function over(fg,bg){return {r:Math.round(fg.r*fg.a+bg.r*(1-fg.a)),g:Math.round(fg.g*fg.a+bg.g*(1-fg.a)),b:Math.round(fg.b*fg.a+bg.b*(1-fg.a)),a:1}}
          function background(el){
            const layers=[];let node=el,source='';
            while(node&&node!==document.documentElement){
              const style=getComputedStyle(node),color=parseColor(style.backgroundColor);
              if(color.a>0){layers.push(color);if(!source)source=node.className&&typeof node.className==='string'?node.className:node.tagName.toLowerCase()}
              if(color.a>=.999)break;
              node=node.parentElement;
            }
            let bg={r:255,g:255,b:255,a:1};
            for(let i=layers.length-1;i>=0;i--)bg=over(layers[i],bg);
            return {bg,source};
          }
          function text(el){
            const {bg,source}=background(el),fg=parseColor(getComputedStyle(el).color),solid=over(fg,bg);
            return {color:getComputedStyle(el).color,background:'rgb('+bg.r+', '+bg.g+', '+bg.b+')',backgroundSource:source,ratio:+ratio(solid,bg).toFixed(4),text:el.textContent.trim()};
          }
          const warnings={},success={};
          for(const [key,selector] of Object.entries(${JSON.stringify(warningSelectors)})){
            const el=document.querySelector('#surface-primary '+selector);warnings[key+':primary']=text(el);
            const secondary=document.querySelector('#surface-secondary '+selector);warnings[key+':secondary']=text(secondary);
          }
          for(const [key,selector] of Object.entries(${JSON.stringify(successSelectors)})){
            const el=document.querySelector('#surface-primary '+selector);success[key+':primary']=text(el);
            const secondary=document.querySelector('#surface-secondary '+selector);success[key+':secondary']=text(secondary);
          }
          const legacy=text(document.querySelector('.moxu-overdue-note'));
          legacyWarning={...legacy,unchanged:getComputedStyle(document.querySelector('.moxu-overdue-note')).color===getComputedStyle(document.querySelector('#raw-warning')).color};
          const names=[...document.querySelectorAll('.moxu-bible-name')].map((el,index)=>{
            const style=getComputedStyle(el),range=document.createRange();range.selectNodeContents(el);
            const firstRange=document.createRange();firstRange.setStart(el.firstChild,0);firstRange.setEnd(el.firstChild,1);
            const first=firstRange.getBoundingClientRect(),rect=el.getBoundingClientRect();
            return {text:el.textContent,width:rect.width,height:rect.height,display:style.display,textAlign:style.textAlign,lineHeight:style.lineHeight,padding:style.padding,overflow:style.overflow,textOverflow:style.textOverflow,whiteSpace:style.whiteSpace,clientWidth:el.clientWidth,scrollWidth:el.scrollWidth,firstCharacterLeft:first.left,buttonLeft:rect.left+parseFloat(style.borderLeftWidth||'0'),firstCharacterPreserved:Math.abs(first.left-(rect.left+parseFloat(style.paddingLeft||'0')))<1.5,widths:{},focus:null};
          });
          function measureWidth(width){
            view.style.width=width+'px';
            document.querySelector('#bible-workspace').classList.toggle('is-narrow',width<=900);
            const main=document.querySelector('.moxu-main'),page=document.querySelector('.moxu-page'),list=document.querySelector('#bible-list');
            const overflow=Math.max(view.scrollWidth-view.clientWidth,main.scrollWidth-main.clientWidth,page.scrollWidth-page.clientWidth,list.scrollWidth-list.clientWidth);
            for(const [index,item] of names.entries()){
              const row=document.querySelectorAll('.moxu-bible-row')[index],meta=row.querySelector('.moxu-bible-row-meta'),button=row.querySelector('.moxu-bible-name');
              const mr=meta.getBoundingClientRect(),rr=row.getBoundingClientRect(),nr=button.getBoundingClientRect(),ms=getComputedStyle(meta),ns=getComputedStyle(button);
              item.widths[width]={width:nr.width,height:nr.height,overflow,nameLeft:nr.left,nameRight:nr.right,metaLeft:mr.left,metaWidth:mr.width,metaRight:mr.right,rowLeft:rr.left,rowWidth:rr.width,rowRight:rr.right,nameFlex:ns.flex,metaFlex:ms.flex,metaMinWidth:ms.minWidth};
            }
            return {overflow};
          }
          for(const width of [316,380,700,1100,1600])measureWidth(width);
          view.style.width='380px';document.querySelector('#bible-workspace').classList.add('is-narrow');
          return {theme:${JSON.stringify(theme)},warnings,success,legacyWarning,names,ellipsisPixelsDiffer:false,ellipsisRightEdgePixelsDiffer:false};
        })()`);

        // 每个名称都强制 :focus-visible，核对 outline 与列表 overflow 裁剪边界。
        const { root } = await cdp.send<{ root: { nodeId: number } }>("DOM.getDocument");
        for (const [index, name] of measured.names.entries()) {
          await cdp.evaluate(`document.querySelector('[data-name-index="${index}"]').focus()`);
          const { nodeId } = await cdp.send<{ nodeId: number }>("DOM.querySelector", { nodeId: root.nodeId, selector: `[data-name-index="${index}"]` });
          await cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: ["focus", "focus-visible"] });
          name.focus = await cdp.evaluate<NonNullable<NameMeasurement["focus"]>>(`(()=>{
            const el=document.querySelector('[data-name-index="${index}"]'),list=document.querySelector('#bible-list'),style=getComputedStyle(el),r=el.getBoundingClientRect(),l=list.getBoundingClientRect();
            const offset=parseFloat(style.outlineOffset),width=parseFloat(style.outlineWidth),spread=offset+width;
            const clip={left:l.left+parseFloat(getComputedStyle(list).borderLeftWidth),top:l.top+parseFloat(getComputedStyle(list).borderTopWidth),right:l.right-parseFloat(getComputedStyle(list).borderRightWidth),bottom:l.bottom-parseFloat(getComputedStyle(list).borderBottomWidth)};
            const outline={left:r.left-spread,top:r.top-spread,right:r.right+spread,bottom:r.bottom+spread};
            return {outlineStyle:style.outlineStyle,outlineWidth:style.outlineWidth,outlineOffset:style.outlineOffset,visible:el.matches(':focus-visible'),outlineOutsideList:outline.left<clip.left||outline.top<clip.top||outline.right>clip.right||outline.bottom>clip.bottom,button:{left:r.left,top:r.top,right:r.right,bottom:r.bottom},listClip:clip};
          })()`);
          await cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: [] });
        }
        // 隐藏无关状态区并固定取景，避免多次 focus 后页面滚动影响截图比对。
        await cdp.evaluate(`(()=>{for(const el of document.querySelectorAll('#surface-secondary,#surface-primary'))el.style.display='none';document.querySelector('#bible-workspace').style.width='380px';window.scrollTo(0,0);return true})()`);
        await sleep(80);
        // 同一长按钮仅切换 text-overflow，比较右缘像素；若省略号被绘制，两种结果必然不同。
        const longHandle = await cdp.evaluate<{ x: number; y: number; width: number; height: number }>(`(()=>{const r=document.querySelector('[data-name-index="3"]').getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}})()`);
        const clip = { x: longHandle.x, y: longHandle.y, width: longHandle.width, height: longHandle.height, scale: 2 };
        const shotEllipsis = await cdp.send<{ data: string }>("Page.captureScreenshot", { format: "png", clip, fromSurface: true, captureBeyondViewport: true });
        await cdp.evaluate(`document.querySelector('[data-name-index="3"]').style.textOverflow='clip'`);
        const shotClip = await cdp.send<{ data: string }>("Page.captureScreenshot", { format: "png", clip, fromSurface: true, captureBeyondViewport: true });
        const compare = await cdp.evaluate<{ all: boolean; right: boolean }>(`(async()=>{
          async function pixels(data){const img=new Image();img.src='data:image/png;base64,'+data;await img.decode();const c=document.createElement('canvas');c.width=img.width;c.height=img.height;const ctx=c.getContext('2d',{willReadFrequently:true});ctx.drawImage(img,0,0);return {data:ctx.getImageData(0,0,c.width,c.height).data,width:c.width,height:c.height}}
          const a=await pixels(${JSON.stringify(shotEllipsis.data)}),b=await pixels(${JSON.stringify(shotClip.data)});
          let all=false,right=false;const rightStart=a.width-Math.round(18*2)*4;
          for(let y=0;y<a.height;y++)for(let x=0;x<a.width;x++){const i=(y*a.width+x)*4;if(Math.abs(a.data[i]-b.data[i])+Math.abs(a.data[i+1]-b.data[i+1])+Math.abs(a.data[i+2]-b.data[i+2])>12){all=true;if(x>=a.width-36)right=true}}
          return {all,right};
        })()`);
        measured.ellipsisPixelsDiffer = compare.all;
        measured.ellipsisRightEdgePixelsDiffer = compare.right;
        await cdp.evaluate(`document.querySelector('[data-name-index="3"]').style.textOverflow=''`);

        await cdp.evaluate(`(()=>{for(const el of document.querySelectorAll('#surface-secondary,#surface-primary'))el.style.display='none';document.querySelector('#bible-workspace').style.width='380px';return true})()`);
        const listRect = await cdp.evaluate<{ x: number; y: number; width: number; height: number }>(`(()=>{const r=document.querySelector('#bible-list').getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}})()`);
        const screenshot = await cdp.send<{ data: string }>("Page.captureScreenshot", {
          format: "png", fromSurface: true,
          clip: { x: Math.max(0, listRect.x - 4), y: Math.max(0, listRect.y - 4), width: listRect.width + 8, height: listRect.height + 8, scale: 2 },
          captureBeyondViewport: true,
        });
        const file = `bible-long-${theme}.png`;
        writeFileSync(join(artifactDir, file), Buffer.from(screenshot.data, "base64"));
        measured.screenshot = file;
        results.push(measured);
      }

      writeFileSync(join(artifactDir, "chromium-v044-measurements.json"), JSON.stringify(results, null, 2));
      for (const result of results) {
        for (const [key, measurement] of Object.entries(result.warnings)) {
          expect(measurement.ratio, `${result.theme} ${key} ${JSON.stringify(measurement)}`).toBeGreaterThanOrEqual(4.5);
          expect(measurement.text.length, `${result.theme} ${key} 必须保留文字原因`).toBeGreaterThanOrEqual(4);
        }
        for (const name of result.names) {
          expect(name.display, result.theme).toBe("block");
          expect(name.textAlign, result.theme).toBe("left");
          expect(name.lineHeight, result.theme).toBe("20px");
          expect(name.padding, result.theme).toBe("2px");
          expect(name.width, `${result.theme} ${name.text}`).toBeGreaterThanOrEqual(24);
          expect(name.height, `${result.theme} ${name.text}`).toBeGreaterThanOrEqual(24);
          expect(name.firstCharacterPreserved, `${result.theme} ${name.text} 应保留开头`).toBe(true);
          const isShortName = name.text === "阿照" || name.text === "林澈" || name.text === "照";
          if (name.text === "阿照" || name.text === "林澈") {
            expect(name.scrollWidth, `${result.theme} 380px ${name.text} 不应省略`).toBeLessThanOrEqual(name.clientWidth + 1);
            expect(name.widths[380].width, `${result.theme} 380px ${name.text} 应按内容展开`).toBeGreaterThan(24.5);
          }
          for (const width of [316, 380, 700, 1100, 1600]) {
            const geometry = name.widths[width];
            expect(geometry.width, `${result.theme}@${width} ${name.text}`).toBeGreaterThanOrEqual(24);
            expect(geometry.height, `${result.theme}@${width} ${name.text}`).toBeGreaterThanOrEqual(24);
            expect(geometry.overflow, `${result.theme}@${width} 横向溢出`).toBeLessThanOrEqual(1);
            // v0.4.7：短名必须给 meta 保留空间；长名空间不足时 meta 可收缩到 0。
            if (isShortName) {
              expect(geometry.metaWidth, `${result.theme}@${width} ${name.text} meta 被挤出`).toBeGreaterThan(0);
            }
            expect(geometry.metaWidth, `${result.theme}@${width} meta 不得为负`).toBeGreaterThanOrEqual(0);
            expect(geometry.metaLeft, `${result.theme}@${width} meta 与名称重叠或侵入 gap`).toBeGreaterThanOrEqual(geometry.nameRight + 7);
            expect(geometry.metaRight, `${result.theme}@${width} meta 超出整行`).toBeLessThanOrEqual(geometry.rowRight + 1);
          }
        }
        expect(result.names[3].clientWidth, `${result.theme} 长名应收缩`).toBeLessThan(result.names[3].scrollWidth);
        expect(result.ellipsisPixelsDiffer, `${result.theme} 长名省略号应产生可视差异`).toBe(true);
        expect(result.ellipsisRightEdgePixelsDiffer, `${result.theme} 省略号应绘制在右缘`).toBe(true);
        for (const name of result.names) {
          const focus = name.focus;
          expect(focus?.visible, `${result.theme} ${name.text}`).toBe(true);
          expect(focus?.outlineStyle, result.theme).not.toBe("none");
          expect(focus?.outlineWidth, result.theme).toBe("2px");
          expect(focus?.outlineOffset, result.theme).toBe("1px");
          expect(focus?.outlineOutsideList, `${result.theme} ${name.text} 焦点环被列表裁切`).toBe(false);
        }
        for (const [key, measurement] of Object.entries(result.success)) {
          expect(measurement.ratio, `${result.theme} ${key} ${JSON.stringify(measurement)}`).toBeGreaterThanOrEqual(4.5);
          expect(measurement.text.length, `${result.theme} success 不能只靠颜色`).toBeGreaterThanOrEqual(4);
        }
        expect(result.legacyWarning.unchanged, `${result.theme} 旧逾期 warning 不应被全局换色`).toBe(true);
      }
    } finally {
      cdp.close();
      chrome.kill("SIGTERM");
      await stopChrome(chrome);
    }
  }, 90000);
});
