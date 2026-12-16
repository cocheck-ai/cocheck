import { describe, it } from "node:test";
import { chromeHeadlessArgs } from "./helpers/chrome.ts";
import { servedFor } from "./helpers/v1-served.ts";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { existsSync } from "node:fs";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { connectorRowDoc } from "../src/connector/row-doc.ts";
import { png } from "./helpers/png-writer.ts";

// Opening the split from a box, measured in headless Chrome: the real review shell, review.css, review.js and view-table.js, served by a throwaway http
// server on port 0. Two pictured subjects: a tall single-picture sheet (one picture a side, tabs) and a paged document (one scroll column a side).
// Chrome has its own temp profile; nothing of the user's is read. REVIEW_LAYOUT_ROOT points at another checkout (red runs).
const CHROME = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find(existsSync);
const ROOT = process.env.REVIEW_LAYOUT_ROOT ?? new URL("..", import.meta.url).pathname;
const IMGS = join(new URL("..", import.meta.url).pathname, "test/fixtures/change-first");
const PW = 1200, PH = 2600;
const SHA_B = "b".repeat(64), SHA_A = "a".repeat(64);
const pic = (sha: string) => ({ sha, width: 1224, height: 1584, page: 1 });
const pagedView = {
  change: "k1", file: "report.docx", engine: "LibreOffice", kind: "pages", caveats: [], boxes: [],
  before: [{ id: "before:page1", label: "Before, page 1", picture: pic(SHA_B) }], after: [{ id: "after:page1", label: "After, page 1", picture: pic(SHA_A) }],
  changes: [{ id: "c1", loc: "paragraph 4", kind: "paragraph", parent: null, boxes: [{ side: "before", pane: "before:page1", rect: { x: 129.8, y: 211.1, w: 951.6, h: 57.7 } }, { side: "after", pane: "after:page1", rect: { x: 129.8, y: 211.1, w: 925.3, h: 57.7 } }] }],
};
const card = { place: "", verb: null, before: "This report outlines", after: "This report sets out", text: null, loc: "paragraph 4", full: { before: "This report outlines the delivery approach", after: "This report sets out the delivery approach" } };
const model = {
  task: 7, folder: "work", files: [], actors: [{ id: "main", name: "Claude", chip: "C", color: "#123456" }],
  stops: [{ id: "chg-k1", label: "report.docx", lane: "main", head: "Claude changed report.docx", change: { key: "k1", file: "report.docx", kind: "modified", note: "Changed report.docx.", rowNotes: [], moreNote: null, viewUrl: "/timeline/7/view/k1", secret: false, secretLine: null, failed: null, ask: null, newFile: null, treeBefore: null, treeAfter: null, cards: [card] } }],
};

async function sheetDoc(boxX: number): Promise<{ doc: unknown; img: Buffer }> {
  const img = png(PW, PH, () => [255, 255, 255]), sha = createHash("sha256").update(img).digest("hex");
  const mid = { x: boxX, y: 1500, w: 300, h: 40 };
  const frozen = { spec: "cocheck.changes/2", views: [{ id: "sum", label: "Summary", before: `cpic/${sha}`, after: `cpic/${sha}` }], changes: [{ label: "Data!C3", name: "Total", kind: "content", before: "1", after: "2", boxes: [{ view: "sum", before: mid, after: mid }] }] };
  const row = { connector: "excel", subject: "Book.xlsx", served: { kind: "frozen" as const, ref: createHash("sha256").update(JSON.stringify(frozen)).digest("hex") }, changes: [], caveats: [] };
  const d = await connectorRowDoc(row as never, { before: null, after: null, readFrozen: async () => frozen, readPicture: async (s: string) => (s.slice(5) === sha ? img : undefined) }) as unknown as Record<string, unknown>;
  return { doc: d, img };
}

/** A document of CoCheck's own with a place that is not on a picture (a line): its places cannot all be changes, so it keeps the comment panel. */
const regionView = (({ changes: _c, ...v }) => ({ ...v, engine: "", kind: "picture", boxes: [
  { change: "r1", side: "before", pane: "before:page1", rect: { x: 100, y: 200, w: 300, h: 60 }, confidence: "pixel" },
  { change: "r1", side: "after", pane: "after:page1", rect: { x: 100, y: 200, w: 300, h: 60 }, confidence: "pixel" },
  { change: "r2", side: "after", pane: "after:page1", rect: { x: 800, y: 700, w: 380, h: 60 }, confidence: "pixel" }, { change: "r3", side: "after", pane: "after:page1", line: 1, confidence: "exact" }] }))(pagedView);
type Kind = "sheet" | "sheetright" | "paged" | "regions";
async function rig(t: any, kind: Kind) {
  const { renderReviewShell, REVIEW_CSP } = await import(join(ROOT, "src/timeline/rail/page.ts"));
  const assets = join(ROOT, "src/timeline/rail/assets");
  const sheet = kind === "sheet" || kind === "sheetright" ? await sheetDoc(kind === "sheet" ? 300 : 850) : null;
  const shell = renderReviewShell(7);
  const server = createServer(async (rq, rs) => {
    const u = new URL(rq.url ?? "/", "http://x");
    const send = (type: string, body: string | Buffer, code = 200) => { rs.writeHead(code, { "content-type": type, "content-security-policy": REVIEW_CSP }); rs.end(body); };
    try {
      if (u.pathname === "/") return send("text/html", shell);
      if (u.pathname.startsWith("/timeline-assets/")) {
        const f = u.pathname.slice("/timeline-assets/".length);
        if (/^[\w-]+\.(js|css)$/.test(f) && existsSync(join(assets, f))) return send(f.endsWith(".js") ? "text/javascript" : "text/css", await readFile(join(assets, f)));
        return send("text/plain", "", 204);
      }
      if (sheet && u.pathname.includes("/cpic/")) return send("image/png", sheet.img);
      if (u.pathname.includes("/pdfpage/")) return send("image/png", await readFile(join(IMGS, u.pathname.includes(SHA_B) ? "page1-before.png" : "page1-after.png")));
      if (u.pathname.endsWith("/review/model")) return send("application/json", JSON.stringify(model));
      if (u.pathname.endsWith("/review/status")) return send("application/json", JSON.stringify({ stops: {}, passes: null }));
      if (u.pathname.includes("/view/")) return send("application/json", JSON.stringify(sheet ? sheet.doc : servedFor((kind === "regions" ? regionView : pagedView) as never, model as never, u.pathname)));
      return send("application/json", "{}", 404);
    } catch { send("text/plain", "", 500); }
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => { server.close(); });
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/?t=tok`;
  const dir = await mkdtemp(join(tmpdir(), "cocheck-splitchrome-"));
  const chrome = spawn(CHROME!, chromeHeadlessArgs(join(dir, "profile")), { stdio: "ignore" });
  t.after(() => { chrome.kill(); });
  let port = 0;
  for (let i = 0; i < 100 && !port; i++) { await new Promise((r) => setTimeout(r, 100)); try { port = Number((await readFile(join(dir, "profile", "DevToolsActivePort"), "utf8")).split("\n")[0]); } catch { /* not up yet */ } }
  assert.ok(port, "Chrome did not start");
  const tabs = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()) as { type: string; webSocketDebuggerUrl: string }[];
  const ws = new WebSocket(tabs.find((x) => x.type === "page")!.webSocketDebuggerUrl);
  await new Promise((r) => { ws.onopen = r; });
  let id = 0; const pend: Record<number, (v: any) => void> = {}; const problems: string[] = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(String(e.data));
    if (m.id && pend[m.id]) pend[m.id]!(m.result ?? m.error);
    if (m.method === "Runtime.exceptionThrown") problems.push("exception: " + JSON.stringify(m.params.exceptionDetails).slice(0, 300));
  };
  t.after(() => ws.close());
  const send = (method: string, params: object = {}) => new Promise<any>((r) => { const i = ++id; pend[i] = r; ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (x: string) => { const r = await send("Runtime.evaluate", { expression: x, returnByValue: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails)); return r.result.value; };
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  await send("Runtime.enable"); await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
  const BOX = `document.querySelector('.bx.cf[data-side="after"]')`;
  const HOST = `(document.querySelector('#pa .pscroll')||document.querySelector('#va>.vw[data-pane]:not([hidden])'))`;
  const load = async (rm: boolean) => {
    await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: rm ? "reduce" : "no-preference" }] });
    await send("Page.navigate", { url: base + (rm ? "&rm=1" : "") });
    let n = 0; for (let i = 0; i < 80 && !n; i++) { await wait(200); n = await ev(`document.querySelectorAll('.bx.cf').length`); }
    assert.ok(n >= 1, "the box is drawn");
    for (let i = 0; i < 40; i++) { if (await ev(`[...document.images].every(i=>i.complete)`)) break; await wait(100); }
    await wait(400);
    // bring the box to the middle of its column, so the open starts from a box that is on show
    await ev(`(()=>{const h=${HOST},b=${BOX},r=b.getBoundingClientRect(),s=h.getBoundingClientRect();h.scrollTop+=r.top+r.height/2-(s.top+Math.min(s.height,innerHeight)/2)})()`);
    await wait(300);
  };
  const READ = (): Promise<any> => ev(`(()=>{const R=(e)=>{if(!e)return null;const b=e.getBoundingClientRect();return {l:b.left,t:b.top,w:b.width,h:b.height,cy:b.top+b.height/2}};
    const h=${HOST},vis=(e)=>!!e&&getComputedStyle(e).visibility!=='hidden'&&+getComputedStyle(e).opacity>.5&&e.getBoundingClientRect().width>0;
    const ln=document.querySelector('.mkline path'),pin=document.querySelector('.mkchip .mksf'),bb=document.querySelector('#colb .bx.cf');
    return {box:R(${BOX}),zoom:window.CoCheckStage.at().zoom,pressed:[document.getElementById('zoomval').textContent,document.getElementById('zoomr').value],
      px:window.__px,winY:scrollY,hostTop:h.scrollTop,hostLeft:h.scrollLeft,split:document.getElementById('stage').classList.contains('split'),moving:document.getElementById('stage').classList.contains('moving'),
      line:vis(ln),callout:vis(pin),beforeBox:vis(bb),cell:getComputedStyle(document.getElementById('pa')).transform,colbHidden:document.getElementById('colb').hidden,
      colbStyle:document.getElementById('colb').style.opacity,cellStyle:document.getElementById('pa').style.transform+document.getElementById('pa').style.transformOrigin,
      col:(()=>{const b=h.getBoundingClientRect();return {l:b.left,r:b.left+h.clientWidth}})(),under:(()=>{const b=${BOX}.getBoundingClientRect();const e=isFinite(window.__px)?document.elementFromPoint(window.__px,window.__py):null;return !!e&&(e===${BOX}||${BOX}.contains(e))})()}})()`);
  const click = async () => {
    const b = await ev(`(()=>{const r=${BOX}.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()`);
    await ev(`window.__px=${b.x};window.__py=${b.y};true`);
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: b.x, y: b.y }); await wait(150);
    await ev(`window.__f=[];window.__rec=true;(function tick(){if(!window.__rec)return;const b=${BOX}.getBoundingClientRect();window.__f.push({at:performance.now(),l:b.left,t:b.top,tr:getComputedStyle(document.getElementById('pa')).transform});requestAnimationFrame(tick)})();true`);
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x: b.x, y: b.y, button: "left", clickCount: 1 });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: b.x, y: b.y, button: "left", clickCount: 1 });
  };
  const frames = async (): Promise<any[]> => { await ev(`window.__rec=false;true`); return ev(`window.__f`); };
  const esc = async () => { await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 }); await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 }); };
  const key = async (k: string, code: string, vk: number, text?: string) => { await send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk, ...(text ? { text } : {}) }); await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk }); };
  const open = async () => { await send("Page.navigate", { url: base }); let n = 0; for (let i = 0; i < 80 && !n; i++) { await wait(200); n = await ev(`document.querySelectorAll('#va .bx').length`); } assert.ok(n, "a marked place is drawn"); await wait(600); };
  return { ev, send, wait, open, load, READ, click, frames, esc, key, problems, HOST, BOX };
}

const near = (a: number, b: number, tol: number, what: string) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} vs ${b} (tolerance ${tol})`);

for (const kind of ["sheet", "sheetright", "paged"] as Kind[]) {
  describe(`the split opens from a box on a ${kind}, measured in Chrome`, { skip: CHROME ? false : "no Chrome installed" }, () => {
    it("full motion: both sides end whole at Fit width with the clicked box on show; the after glides on transform only; the line, the before box and the callout come when the move ends; Esc restores the state", async (t) => {
      const r = await rig(t, kind);
      await r.load(false);
      const pre = await r.READ();
      assert.deepEqual(pre.pressed, ["Fit", "0"], "at rest the zoom control shows Fit width");
      await r.click(); await r.wait(100);
      const mid = await r.READ();
      assert.ok(mid.moving, "the move runs: " + JSON.stringify(mid));
      await r.wait(700);
      const frames = await r.frames(), end = await r.READ();
      near(end.box.w / pre.box.w, 0.49, 0.03, "the after is whole in its half");
      assert.ok(end.split && !end.moving, "the split is open and the move is over");
      assert.ok(end.box.l >= end.col.l - 1 && end.box.l + end.box.w <= end.col.r + 1 && end.box.t >= 0 && end.box.t + end.box.h <= 900, "the clicked box is on show in the new column: " + JSON.stringify({ box: end.box, col: end.col }));
      assert.deepEqual(end.pressed, ["Fit", "0"], "still at Fit width");
      assert.equal(end.zoom, pre.zoom);
      assert.ok(end.line && end.callout && end.beforeBox, "the line, the callout and the before box are drawn at the end: " + JSON.stringify(end));
      assert.ok(frames.some((f: any) => f.tr && f.tr !== "none"), "a transform is present mid-move");
      assert.equal(end.cell, "none", "no transform left behind"); assert.equal(end.cellStyle, ""); assert.equal(end.colbStyle, "");
      // frame to frame: the box never jumps. The first frame after the click starts from the old place.
      // The glide itself is motion (its ease-out is steepest at the start, so a long slide steps tens of px a frame); every other step, the click's and the end's, is a jump and stays small.
      let big = 0, at = -1, peak = 0; const moves = (f: any) => f.tr && f.tr !== "none";
      for (let i = 1; i < frames.length; i++) {
        const d = Math.max(Math.abs(frames[i].l - frames[i - 1].l), Math.abs(frames[i].t - frames[i - 1].t));
        if (moves(frames[i]) && moves(frames[i - 1])) peak = Math.max(peak, d); else if (d > big) { big = d; at = i; }
      }
      assert.ok(big <= 40, `outside the glide the largest step between two frames is ${big.toFixed(1)} px (frame ${at} of ${frames.length}; the glide's own peak step is ${peak.toFixed(1)} px)`);
      await r.esc(); await r.wait(350); assert.ok((await r.READ()).split, "the first Esc clears the frost and keeps both sides"); await r.esc(); await r.wait(800);
      const back = await r.READ();
      near(back.box.l, pre.box.l, 1.5, "box left after Esc"); near(back.box.t, pre.box.t, 1.5, "box top after Esc"); near(back.box.w, pre.box.w, 1.5, "box width after Esc");
      assert.equal(back.zoom, pre.zoom); assert.deepEqual(back.pressed, pre.pressed, "the zoom button is pressed again"); assert.equal(back.winY, pre.winY);
      near(back.hostTop, pre.hostTop, 1.5, "column scroll after Esc"); near(back.hostLeft, pre.hostLeft, 1.5, "column scroll across after Esc");
      assert.ok(!back.split && !back.moving && back.colbHidden && back.cell === "none");
      assert.deepEqual(r.problems, [], "no exceptions");
    });

    it("zoomed in, selecting leaves the zoom alone and both sides show the same rows", async (t) => {
      const r = await rig(t, kind);
      await r.load(false);
      await r.ev(`(()=>{const r=document.getElementById('zoomr');r.value=60;r.dispatchEvent(new Event('input'))})()`); await r.wait(300);
      await r.ev(`(()=>{const h=${r.HOST},b=${r.BOX},x=b.getBoundingClientRect(),s=h.getBoundingClientRect();h.scrollTop+=x.top+x.height/2-(s.top+Math.min(s.height,innerHeight)/2);h.scrollLeft+=x.left+x.width/2-(s.left+s.width/2)})()`); await r.wait(200);
      const pre = await r.READ();
      await r.click(); await r.wait(900);
      const end = await r.READ();
      assert.equal(end.zoom, pre.zoom, "the zoom is the person's"); near(end.box.t, pre.box.t, 2, "the box keeps its height on screen");
      const rows = () => r.ev(`['va','vb'].map(id=>{const w=document.querySelector('#'+id+' .pagewrap').getBoundingClientRect(),h=document.getElementById(id).getBoundingClientRect();return [w.left-h.left,w.top-h.top]})`) as Promise<number[][]>;
      const level = async (when: string) => { const [a, b] = await rows(); near(a![0]!, b![0]!, 2, `${when}, across`); near(a![1]!, b![1]!, 2, `${when}, down`); };
      await level("as it opens");
      await r.ev(`${r.HOST}.scrollTop-=70;${r.HOST}.scrollLeft-=30;true`); await r.wait(250); await level("after a scroll");
      await r.esc(); await r.wait(350); await r.esc(); await r.wait(800);
      assert.equal((await r.READ()).zoom, pre.zoom, "Esc leaves it too");
    });

    it("reduced motion: the same end state at once, with the line, the before box and the callout present and no transform", async (t) => {
      const r = await rig(t, kind);
      await r.load(true);
      const pre = await r.READ();
      await r.click(); await r.wait(120);
      const end = await r.READ(), frames = await r.frames();
      near(end.box.w / pre.box.w, 0.49, 0.03, "the after is whole in its half");
      assert.ok(end.line && end.callout && end.beforeBox && !end.moving, "reduced motion ends with the line, the callout and the before box: " + JSON.stringify(end));
      assert.ok(frames.every((f: any) => !f.tr || f.tr === "none"), "no transform in reduced motion");
      assert.deepEqual(end.pressed, ["Fit", "0"]);
      await r.esc(); await r.wait(60); await r.esc(); await r.wait(150);
      const back = await r.READ();
      near(back.box.l, pre.box.l, 1.5, "box left after Esc"); near(back.box.t, pre.box.t, 1.5, "box top after Esc");
      assert.equal(back.zoom, pre.zoom); assert.deepEqual(back.pressed, pre.pressed); assert.equal(back.winY, pre.winY);
    });

    it("Esc pressed in the middle of the glide returns to the state before the click, and the split then opens again with its line, before box and callout", async (t) => {
      const r = await rig(t, kind);
      await r.load(false);
      const pre = await r.READ();
      await r.click(); await r.wait(110);
      assert.ok((await r.READ()).moving, "the glide is under way");
      await r.esc(); await r.esc(); await r.wait(800);
      const back = await r.READ();
      near(back.box.l, pre.box.l, 1.5, "box left"); near(back.box.t, pre.box.t, 1.5, "box top"); near(back.box.w, pre.box.w, 1.5, "box width");
      assert.equal(back.zoom, pre.zoom); assert.deepEqual(back.pressed, pre.pressed); assert.equal(back.winY, pre.winY);
      assert.ok(!back.split && !back.moving && back.cell === "none" && back.cellStyle === "" && back.colbStyle === "", "nothing is left half-way: " + JSON.stringify(back));
      await r.click(); await r.wait(800);
      const end = await r.READ();
      assert.ok(end.split && !end.moving && end.line && end.callout && end.beforeBox, "the second open ends with the comparison drawn: " + JSON.stringify(end));
      assert.deepEqual(r.problems, []);
    });
  });
}

describe("the zoom slider, measured in Chrome", { skip: CHROME ? false : "no Chrome installed" }, () => {
  it("opens at fit-width, goes in and out, keeps the current change where it is on screen, and comes back to fit-width", async (t) => {
    const r = await rig(t, "sheet");
    await r.load(true);
    const set = async (v: number) => { await r.ev(`(()=>{const s=document.getElementById('zoomr');s.value=${v};s.dispatchEvent(new Event('input'))})()`); await r.wait(80); return r.READ(); };
    const at = await r.READ(); assert.deepEqual(at.pressed, ["Fit", "0"]);
    for (const v of [20, 50, 90]) { const z = await set(v); assert.ok(z.zoom > 1 && z.box.w > at.box.w); near(z.box.l + z.box.w / 2, at.box.l + at.box.w / 2, 2, `box x at ${v}`); near(z.box.cy, at.box.cy, 2, `box y at ${v}`); }
    const out = await set(-60); assert.ok(out.zoom < 1 && out.box.w < at.box.w, "smaller than the column");
    const back = await set(2); assert.deepEqual(back.pressed, ["Fit", "0"], "the middle catches the knob"); near(back.box.w, at.box.w, 1, "box width back");
    assert.deepEqual(r.problems, []);
  });
});

describe("the at-rest after column and the keyboard, measured in Chrome", { skip: CHROME ? false : "no Chrome installed" }, () => {
  it("at Fit width a tall sheet sits in a window-tall column, and Space and Page Down scroll that column", async (t) => {
    const r = await rig(t, "sheet");
    await r.load(false);
    const m = await r.ev(`(()=>{const h=${r.HOST},c=getComputedStyle(h),b=h.getBoundingClientRect();return {oy:c.overflowY,sh:h.scrollHeight,ch:h.clientHeight,bottom:b.bottom,vh:innerHeight}})()`);
    assert.equal(m.oy, "auto"); assert.ok(m.sh > m.ch + 100, "the tall sheet scrolls inside the column: " + JSON.stringify(m)); assert.ok(m.bottom <= m.vh, "the column ends inside the window: " + JSON.stringify(m));
    await r.ev(`${r.HOST}.scrollTop=0;document.activeElement&&document.activeElement.blur();true`);
    const win0 = await r.ev(`scrollY`);
    await r.key(" ", "Space", 32, " "); await r.wait(250);
    const afterSpace = await r.ev(`${r.HOST}.scrollTop`);
    assert.ok(afterSpace > 100, `Space scrolls the column: ${afterSpace}`);
    await r.key("PageDown", "PageDown", 34); await r.wait(250);
    const afterPage = await r.ev(`${r.HOST}.scrollTop`);
    assert.ok(afterPage > afterSpace + 100, `Page Down scrolls the column: ${afterSpace} to ${afterPage}`);
    await r.key("PageUp", "PageUp", 33); await r.wait(250);
    assert.ok(await r.ev(`${r.HOST}.scrollTop`) < afterPage, "Page Up scrolls it back");
    assert.equal(await r.ev(`scrollY`), win0, "the window itself stays still");
  });

  it("a region started while the split moves is refused, and after the move it is taken", async (t) => {
    const r = await rig(t, "paged");
    await r.load(false);
    await r.click(); await r.wait(100);
    assert.ok((await r.READ()).moving);
    await r.ev(`document.getElementById('pbnote').click();true`); await r.wait(50);
    const drag = async () => {
      const p = await r.ev(`(()=>{const w=${r.BOX}.getBoundingClientRect();return {x:w.left+w.width*0.3,y:w.top+w.height*0.5}})()`);
      await r.send("Input.dispatchMouseEvent", { type: "mousePressed", x: p.x, y: p.y, button: "left", clickCount: 1 });
      await r.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: p.x + 20, y: p.y + 10, button: "left", buttons: 1 });
      const shapes = await r.ev(`document.querySelectorAll('.regsel').length`);
      await r.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: p.x + 20, y: p.y + 10, button: "left", clickCount: 1 });
      await r.wait(150);
      return shapes;
    };
    assert.equal(await drag(), 0, "no region while the split moves");
    await r.wait(600);
    const dbg = await r.ev(`JSON.stringify({nc:!document.getElementById('ncomp').hidden,cls:document.getElementById('ncomp').className,moving:document.getElementById('stage').classList.contains('moving'),split:document.getElementById('stage').classList.contains('split')})`);
    assert.ok(await drag() > 0, "a region after the move " + dbg);
  });
});

describe("the comment panel, measured in Chrome", { skip: CHROME ? false : "no Chrome installed" }, () => {
  it("takes no room from the pictures, stays hidden until a marked place is clicked, slides in over them without covering that place, and goes away again", async (t) => {
    const r = await rig(t, "regions");
    await r.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
    await r.open();
    const read = () => r.ev(`(()=>{const R=(e)=>{const b=e.getBoundingClientRect();return {l:b.left,t:b.top,r:b.right,b:b.bottom,w:b.width}};const n=document.getElementById('notes'),c=n.querySelector('.note');
      return {vis:getComputedStyle(n).visibility,note:c?R(c):null,count:n.querySelectorAll('.note').length,stage:R(document.getElementById('stage')),pa:R(document.getElementById('pa')),pb:R(document.getElementById('pb')),
        boxes:[...document.querySelectorAll('#va .bx')].map(R),leaders:getComputedStyle(document.getElementById('svg')).opacity,sw:document.documentElement.scrollWidth,cw:document.documentElement.clientWidth,btn:document.getElementById('cmtbtn').hidden}})()`);
    const rest = await read();
    assert.equal(rest.count, 1, "the step's one card"); assert.equal(rest.vis, "hidden", "out of sight at rest"); assert.equal(rest.leaders, "0", "and no line");
    assert.ok(Math.abs(rest.pa.r - rest.stage.r) < 2, "the after reaches the stage's right edge: " + JSON.stringify(rest)); assert.ok(Math.abs(rest.pa.w - rest.pb.w) < 2);
    assert.ok(rest.sw <= rest.cw, "the hidden panel adds no sideways scroll"); assert.equal(rest.btn, true, "its places are on show, so no button");
    const click = async (x: number, y: number) => { for (const type of ["mousePressed", "mouseReleased"]) await r.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 }); await r.wait(500); };
    const mid = (b: any) => [(b.l + b.r) / 2, (b.t + b.b) / 2] as const;
    for (const k of [0, 1]) {
      await click(...mid((await read()).boxes[k]));
      const on = await read(), b = on.boxes[k], n = on.note;
      assert.equal(on.vis, "visible", `box ${k} opens it`);
      assert.ok(n.l >= on.pa.l && n.r <= on.stage.r + 0.5, "over the after picture, inside the stage");
      assert.ok(Math.abs(on.pa.w - rest.pa.w) < 1, "the picture keeps its width");
      assert.ok(n.r <= b.l || n.l >= b.r || n.b <= b.t || n.t >= b.b, `the card does not cover the place clicked: ${JSON.stringify({ n, b })}`);
      if (k === 0) { await click(...mid(b)); assert.equal((await read()).vis, "hidden", "the same place again closes it"); }
    }
    // leaving: the card goes out to the right at the height it had; a shift up or down on the way is the fault this guards
    await r.ev(`window.__g=[];window.__gr=true;(function k(){if(!window.__gr)return;const n=document.getElementById('notes'),c=n.querySelector('.note').getBoundingClientRect();if(getComputedStyle(n).visibility==='visible')window.__g.push([c.left,c.top]);requestAnimationFrame(k)})();true`);
    const top = (await read()).note.t;
    await r.esc(); await r.wait(500);
    const out = await r.ev(`window.__gr=false;window.__g`) as number[][];
    assert.ok(out.length > 4 && out.every((g) => Math.abs(g[1]! - top) < 1), "the card keeps its height while it leaves: " + JSON.stringify(out));
    assert.ok(out[out.length - 1]![0]! > out[0]![0]! + 20, "and goes to the right");
    assert.equal((await read()).vis, "hidden", "Esc closes it");
    await r.ev(`document.querySelector('#va .bx').focus()`); await r.key("Enter", "Enter", 13, "\r"); await r.wait(500);
    assert.equal((await read()).vis, "visible", "Enter on a focused place opens it");
    await r.ev(`document.querySelector('.npclose').click()`); await r.wait(400);
    assert.equal((await read()).vis, "hidden", "the close button closes it");
    assert.deepEqual(r.problems, []);
  });
});
