import { describe, it } from "node:test";
import { chromeHeadlessArgs } from "./helpers/chrome.ts";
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

// The marks on a step's pictures, in headless Chrome with real clicks and keys: the real shell, stylesheet and scripts under the page's own CSP. Three steps:
//   k1  six changes: a big one holding a small one, a long text, one across the whole picture, one flush to the edge, one with no place on the page
//   k2  everything is on the before only
//   k3  the text is the same on both sides and the picture is not
//   k4  a picture CoCheck compared itself: places that differ, no list of changes
//   k5  two pages on tabs: a change on each, one with four places, and three with no place (values, the connector's words only, nothing at all)
//   k6  a new 128-page document
// The numbers must follow the page (top to bottom, then left to right), whatever order the list came in.
const CHROME = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find(existsSync);
const ROOT = process.env.REVIEW_LAYOUT_ROOT ?? new URL("..", import.meta.url).pathname;
const W = 1200, H = 1600;
const LONG_B = "Total units shipped in the first quarter, all regions, before the late returns were taken off the count and the freight was split between the two warehouses in the north";
const LONG_A = LONG_B.replace("before the late", "after the late").replace("two warehouses", "three warehouses");
type Rect = { x: number; y: number; w: number; h: number };
const same = (r: Rect) => [{ view: "sum", before: r, after: r }];
const CHANGES: Record<string, { before: (x: number, y: number) => boolean; after: (x: number, y: number) => boolean; changes: unknown[]; pages?: number; hover?: unknown }> = {
  k1: { before: (x, y) => y > 310 && y < 330 && x > 110 && x < 500, after: (x, y) => y > 310 && y < 330 && x > 110 && x < 560, changes: [
    { label: "Data!E9", kind: "content", before: "9.5", after: "14", boxes: same({ x: 700, y: 900, w: 160, h: 40 }), refs: same({ x: 300, y: 900, w: 100, h: 40 }) },
    { label: "Data!A3", kind: "content", before: LONG_B, after: LONG_A, boxes: same({ x: 100, y: 300, w: 700, h: 40 }) },
    { label: "Data!D8:E12", kind: "content", before: "1", after: "2", boxes: same({ x: 500, y: 850, w: 400, h: 300 }) },
    { label: "Data!H1", kind: "content", before: "x", after: "y", boxes: same({ x: 1100, y: 0, w: 100, h: 50 }) },
    { label: "Sheet name", kind: "content", before: "Costs", after: "Brownies" },
  ] },
  k2: { before: (x, y) => x > 100 && x < 400 && y > 100 && y < 200, after: () => false, changes: [{ label: "Chart1", kind: "content", mark: "removed", before: "chart", boxes: [{ view: "sum", before: { x: 90, y: 90, w: 320, h: 120 } }] }] },
  k5: { pages: 2, before: (x, y) => y > 310 && y < 330 && x > 110 && x < 500, after: (x, y) => y > 310 && y < 330 && x > 110 && x < 560, hover: { 3: { text: "paragraph formatting changed: Size changed" } }, changes: [
    { label: "paragraph 32", kind: "content", before: "two real rates:", after: "two real rates, in modern terms:", boxes: same({ x: 100, y: 300, w: 700, h: 40 }) },
    { label: "paragraph 69", kind: "content", before: "a floor", after: "no floor", boxes: [{ view: "sum2", before: { x: 100, y: 1200, w: 700, h: 40 }, after: { x: 100, y: 1200, w: 700, h: 40 } }] },
    { label: "paragraph 29", kind: "content", before: "(p. 9)", after: "(p. 10)" },
    { label: "paragraph 12", kind: "content" },
    { label: "paragraph 13", kind: "content" },
    { label: "Slide 1: something here looks different", kind: "content", mark: "changed", boxes: [{ view: "sum", ...Object.fromEntries(["before", "after"].map((d) => [d, [{ x: 100, y: 500, w: 200, h: 40 }, { x: 800, y: 500, w: 200, h: 40 }, { x: 100, y: 700, w: 200, h: 40 }, { x: 800, y: 700, w: 200, h: 40 }]])) }] },
    { label: "Data!Z9", kind: "content", before: "1", after: "2", boxes: [...same({ x: 100, y: 1450, w: 200, h: 40 }), { view: "sum2", before: { x: 100, y: 100, w: 200, h: 40 }, after: { x: 100, y: 100, w: 200, h: 40 } }] },
    { label: "Data!Y1", kind: "content", mark: "added", after: "new", boxes: [{ view: "sum", before: { x: 100, y: 900, w: 200, h: 4 } }] },
  ] },
  k3: { before: (x, y) => x > 620 && x < 680 && y > 110 && y < 130, after: (x, y) => x > 600 && x < 690 && y > 110 && y < 130, changes: [{ label: "Data!F10", kind: "logic", before: "=SUM(F2:F9)", after: "=SUM(F2:F9)", boxes: same({ x: 580, y: 100, w: 140, h: 40 }) }] },
};
const pics = new Map<string, Buffer>();
async function docOf(k: string): Promise<unknown> {
  const c = CHANGES[k]!, put = (ink: (x: number, y: number) => boolean) => { const b = png(W, H, (x: number, y: number) => (ink(x, y) ? [20, 20, 20] : [255, 255, 255])), s = createHash("sha256").update(b).digest("hex"); pics.set(s, b); return `cpic/${s}`; };
  const frozen = { spec: "cocheck.changes/2", views: Array.from({ length: c.pages ?? 1 }, (_, i) => ({ id: i ? `sum${i + 1}` : "sum", label: c.pages ? `page ${i + 1} of ${c.pages}` : "Summary", before: put(c.before), after: put(c.after) })), changes: c.changes };
  const row = { connector: "excel", subject: `${k}.xlsx`, served: { kind: "frozen" as const, ref: createHash("sha256").update(JSON.stringify(frozen)).digest("hex") }, changes: [], caveats: [] };
  const d = await connectorRowDoc(row as never, { before: null, after: null, readFrozen: async () => frozen, readPicture: async (s: string) => pics.get(s.slice(5)) }) as unknown as object;
  return c.hover ? { ...d, hover: c.hover } : d;
}
const stop = (k: string) => ({ id: `chg-${k}`, label: `${k}.xlsx`, lane: "main", head: `Claude changed ${k}.xlsx`, change: { key: k, file: `${k}.xlsx`, kind: "modified", note: "", rowNotes: [], moreNote: null, viewUrl: `/timeline/7/view/${k}`, secret: false, secretLine: null, failed: null, ask: null, newFile: null, treeBefore: null, treeAfter: null, cards: [] } });
const model = { task: 7, folder: "work", files: [], actors: [{ id: "main", name: "Claude", chip: "C", color: "#123456" }], stops: ["k1", "k2", "k3", "k4", "k5", "k6", "k7"].map(stop) };
Object.assign(model.stops[6]!.change, { secret: true, secretLine: "A secret file was changed: k7.xlsx" });
model.stops[5]!.change.kind = "created"; model.stops[5]!.change.file = "k6.pdf";

const region = (id: string, side: "before" | "after", r: Rect) => ({ id, mark: "described", label: "A marked region", private: { kind: "region" }, parent: null, boxes: [{ picture: `${side}:page1`, rect: r }] });
const picOf = (ink: (x: number, y: number) => boolean) => { const b = png(W, H, (x: number, y: number) => (ink(x, y) ? [20, 20, 20] : [255, 255, 255])), s = createHash("sha256").update(b).digest("hex"); pics.set(s, b); return s; };
const compared = () => ({ spec: "cocheck.changes/1", source: { by: "cocheck", name: "CoCheck", level: 3 }, engine: "", kind: "picture", file: "k4.png", caveats: [],
  pictures: (["before", "after"] as const).map((side) => ({ id: `${side}:page1`, side, type: "image", label: side, src: `preview/${picOf((x, y) => y > 110 && y < 130 && x > 110 && x < (side === "before" ? 300 : 360))}`, width: W, height: H, changed: true })),
  changes: [region("r1", "before", { x: 100, y: 600, w: 300, h: 60 }), region("r2", "before", { x: 100, y: 100, w: 260, h: 40 }), region("r3", "after", { x: 100, y: 100, w: 270, h: 40 }), region("r4", "after", { x: 380, y: 104, w: 20, h: 30 }), region("r5", "after", { x: 700, y: 900, w: 200, h: 60 })] });
/* one entry per way a connector can place something that is on one side only: gone or new, with and without the place on the other side */
const ONE_SIDE = [
  { label: "gone", kind: "content", mark: "removed", before: "gone", boxes: [{ view: "sum", before: { x: 100, y: 300, w: 400, h: 40 } }] },
  { label: "gone, placed", kind: "content", mark: "removed", before: "gone", boxes: [{ view: "sum", before: { x: 100, y: 500, w: 400, h: 40 }, after: { x: 100, y: 420, w: 400, h: 40 } }] },
  { label: "fresh", kind: "content", mark: "added", after: "fresh", boxes: [{ view: "sum", after: { x: 100, y: 700, w: 400, h: 40 } }] },
  { label: "fresh, placed", kind: "content", mark: "added", after: "fresh", boxes: [{ view: "sum", before: { x: 100, y: 820, w: 400, h: 4 }, after: { x: 100, y: 900, w: 400, h: 40 } }] },
];
/* how strong the frost is on each side, and how many outlines it is cut from (1: the page alone, 2: the page and one clear place) */
const veil = (r: any) => r.ev(`Object.fromEntries(['vb','va'].map(i=>{const f=document.querySelector('#'+i+' .mkfrost'),c=f&&getComputedStyle(f),on=f&&c.visibility!=='hidden'?Math.round(+c.opacity*100)/100:0;return [i,[on,on?(f.style.clipPath.match(/M/g)||['M']).length:0]]}))`);
/** what the server does next: each test sets its own */
type Ctl = { slow: number; refuse: boolean; holdPic: Promise<void> | null; badPic: boolean; docs: Record<string, unknown>; holdView: Promise<void> | null; model: typeof model & { live?: boolean }; etag: number; statusFail: number; statusSlow: number; statusExtra: Record<string, unknown>; pad: number; sbSlow: number; regionFail: boolean; nameFail: boolean; modelSlow: number; polled: boolean };
async function rig(t: any) {
  const ctl: Ctl = { slow: 0, refuse: false, holdPic: null, badPic: false, docs: {}, holdView: null, model: structuredClone(model), etag: 1, statusFail: 0, statusSlow: 0, statusExtra: {}, pad: 0, sbSlow: 0, regionFail: false, nameFail: false, modelSlow: 0, polled: false };
  const { renderReviewShell, REVIEW_CSP } = await import(join(ROOT, "src/timeline/rail/page.ts"));
  const assets = join(ROOT, "src/timeline/rail/assets"), docs = ctl.docs; for (const k of Object.keys(CHANGES)) docs[k] = await docOf(k); docs.k4 = compared(); const sheet = picOf(() => false); docs.k6 = { spec: "cocheck.changes/1", source: { by: "cocheck", name: "CoCheck", level: 3 }, engine: "", kind: "pages", file: "k6.pdf", caveats: [], changes: [], pictures: Array.from({ length: 128 }, (_, i) => ({ id: `after:page${i + 1}`, side: "after", type: "image", label: `After, page ${i + 1} of 128`, src: `pdfpage/${sheet}/${i + 1}`, width: W, height: H })) };
  const posts: Array<{ url: string; body: any }> = []; let spot = 0, sent = 0; const verdicts: Record<string, unknown> = {};
  const server = createServer(async (rq, rs) => {
    const u = new URL(rq.url ?? "/", "http://x"), send = (type: string, body: string | Buffer, code = 200) => { rs.writeHead(code, { "content-type": type, "content-security-policy": REVIEW_CSP }); rs.end(body); };
    try {
      if (rq.method === "POST") {
        let s = ""; for await (const c of rq) s += c; const body = JSON.parse(s || "{}"); posts.push({ url: u.pathname, body });
        if (u.pathname.endsWith("/review/sendback")) {
          if (ctl.sbSlow) await new Promise((r) => setTimeout(r, ctl.sbSlow));
          /* the prompt covers the verdicts as they are; its basis is them, so a record made after they changed is refused, as the server does */
          const prompt = `PROMPT ${JSON.stringify(verdicts)}` + "\nmore".repeat(ctl.pad), basis = createHash("sha256").update(prompt).digest("hex").slice(0, 32);
          if (body.preview) return send("application/json", JSON.stringify({ prompt, stops: [], basis }));
          if (typeof body.basis === "string" && body.basis !== basis) return send("application/json", JSON.stringify({ error: "changed", changed: true }), 409);
          sent++; return send("application/json", JSON.stringify({ id: sent, prompt, stops: [], marker: `MARK${sent}` }));
        }
        if (u.pathname.endsWith("/review/name") && ctl.nameFail) return send("application/json", JSON.stringify({ error: "Not now." }), 500);
        if (u.pathname.endsWith("/review/name")) { const n = body.name === "" ? null : body.name; (ctl.model as any).name = n ?? undefined; return send("application/json", JSON.stringify({ name: n })); }
        if (u.pathname.endsWith("/review/region") && ctl.regionFail) return send("application/json", JSON.stringify({ error: "That picture is gone." }), 400);
        if (u.pathname.endsWith("/review/region")) return send("application/json", JSON.stringify({ id: ++spot, where: "a spot", picture: false }));
        if (u.pathname.endsWith("/review/verdict")) { const refuse = ctl.refuse; if (ctl.slow) await new Promise((r) => setTimeout(r, ctl.slow)); if (refuse) return send("application/json", JSON.stringify({ error: "no" }), 500); const state = { status: body.status, note: body.note, stale: false, history: [], ...(body.regions ? { regions: body.regions.map((id: number) => ({ id, where: "a spot", picture: false })) } : {}) }; verdicts[body.stop] = state; return send("application/json", JSON.stringify({ stop: body.stop, state, submit: { blocking: [], superseded: [], notReviewed: [], eligible: true } })); }
        return send("application/json", "{}");
      }
      if (u.pathname === "/") return send("text/html", renderReviewShell(7));
      if (u.pathname.startsWith("/timeline-assets/")) { const f = u.pathname.slice("/timeline-assets/".length); return /^[\w-]+\.(js|css)$/.test(f) && existsSync(join(assets, f)) ? send(f.endsWith(".js") ? "text/javascript" : "text/css", await readFile(join(assets, f))) : send("text/plain", "", 204); }
      const pic = /\/(?:cpic|preview|pdfpage)\/([0-9a-f]{64})/.exec(u.pathname); if (pic && ctl.holdPic) await ctl.holdPic; if (pic && ctl.badPic) return send("text/plain", "gone", 404); if (pic) return send("image/png", pics.get(pic[1]!)!);
      if (u.pathname.endsWith("/review/model")) { const tag = `"${ctl.etag}"`; if (rq.headers["if-none-match"] === tag) { rs.writeHead(304); return rs.end(); } rs.setHeader("etag", tag); if (ctl.modelSlow) { const seen = JSON.stringify(ctl.model); ctl.polled = true; await new Promise((r) => setTimeout(r, ctl.modelSlow)); return send("application/json", seen); } return send("application/json", JSON.stringify(ctl.model)); }
      if (u.pathname.endsWith("/review/status") && ctl.statusFail > 0) { ctl.statusFail--; return send("application/json", "{}", 500); }
      if (u.pathname.endsWith("/review/status") && ctl.statusSlow) { const seen = JSON.stringify(verdicts); await new Promise((r) => setTimeout(r, ctl.statusSlow)); return send("application/json", JSON.stringify({ stops: JSON.parse(seen), passes: null })); }
      if (u.pathname.endsWith("/review/status")) return send("application/json", JSON.stringify({ stops: verdicts, passes: null, ...ctl.statusExtra }));
      const v = /\/view\/(\w+)/.exec(u.pathname); if (v && ctl.holdView) await ctl.holdView; if (v) return send("application/json", JSON.stringify(docs[v[1]!]));
      return send("application/json", "{}", 404);
    } catch { send("text/plain", "", 500); }
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r)); t.after(() => { server.close(); server.closeAllConnections(); });
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/?t=tok`, dir = await mkdtemp(join(tmpdir(), "cocheck-marks-"));
  const chrome = spawn(CHROME!, chromeHeadlessArgs(join(dir, "profile")), { stdio: "ignore" }); t.after(() => { chrome.kill(); });
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms)); let port = 0;
  for (let i = 0; i < 100 && !port; i++) { await wait(100); try { port = Number((await readFile(join(dir, "profile", "DevToolsActivePort"), "utf8")).split("\n")[0]); } catch { /* not up yet */ } }
  assert.ok(port, "Chrome did not start");
  const ws = new WebSocket(((await (await fetch(`http://127.0.0.1:${port}/json`)).json()) as any[]).find((x) => x.type === "page").webSocketDebuggerUrl); await new Promise((r) => { ws.onopen = r; }); t.after(() => ws.close());
  let id = 0; const pend: Record<number, (v: any) => void> = {}, problems: string[] = [];
  ws.onmessage = (e) => { const m = JSON.parse(String(e.data)); if (m.id) pend[m.id]?.(m.result ?? m.error); if (m.method === "Runtime.exceptionThrown") problems.push(JSON.stringify(m.params.exceptionDetails).slice(0, 400)); if (m.method === "Log.entryAdded" && /Content Security/.test(m.params.entry.text)) problems.push(m.params.entry.text); };
  const send = (method: string, params: object = {}) => new Promise<any>((r) => { const i = ++id; pend[i] = r; ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (x: string) => { const r = await send("Runtime.evaluate", { expression: x, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails)); return r.result.value; };
  await send("Runtime.enable"); await send("Page.enable"); await send("Log.enable"); await send("Emulation.setDeviceMetricsOverride", { width: 1500, height: 950, deviceScaleFactor: 1, mobile: false });
  const open = async (k: number, still = true) => {
    await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: still ? "reduce" : "no-preference" }] });
    await send("Page.navigate", { url: "about:blank" }); await send("Page.navigate", { url: `${base}#${k}` });
    for (let i = 0; i < 80; i++) { await wait(100); if (await ev(`document.querySelectorAll('.mksvg').length>0&&!document.querySelector('.mksvg.wait')&&[...document.images].every(i=>i.complete)`)) break; } await wait(250);
  };
  const st = () => ev(`(()=>{const on=(e)=>!!e&&getComputedStyle(e).visibility!=='hidden'&&+getComputedStyle(e).opacity>.9;const s=document.getElementById('stage');
    return {both:!document.getElementById('colb').hidden,frost:s.classList.contains('frosted'),sel:(document.querySelector('.mkhc.sel .mkn')||{}).textContent||null,view:[...document.querySelectorAll('.mkop')].filter(on).map(x=>x.classList.contains('mklens')?'pictures':'text').join(),chips:[...document.querySelectorAll('.mkchip')].filter(on).length}})()`) as Promise<{ both: boolean; frost: boolean; sel: string | null; view: string; chips: number }>;
  /* the middle of a numbered change's box on one side, scrolled into view first */
  const at = async (no: number, side = "va") => ev(`(()=>{const h=[...document.querySelectorAll('.mkhc[data-change]')].find(x=>x.querySelector('.mkn').textContent==='${no}'),b=document.querySelector('#${side} .bx.cf[data-change="'+h.dataset.change+'"]');const c=b.closest('.vw[data-pane]'),q=b.getBoundingClientRect(),v=c.getBoundingClientRect();if(q.top<v.top||q.bottom>Math.min(v.bottom,innerHeight-70))c.scrollTop+=q.top-v.top-200;const r=b.getBoundingClientRect();return [r.left+r.width/2,r.top+Math.min(r.height/2,12)]})()`) as Promise<[number, number]>;
  const mouse = (type: string, x: number, y: number, n = 1, held = false) => send("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" && !held ? "none" : "left", buttons: held ? 1 : 0, clickCount: n });
  const press = async (x: number, y: number, n = 1) => { await mouse("mousePressed", x, y, n); await mouse("mouseReleased", x, y, n); await wait(80); };
  const click = async (x: number, y: number) => { await mouse("mouseMoved", x, y); await wait(40); await press(x, y); };
  const key = async (k: string) => { const vk = ({ Escape: 27, Enter: 13 } as Record<string, number>)[k] ?? k.toUpperCase().charCodeAt(0); await send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code: k, windowsVirtualKeyCode: vk, ...(k.length === 1 ? { text: k } : k === "Enter" ? { text: "\r" } : {}) }); await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code: k, windowsVirtualKeyCode: vk }); await wait(80); };
  const head = (no: number) => ev(`[...document.querySelectorAll('.mkhc[data-change]')].find(x=>x.querySelector('.mkn').textContent==='${no}').click()`);
  return { ev, send, wait, open, st, at, mouse, press, click, key, head, posts, problems, ctl, base };
}
const AFTER = { both: false, frost: false, sel: null }, BOTH = { both: true, frost: false, sel: null };
const lvl = ({ both, frost, sel }: { both: boolean; frost: boolean; sel: string | null }) => ({ both, frost, sel });

describe("the marks on a step's pictures, in Chrome", { skip: CHROME ? false : "no Chrome installed" }, () => {
  it("numbers follow the page, the change with no place last; the header row, the marks and N and B share them", async (t) => {
    const r = await rig(t); await r.open(0);
    assert.deepEqual(await r.ev(`[...document.querySelectorAll('.mkhc')].map(x=>x.querySelector('.mkn').textContent+' '+x.querySelector('.mkname').textContent)`), ["1 H1", "2 A3", "3 D8:E12", "4 E9", "5 Sheet name"]);
    assert.equal(await r.ev(`document.querySelectorAll('#va .num').length`), 4, "one number on each mark");
    const seen: Array<string | null> = []; for (let i = 0; i < 6; i++) { await r.key("n"); seen.push((await r.st()).sel); }
    assert.deepEqual(seen, ["1", "2", "3", "4", "5", "5"], "N goes 1, 2, 3 and stays on the last"); await r.key("b"); assert.equal((await r.st()).sel, "4");
    assert.deepEqual(r.problems, [], "no exception, no CSP refusal");
  });

  it("three levels: a press focuses with the before beside it; a click off clears the frost only; Esc goes back one step at a time; the cross goes straight to the after", async (t) => {
    const r = await rig(t); await r.open(0); assert.deepEqual(lvl(await r.st()), AFTER);
    let p = await r.at(2); await r.click(...p); assert.deepEqual(lvl(await r.st()), { both: true, frost: true, sel: "2" });
    await r.click(p[0], 800); assert.deepEqual(lvl(await r.st()), BOTH, "a click on the frost");
    p = await r.at(4, "vb"); await r.click(...p); assert.deepEqual(lvl(await r.st()), { both: true, frost: true, sel: "4" }, "from the before's side too");
    await r.key("Enter"); assert.deepEqual(await r.st().then((s) => [s.sel, s.view]), ["4", "text"], "Enter goes one step in: the edited text");
    await r.key("Escape"); assert.deepEqual(await r.st().then((s) => [s.sel, s.view]), ["4", ""], "Esc: the chip"); await r.key("Escape"); assert.deepEqual(lvl(await r.st()), BOTH, "the frost"); await r.key("Escape"); assert.deepEqual(lvl(await r.st()), AFTER, "the before");
    await r.ev(`document.getElementById('lbn').click()`); assert.deepEqual(lvl(await r.st()), BOTH, "the Before button opens both sides with nothing in focus"); assert.equal(await r.ev(`document.getElementById('lbn').hidden`), true);
    await r.head(1); await r.ev(`document.getElementById('splitclose').click()`); await r.wait(80); assert.deepEqual(lvl(await r.st()), AFTER, "the cross");
    await r.head(2); await r.ev(`document.getElementById('pbnext').click()`); await r.wait(400); await r.ev(`document.getElementById('pbprev').click()`); await r.wait(700); assert.deepEqual(lvl(await r.st()), AFTER, "another step and back starts on the after alone");
    assert.deepEqual(r.problems, []);
  });

  it("with motion on, the second press in one place undoes the first though the page moved under it; a double click is one press", async (t) => {
    const r = await rig(t); await r.open(0, false); await r.wait(1500);
    const p = await r.at(4); await r.click(...p); await r.wait(800); assert.equal((await r.st()).sel, "4");
    await r.press(...p); await r.wait(500); assert.deepEqual(lvl(await r.st()), BOTH); await r.press(...p); await r.wait(500); assert.equal((await r.st()).sel, "4", "and the third focuses it again");
    await r.key("Escape"); await r.wait(400); await r.mouse("mouseMoved", 5, 5); const q = await r.at(2); await r.mouse("mouseMoved", ...q); await r.press(q[0], q[1], 1); await r.press(q[0], q[1], 2); await r.wait(700); assert.equal((await r.st()).sel, "2");
    assert.deepEqual(r.problems, []);
  });

  it("a step whose pictures are already loaded draws whole, with motion on", async (t) => {
    const r = await rig(t); await r.open(0, false); for (const b of ["pbnext", "pbprev"]) { await r.ev(`document.getElementById('${b}').click()`); await r.wait(700); }
    assert.deepEqual(r.problems, []); assert.equal(await r.ev(`document.querySelectorAll('.mkhc[data-change]').length`), 5); assert.equal(await r.ev(`document.querySelectorAll('#va .num').length`), 4);
  });

  it("in a narrow window, the before above the after, a change is in view on both, and no mark is drawn over the docked bar", async (t) => {
    const r = await rig(t); await r.send("Emulation.setDeviceMetricsOverride", { width: 900, height: 800, deviceScaleFactor: 1, mobile: false }); await r.open(0); await r.head(4); await r.wait(150);
    const v = await r.ev(`['va','vb'].map(id=>{const b=document.querySelector('#'+id+' .bx.cf[data-change="0"]').getBoundingClientRect(),h=document.querySelector('#'+id+'>.vw').getBoundingClientRect(),y=b.top+b.height/2;return y>h.top&&y<Math.min(h.bottom,innerHeight-64)})`); assert.deepEqual(v, [true, true]);
    const over = await r.ev(`(()=>{const p=document.getElementById('pbar').getBoundingClientRect();let n=0;for(let x=p.left+4;x<p.right;x+=6)for(let y=p.top+3;y<p.bottom;y+=6){const e=document.elementFromPoint(x,y);if(e&&e.closest('.stage'))n++}return n})()`); assert.equal(over, 0);
    await r.key("Escape"); await r.key("Escape"); await r.key("Escape"); assert.deepEqual(lvl(await r.st()), AFTER); assert.deepEqual(r.problems, []);
  });

  it("a drag is never a click: words in the chip can be selected, and a drag on the frost leaves the focus", async (t) => {
    const r = await rig(t); await r.open(0); await r.head(2); await r.wait(80);
    const c = await r.ev(`(()=>{const b=document.querySelector('.mkred').getBoundingClientRect();return [b.left,b.top]})()`);
    await r.mouse("mouseMoved", c[0] + 25, c[1] + 25); await r.mouse("mousePressed", c[0] + 25, c[1] + 25); for (let x = 60; x <= 260; x += 40) await r.mouse("mouseMoved", c[0] + x, c[1] + 25, 1, true); await r.mouse("mouseReleased", c[0] + 260, c[1] + 25); await r.wait(80);
    assert.ok(String(await r.ev(`getSelection().toString()`)).length > 8, "words are selected"); assert.equal((await r.st()).view, "text", "and the chip stays open");
    await r.ev(`getSelection().removeAllRanges()`); await r.mouse("mouseMoved", 700, 800); await r.mouse("mousePressed", 700, 800); await r.mouse("mouseMoved", 780, 820, 1, true); await r.mouse("mouseReleased", 780, 820); await r.wait(80); assert.equal((await r.st()).sel, "2");
  });

  it("the edited text holds both values whole, old words struck; the chip swaps to the pictures and back, and the next change starts on its text", async (t) => {
    const r = await rig(t); await r.open(0); await r.head(2); await r.wait(80);
    const red = await r.ev(`(()=>{const n=document.querySelector('.mkred');return {del:[...n.querySelectorAll('del')].map(x=>x.textContent),ins:[...n.querySelectorAll('ins')].map(x=>x.textContent),b:[...n.childNodes].filter(x=>x.nodeName!=='INS').map(x=>x.textContent).join('').replace(/ +/g,' ').trim(),a:[...n.childNodes].filter(x=>x.nodeName!=='DEL').map(x=>x.textContent).join('').replace(/ +/g,' ').trim(),cut:n.scrollWidth>n.clientWidth+1}})()`);
    assert.deepEqual(red, { del: ["before", "two"], ins: ["after", "three"], b: LONG_B, a: LONG_A, cut: false });
    await r.ev(`document.querySelector('.mksw').click()`); await r.wait(80); assert.equal((await r.st()).view, "pictures"); await r.head(4); await r.wait(80); assert.deepEqual(await r.st().then((s) => [s.sel, s.view]), ["4", "text"]);
  });

  it("a change with no place leaves both sides clear, its chip stays in view while a column scrolls, and a press on it puts it away, back to where the person was", async (t) => {
    const r = await rig(t); await r.open(0); await r.ev(`document.getElementById('lbn').click()`); await r.head(5); await r.wait(80);
    const a = await r.st(); assert.deepEqual([lvl(a), a.view], [{ both: true, frost: false, sel: "5" }, "text"]);
    await r.ev(`document.querySelector('#va>.vw[data-pane]').scrollTop+=400`); await r.wait(150); const box = await r.ev(`(()=>{const b=document.querySelector('.mksf').getBoundingClientRect();return [b.top,b.bottom]})()`); assert.ok(box[0] > 0 && box[1] < 880, "in view: " + box); assert.equal((await r.st()).chips, 1);
    await r.ev(`document.querySelector('.mksf').click()`); await r.wait(80); assert.deepEqual(lvl(await r.st()), BOTH, "a press on its chip");
    await r.key("Escape"); await r.head(5); await r.wait(80); await r.key("Escape"); assert.deepEqual(lvl(await r.st()), AFTER, "from the after alone, back to the after alone");
  });

  it("a step that only removes things opens with both sides clear; every other step opens on the after alone", async (t) => {
    const r = await rig(t); await r.open(1); assert.deepEqual(lvl(await r.st()), BOTH); assert.equal(await r.ev(`document.querySelectorAll('#vb .num').length`), 1);
    await r.head(1); await r.wait(80); assert.deepEqual(await veil(r), { vb: [1, 2], va: [0, 0] }, "the after names no place, so it stays sharp");
    await r.open(2); assert.deepEqual(lvl(await r.st()), AFTER);
  });

  it("the same text with a different picture opens on the pictures", async (t) => {
    const r = await rig(t); await r.open(2); await r.head(1); await r.wait(80); assert.equal((await r.st()).view, "pictures"); await r.ev(`document.querySelector('.mksw').click()`); await r.wait(80); assert.equal((await r.st()).view, "text");
  });

  it("a fail note is about the change in focus, by number, until detached; saved, it names the change and points at its place", async (t) => {
    const r = await rig(t); await r.open(0); await r.head(4); await r.wait(60); await r.ev(`document.activeElement.blur()`); await r.key("f");
    assert.equal(await r.ev(`document.querySelector('#vchips .about').textContent`), "4E9×"); await r.send("Input.insertText", { text: "too high" }); await r.key("Enter"); await r.wait(250);
    const spot = r.posts.find((p) => p.url.endsWith("/region"))!.body, v = r.posts.find((p) => p.url.endsWith("/verdict"))!.body;
    assert.equal(v.note, "E9 (Data): too high"); assert.deepEqual(v.regions, [1]); assert.equal(spot.side, "after"); assert.deepEqual(spot.rect.map((x: number) => Math.round(x * 1000)), [583, 563, 133, 25]);
    r.posts.length = 0; await r.open(1); await r.head(1); await r.ev(`document.activeElement.blur()`); await r.key("f"); await r.ev(`document.querySelector('#vchips .about button').click()`); await r.send("Input.insertText", { text: "put it back" }); await r.key("Enter"); await r.wait(250);
    assert.deepEqual(r.posts.filter((p) => /region|verdict/.test(p.url)).map((p) => [p.body.note, p.body.regions]), [["put it back", undefined]]);
    await r.open(2); await r.key("f"); assert.equal(await r.ev(`document.querySelectorAll('#vchips .about').length`), 0, "nothing in focus: about the step");
  });

  it("Esc closes what is on top first: the settings, the note with its words kept, then the focus", async (t) => {
    const r = await rig(t); await r.open(0); await r.head(1); await r.ev(`document.activeElement.blur();document.getElementById('setbtn').click()`); await r.key("Escape"); assert.equal(await r.ev(`document.getElementById('setmenu').hidden`), true); assert.equal((await r.st()).sel, "1");
    await r.key("f"); await r.send("Input.insertText", { text: "half" }); await r.key("Escape"); assert.equal(await r.ev(`document.getElementById('pcomp').hidden`), true); assert.equal((await r.st()).sel, "1"); await r.key("f"); assert.equal(await r.ev(`document.getElementById('vnote').value`), "half");
  });

  it("marks stay inside their picture, a press on the smaller of two nested places takes the smaller, and the hover chip stays on screen clear of its place", async (t) => {
    const r = await rig(t); await r.open(0);
    const out = await r.ev(`[...document.querySelectorAll('#va .arm,#va .num')].filter(a=>{const b=a.getBoundingClientRect(),w=a.closest('.pagewrap').getBoundingClientRect();return b.left<w.left-1||b.top<w.top-1||b.right>w.right+1||b.bottom>w.bottom+1}).length`); assert.equal(out, 0);
    for (const no of [1, 2, 3, 4]) {
      const p = no === 3 ? await r.ev(`(()=>{const c=document.querySelector('#va>.vw[data-pane]'),n=document.querySelector('#va .bx.cf[data-change="2"]');c.scrollTop+=n.getBoundingClientRect().bottom-600;const b=n.getBoundingClientRect();return [b.left+30,b.bottom-40]})()`) as [number, number] : await r.at(no);
      await r.mouse("mouseMoved", 5, 5); await r.wait(160); await r.mouse("mouseMoved", ...p); await r.wait(80);
      const h = await r.ev(`(()=>{const c=document.querySelector('.mkchip'),s=c&&c.querySelector('.mksf').getBoundingClientRect(),g=document.querySelector('#va .m.hv'),b=g&&g.querySelector('.area').getBoundingClientRect();return c&&{no:c.querySelector('.mkn').textContent,in:s.left>=0&&s.right<=innerWidth&&s.top>=0&&s.bottom<=innerHeight-56,over:s.left<b.right-1&&b.left<s.right-1&&s.top<b.bottom-1&&b.top<s.bottom-1}})()`);
      assert.deepEqual(h, { no: String(no), in: true, over: false }, `change ${no}`);
    }
    await r.click(...(await r.at(4))); assert.equal((await r.st()).sel, "4", "the small one inside the big one");
  });

  it("Clean Diff takes every mark away; while a note is open the marks take no press and a spot can be drawn over them", async (t) => {
    const r = await rig(t); await r.open(0); await r.head(2); await r.wait(60); await r.ev(`document.getElementById('cleanbtn').click()`); await r.wait(80);
    assert.equal(await r.ev(`[...document.querySelectorAll('.mksvg,.mknums,.mkfrost,.mkline,.mkchip,.bx')].filter(e=>getComputedStyle(e).display!=='none').length`), 0); assert.equal((await r.st()).frost, false); await r.ev(`document.getElementById('cleanbtn').click()`); await r.wait(80);
    await r.head(2); await r.wait(60); await r.ev(`document.activeElement.blur()`); await r.key("f"); const p = await r.at(2); await r.mouse("mouseMoved", ...p); await r.mouse("mousePressed", ...p); await r.mouse("mouseMoved", p[0] + 40, p[1] + 30, 1, true); await r.wait(60); assert.equal((await r.st()).frost, false, "drawing clears the frost"); assert.equal((await r.st()).both, true); await r.mouse("mouseReleased", p[0] + 40, p[1] + 30); await r.wait(150);
    assert.equal(r.posts.filter((x) => x.url.endsWith("/region")).length, 1); assert.equal(await r.ev(`document.querySelectorAll('#vchips .about').length`), 1, "the note is still about the change");
  });

  it("on arrival each change flashes in number order and then breathes; pointing restarts neither; reduced motion has neither", async (t) => {
    const r = await rig(t); await r.open(0, false);
    const d = await r.ev(`[...document.querySelectorAll('#va .num')].map(n=>+n.textContent).sort().map(k=>parseFloat([...document.querySelectorAll('#va .m')].find((m,i)=>true&&m.parentNode.parentNode.parentNode.querySelectorAll('.num')[i].textContent==k).style.getPropertyValue('--d')))`) as number[];
    assert.ok(d.every((x, i) => i === 0 || x > d[i - 1]!), "one after another: " + d); await r.wait(2200); assert.equal(await r.ev(`document.querySelectorAll('.mksvg.intro').length`), 0);
    const clock = () => r.ev(`document.querySelector('#va .glow').getAnimations()[0].currentTime`) as Promise<number>; const c0 = await clock(); await r.mouse("mouseMoved", ...(await r.at(2))); await r.wait(200); assert.ok((await clock()) > c0, "the breath runs on");
    await r.open(0, true); assert.equal(await r.ev(`document.querySelectorAll('.mksvg.intro').length+document.querySelector('#va .glow').getAnimations().length`), 0);
  });

  /* ---------- what an independent review broke ---------- */
  const type = (r: any, text: string) => r.send("Input.insertText", { text });
  const notes = (r: any) => r.posts.filter((p: any) => p.url.endsWith("/verdict") && p.body.status === "failed").map((p: any) => [p.body.note, p.body.regions]);
  const box = (r: any) => r.ev(`({open:!document.getElementById('pcomp').hidden,text:document.getElementById('vnote').value,pencil:[...document.querySelectorAll('.row')].some(x=>x.dataset.draft==='true'),about:document.querySelectorAll('#vchips .about').length})`);
  const SHUT = { open: false, text: "", pencil: false, about: 0 };
  const blur = (r: any) => r.ev(`document.activeElement.blur()`);

  it("a reopened note that was finished and saved is over: no box, no pencil, no old words, on the step, after Esc and about a change", async (t) => {
    const r = await rig(t); await r.open(0);
    await r.key("f"); await type(r, "half"); await r.ev(`document.getElementById('pbnext').click()`); await r.wait(400); await r.ev(`document.getElementById('pbprev').click()`); await r.wait(500); assert.equal((await box(r)).text, "half");
    await r.ev(`document.getElementById('vnote').focus()`); await type(r, " done"); await r.key("Enter"); await r.wait(250); assert.deepEqual(await box(r), SHUT); assert.deepEqual(notes(r), [["half done", undefined]]);
    await r.ev(`document.getElementById('vstat').click()`); assert.equal((await box(r)).text, "half done", "the saved words, not the draft's"); await r.key("Escape"); await r.wait(60); assert.equal((await box(r)).pencil, false, "untouched, so nothing waits");
    await r.ev(`document.getElementById('pbfail').click()`); await r.wait(200); await r.head(4); await blur(r); await r.key("f"); await type(r, "too"); await r.key("Escape"); await r.key("f"); await type(r, " high"); await r.key("Enter"); await r.wait(300);
    assert.deepEqual(await box(r), SHUT); assert.equal(notes(r).at(-1)![0], "E9 (Data): too high");
  });

  it("words typed while a note is being saved stay, and the next save takes the whole note with its change and its spot, once", async (t) => {
    const r = await rig(t); await r.open(0); r.ctl.slow = 500; await r.head(4); await blur(r); await r.key("f"); await type(r, "one"); await r.key("Enter"); await r.wait(150); await type(r, " and two"); await r.wait(700);
    assert.deepEqual(await box(r), { open: true, text: "one and two", pencil: false, about: 1 }); await r.key("Enter"); await r.wait(800); assert.deepEqual(await box(r), SHUT);
    assert.deepEqual(notes(r), [["E9 (Data): one", [1]], ["E9 (Data): one and two", [1]]]); assert.equal(r.posts.filter((p) => p.url.endsWith("/region")).length, 1);
  });

  it("a save that fails keeps the change's name and place for the next try", async (t) => {
    const r = await rig(t); await r.open(0); r.ctl.refuse = true; await r.head(4); await blur(r); await r.key("f"); await type(r, "too high"); await r.key("Enter"); await r.wait(250); assert.equal((await box(r)).text, "too high"); assert.equal((await box(r)).about, 1);
    r.ctl.refuse = false; await r.ev(`document.getElementById('vnote').focus()`); await r.key("Enter"); await r.wait(250); assert.deepEqual(notes(r).at(-1), ["E9 (Data): too high", [1]]); assert.equal(r.posts.filter((p) => p.url.endsWith("/region")).length, 1, "the place is cut once");
  });

  it("Undo never replaces newer words; a detached note stays detached; a saved note opened again keeps its spot", async (t) => {
    const r = await rig(t); await r.open(0); await r.key("f"); await type(r, "one"); await r.key("Enter"); await r.wait(200); await r.ev(`document.getElementById('pbfail').click()`); await r.wait(200); await r.key("f"); await type(r, "brand new"); await r.ev(`document.getElementById('undo').click()`); await r.wait(250); assert.equal((await box(r)).text, "brand new");
    await r.open(2); r.posts.length = 0; await r.head(1); await blur(r); await r.key("f"); await r.ev(`document.querySelector('#vchips .about button').click()`); await type(r, "all wrong"); await r.key("Escape"); await r.key("f"); assert.equal((await box(r)).about, 0); await r.key("Enter"); await r.wait(200); assert.deepEqual(notes(r), [["all wrong", undefined]]);
    await r.open(1); r.posts.length = 0; await r.head(1); await blur(r); await r.key("f"); await type(r, "back"); await r.key("Enter"); await r.wait(250); const ids = notes(r)[0]![1]; assert.equal(ids.length, 1); await r.ev(`document.getElementById('vstat').click()`); await r.ev(`(()=>{const n=document.getElementById('vnote');n.setSelectionRange(n.value.length,n.value.length)})()`); await type(r, " please"); await r.key("Enter"); await r.wait(250);
    assert.deepEqual(notes(r).at(-1), ["Chart1: back please", ids]);
  });

  it("a reload of the page keeps unsaved words, spots and the change they are about; a saved note leaves nothing behind", async (t) => {
    const r = await rig(t); await r.open(0); await r.head(4); await blur(r); await r.key("f"); await type(r, "half a thought"); await r.send("Page.reload"); await r.wait(1200);
    assert.equal((await box(r)).text, "half a thought"); assert.equal((await box(r)).about, 1); await r.ev(`document.getElementById('vnote').focus()`); await r.key("Enter"); await r.wait(300); assert.equal(notes(r).at(-1)![0], "E9 (Data): half a thought"); assert.equal(await r.ev(`sessionStorage.length`), 0);
    await r.ev(`document.getElementById('pbnote').click()`); await type(r, "sticky"); await r.send("Page.reload"); await r.wait(1200); await r.ev(`document.getElementById('pbnote').click()`); assert.equal(await r.ev(`document.getElementById('nnote').value`), "sticky");
  });

  it("a writing system's own Enter and Esc never save or close the note", async (t) => {
    const r = await rig(t); await r.open(0); await r.key("f"); await type(r, "\u65e5\u672c");
    for (const k of ["Enter", "Escape"]) { await r.ev(`(()=>{const n=document.getElementById('vnote');n.dispatchEvent(new KeyboardEvent('keydown',{key:'${k}',isComposing:true,bubbles:true}));n.dispatchEvent(new CompositionEvent('compositionend'));n.dispatchEvent(new KeyboardEvent('keydown',{key:'${k}',bubbles:true}))})()`); await r.wait(120); assert.equal((await box(r)).open, true, k); }
    assert.deepEqual(notes(r), []); await r.key("Enter"); await r.wait(200); assert.equal(notes(r).length, 1);
  });

  it("after a scroll, a press takes the change now under the pointer", async (t) => {
    const r = await rig(t); await r.send("Emulation.setDeviceMetricsOverride", { width: 1500, height: 560, deviceScaleFactor: 1, mobile: false }); await r.open(0); await r.ev(`document.getElementById('lbn').click()`); const p = await r.at(2); await r.click(...p); assert.equal((await r.st()).sel, "2"); await r.press(...p); assert.equal((await r.st()).sel, null);
    const y = await r.ev(`(()=>{const b=document.querySelector('#va .bx.cf[data-change="0"]').getBoundingClientRect(),a=document.querySelector('#va .bx.cf[data-change="1"]').getBoundingClientRect();return b.top+b.height/2-${p[1]}})()`); const x = await r.ev(`(()=>{const b=document.querySelector('#va .bx.cf[data-change="0"]').getBoundingClientRect();return b.left+b.width/2})()`);
    await r.click(x, p[1]); await r.press(x, p[1]); await r.send("Input.dispatchMouseEvent", { type: "mouseWheel", x, y: p[1], deltaX: 0, deltaY: y }); await r.wait(400); await r.press(x, p[1]); assert.equal((await r.st()).sel, "4");
  });

  it("a live update of the step on show: no verdict is taken until the new version is on screen", async (t) => {
    const r = await rig(t); r.ctl.model.live = true; await r.open(0); await r.head(4); await r.wait(80); let go = () => {}; r.ctl.holdView = new Promise<void>((f) => { go = f; });
    const c = CHANGES.k1!.changes as Array<{ label: string }>; CHANGES.k1!.changes = [{ label: "Data!A1", kind: "content", before: "p", after: "q", boxes: same({ x: 100, y: 100, w: 90, h: 40 }) }, ...c]; r.ctl.docs.k1 = await docOf("k1"); CHANGES.k1!.changes = c;
    const s = r.ctl.model.stops[0]!; s.change.viewUrl = "/timeline/7/view/k1?v=2"; s.change.key = "k1b"; s.change.note = "x"; r.ctl.etag++; await r.wait(1500); await blur(r); await r.key("p"); assert.equal(r.posts.filter((p) => p.url.endsWith("/verdict")).length, 0, "nothing on screen, nothing passed");
    r.ctl.holdView = null; go(); await r.wait(700); await r.key("p"); await r.wait(200); assert.equal(r.posts.filter((p) => p.url.endsWith("/verdict")).length, 1);
  });

  it("a redraw of the same step keeps the focus, the frost and the open chip", async (t) => {
    const r = await rig(t); await r.open(0); await r.head(4); await r.wait(80); const was = await r.st(); assert.equal(was.view, "text"); await r.send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 950, deviceScaleFactor: 1, mobile: false }); await r.wait(500);
    const now = await r.st(); assert.deepEqual([now.sel, now.frost, now.both, now.view], ["4", true, true, "text"]);
  });

  it("the places a focused change reads from stay outlined after the pointer passes over it", async (t) => {
    const r = await rig(t); await r.open(0); const lit = () => r.ev(`document.querySelectorAll('#va .bxref.on').length`); assert.equal(await lit(), 0); const p = await r.at(4); await r.click(...p); assert.equal(await lit(), 1); await r.mouse("mouseMoved", p[0] + 3, p[1] + 2); await r.mouse("mouseMoved", 5, 5); await r.wait(200); assert.equal(await lit(), 1); await r.key("Escape"); assert.equal(await lit(), 0);
  });

  it("a picture that cannot be loaded still shows where its changes are", async (t) => {
    const r = await rig(t); r.ctl.badPic = true; await r.open(0); await r.wait(300); assert.equal(await r.ev(`[...document.querySelectorAll('#va .mksvg,#va .mknums')].every(x=>+getComputedStyle(x).opacity>.9)`), true); assert.ok((await r.ev(`document.querySelector('#va .pagewrap').getBoundingClientRect().height`)) > 400); assert.deepEqual(r.problems, []);
  });

  it("Tab reaches the marks on the after alone, and with both sides open", async (t) => {
    const r = await rig(t); await r.open(0); const stops = () => r.ev(`[...document.querySelectorAll('.bx.cf')].filter(b=>b.tabIndex===0&&b.getBoundingClientRect().width>0).map(b=>b.dataset.side+b.dataset.change).join()`);
    assert.equal(await stops(), "after3"); await r.ev(`document.querySelector('.bx.cf[tabindex="0"]').focus()`); await r.key("Enter"); assert.equal((await r.st()).sel, "1"); assert.equal(await stops(), "after3"); await r.open(1); assert.equal(await stops(), "before0");
  });

  it("an enlarged picture fills in when its side arrives, and a double click on a word picks the word", async (t) => {
    const r = await rig(t); await r.open(0); let go = () => {}; r.ctl.holdPic = new Promise<void>((f) => { go = f; }); await r.send("Page.navigate", { url: `${r.base}&x=1#2` }); await r.wait(900); await r.head(1); await r.wait(100); go(); r.ctl.holdPic = null; await r.wait(500);
    assert.equal((await r.st()).view, "pictures", "same words, different picture"); assert.equal(await r.ev(`[...document.querySelectorAll('.mkcut canvas')].every(c=>[...c.getContext('2d').getImageData(0,0,c.width,c.height).data].some((v,i)=>i%4===0&&v<90))`), true);
    await r.open(0); await r.head(2); await r.wait(80); const c = await r.ev(`(()=>{const b=document.querySelector('.mkred').getBoundingClientRect();return [b.left+40,b.top+25]})()`); await r.mouse("mouseMoved", c[0], c[1]); await r.press(c[0], c[1], 1); await r.press(c[0], c[1], 2); await r.wait(500);
    assert.ok(String(await r.ev(`getSelection().toString().trim()`)).length > 2); assert.equal((await r.st()).view, "text"); await r.ev(`getSelection().removeAllRanges()`); await r.press(c[0], c[1], 1); await r.wait(450); assert.equal((await r.st()).view, "", "a single click on the words closes it");
  });

  it("a picture CoCheck compared itself works like the rest: numbered places, the after alone, frost, both places enlarged, no card", async (t) => {
    const r = await rig(t); await r.open(3); assert.deepEqual(lvl(await r.st()), AFTER); assert.deepEqual(await r.ev(`[...document.querySelectorAll('.mkhc')].map(x=>x.textContent)`), ["1Spot", "2Spot", "3Spot"], "two pieces of one line are one place, paired across the sides"); assert.equal(await r.ev(`document.querySelectorAll('#va .num').length`), 2);
    await r.click(...(await r.at(1))); await r.wait(80); const s = await r.st(); assert.deepEqual([lvl(s), s.view], [{ both: true, frost: true, sel: "1" }, "pictures"]); assert.equal(await r.ev(`document.querySelectorAll('.mkcut').length`), 2); assert.equal(await r.ev(`document.querySelectorAll('.notes .note').length+(document.getElementById('cmtbtn').hidden?0:1)`), 0, "no card");
    await r.key("n"); await r.wait(80); assert.equal((await r.st()).sel, "2"); assert.equal(await r.ev(`(document.querySelector('#va .mkfrost').style.clipPath.match(/M/g)||[]).length`), 2, "the same spot on the side that has no mark is clear"); assert.deepEqual(r.problems, []);
  });

  it("a change on one side only never points at a guessed place on the other: no window, no line, no frost there, unless the connector named one", async (t) => {
    CHANGES.one = { before: (x, y) => x > 100 && x < 480 && [310, 510].some((v) => y > v && y < v + 20), after: (x, y) => x > 100 && x < 480 && [710, 910].some((v) => y > v && y < v + 20), changes: ONE_SIDE }; t.after(() => { delete CHANGES.one; });
    const r = await rig(t); r.ctl.docs.k1 = await docOf("one"); await r.open(0); await r.ev(`document.getElementById('lbn').click()`); await r.wait(100);
    const pick = async (label: string) => { await r.ev(`[...document.querySelectorAll('.mkhc')].find(x=>x.textContent.slice(1)==='${label}').click()`); await r.wait(120); return { ...(await veil(r)), line: await r.ev(`getComputedStyle(document.querySelector('.mkline')).visibility==='visible'`), bar: await r.ev(`!!document.querySelector('#vb .mkbar').getAttribute('d')`), sel: !!(await r.st()).sel }; };
    assert.deepEqual(await pick("Gone"), { vb: [1, 2], va: [0, 0], line: false, bar: false, sel: true });
    assert.deepEqual(await pick("Gone, placed"), { vb: [1, 2], va: [1, 2], line: true, bar: false, sel: true });
    assert.deepEqual(await pick("Fresh"), { vb: [0, 0], va: [1, 2], line: false, bar: false, sel: true });
    assert.deepEqual(await pick("Fresh, placed"), { vb: [1, 1], va: [1, 2], line: true, bar: true, sel: true });
    await r.key("Escape"); await r.key("Escape"); await r.wait(80); assert.deepEqual(await veil(r), { vb: [0, 0], va: [0, 0] }); assert.deepEqual(r.problems, []);
  });

  it("a PDF page is not a still picture: its text moves, so a place with no partner opens nothing on the other side", async (t) => {
    const r = await rig(t), d = compared() as any; d.kind = "pdf"; d.file = "k4.pdf"; d.pictures.forEach((p: any) => { p.src = p.src.replace("preview/", "pdfpage/") + "/1"; }); r.ctl.docs.k4 = d; await r.open(3); await r.ev(`document.getElementById('lbn').click()`); await r.wait(80);
    const n = await r.ev(`document.querySelectorAll('.mkhc').length`); assert.equal(n, 3); const seen: unknown[] = []; for (let i = 1; i <= 3; i++) { await r.head(i); await r.wait(120); seen.push(await veil(r)); }
    assert.deepEqual(seen, [{ vb: [1, 2], va: [1, 2] }, { vb: [1, 2], va: [0, 0] }, { vb: [0, 0], va: [1, 2] }]); assert.deepEqual(r.problems, []);
  });

  /* ---------- what a real run showed ---------- */
  const tab = (r: any) => r.ev(`['ta','tb'].map(i=>(document.querySelector('#'+i+' .tab.on')||{}).textContent||'-').join()`);
  const seen = (r: any, side: string, id: string) => r.ev(`(()=>{const l=[...document.querySelectorAll('#${side} .bx.cf[data-change="${id}"]')];return l.some(b=>{const q=b.getBoundingClientRect(),h=b.closest('.vw[data-pane]').getBoundingClientRect(),y=q.top+q.height/2;return q.width>0&&y>h.top&&y<Math.min(h.bottom,innerHeight-64)})})()`);
  const hosts = (r: any) => r.ev(`['va','vb'].map(i=>{const h=document.querySelector('#'+i+'>.vw[data-pane]:not([hidden])');return [Math.round(h.scrollLeft),Math.round(h.scrollTop)]})`) as Promise<[number, number][]>;

  it("a change on another page tab takes both sides there, from its chip, N and B; changing tab by hand lets go of the focus", async (t) => {
    const r = await rig(t); await r.open(4); assert.equal(await tab(r), "Page 1 of 2,Page 1 of 2".replace(/Page/g, "page")); const n = (label: string) => r.ev(`[...document.querySelectorAll('.mkhc')].find(x=>x.textContent.includes('${label}')).click()`);
    await n("69"); await r.wait(150); assert.equal(await tab(r), "page 2 of 2,page 2 of 2"); assert.deepEqual([await seen(r, "va", "1"), await seen(r, "vb", "1")], [true, true]); const s = await r.st(); assert.deepEqual([s.frost, s.chips], [true, 1]);
    await n("32"); await r.wait(150); assert.equal(await tab(r), "page 1 of 2,page 1 of 2"); assert.deepEqual([await seen(r, "va", "0"), await seen(r, "vb", "0")], [true, true]);
    await r.ev(`document.querySelectorAll('#ta .tab')[1].click()`); await r.wait(100); assert.deepEqual(lvl(await r.st()), BOTH, "nothing left blurred for a change on the other tab");
    await r.key("Escape"); await r.ev(`document.querySelectorAll('#ta .tab')[1].click()`); await r.wait(60); await blur(r); for (let i = 0; i < 3; i++) await r.key("b"); await r.key("n"); await r.wait(100); const now = await r.st(); assert.ok(now.sel && now.frost); assert.equal(await seen(r, "va", (await r.ev(`document.querySelector('.mkhc.sel').dataset.change`))), true);
  });

  it("a change with no place never blurs or moves the page, and its chip is never empty: its values, the connector's words, or that it has no place", async (t) => {
    const r = await rig(t); await r.open(4); const at = await hosts(r);
    for (const [label, want] of [["29", /\(p\. 9\).*\(p\. 10\)|10/], ["12", /Size changed/], ["13", /Paragraph 13 Not marked on the page/]] as const) {
      await r.ev(`[...document.querySelectorAll('.mkhc')].find(x=>x.textContent.includes('Paragraph ${label}')).click()`); await r.wait(100); const s = await r.st(); assert.deepEqual([s.both, s.frost, s.view], [false, false, "text"], label); assert.match(await r.ev(`document.querySelector('.mkchip:not(.off) .mkop').textContent`), want);
      assert.equal(await r.ev(`[...document.querySelectorAll('.mkfrost')].filter(f=>getComputedStyle(f).visibility!=='hidden'&&+getComputedStyle(f).opacity>0).length`), 0); assert.deepEqual(await hosts(r), at);
    }
    await r.click(800, 700); assert.equal((await r.st()).chips, 0, "a click on the page puts the chip away"); await r.head(1); await r.wait(60); const before = (await r.st()).frost; await r.ev(`[...document.querySelectorAll('.mkhc')].find(x=>x.textContent.includes('Paragraph 13')).click()`); await r.wait(100); assert.deepEqual([before, (await r.st()).frost, (await r.st()).both], [true, false, true], "from a change in focus: the blur goes, both sides stay");
  });

  it("one change with several places: the line and the chip go to the place pressed and its partner; the same place again clears", async (t) => {
    const r = await rig(t); await r.open(4); const p = (i: number, side = "va") => r.ev(`(()=>{const b=document.querySelectorAll('#${side} .bx.cf[data-change="5"]')[${i}].getBoundingClientRect();return [b.left+b.width/2,b.top+b.height/2]})()`) as Promise<[number, number]>;
    const ends = () => r.ev(`(()=>{const l=document.querySelector('.mkline path').getBBox(),s=document.getElementById('stage').getBoundingClientRect();return [l.x+s.left,l.y+s.top,l.x+l.width+s.left,l.y+l.height+s.top]})()`) as Promise<number[]>;
    await r.ev(`document.getElementById('lbn').click()`); for (const i of [0, 3, 2]) { await r.click(...(await p(i))); await r.wait(60); const a = await p(i), b = await p(i, "vb"), e = await ends(); assert.ok(Math.abs(e[1]! - a[1]) < 6 && Math.abs(e[3]! - b[1]) < 6 && e[0]! > b[0] && e[2]! < a[0], `place ${i}: ${JSON.stringify({ e, a, b })}`); assert.equal((await r.st()).frost, true); await r.mouse("mouseMoved", 5, 5); }
    await r.click(...(await p(2, "vb"))); await r.wait(60); assert.deepEqual(lvl(await r.st()), BOTH, "its partner is the same place");
  });

  it("the pulse and the breath run on both sides, one beat for each number, and the before pulses when it is opened", async (t) => {
    const r = await rig(t); await r.open(0, false); await r.wait(1800); const d = await r.ev(`['va','vb'].map(i=>[...document.querySelectorAll('#'+i+' .glow')].map(g=>g.getAnimations().map(a=>a.effect.getTiming().delay).join()).sort().join('|'))`); assert.equal(d[0], d[1]); assert.ok(d[0].split("|").every((x: string) => x !== ""));
    await r.wait(1500); assert.equal(await r.ev(`document.querySelectorAll('.mksvg.intro').length`), 0); await r.ev(`document.getElementById('lbn').click()`); await r.wait(120); assert.deepEqual(await r.ev(`['va','vb'].map(i=>document.querySelectorAll('#'+i+' .mksvg.intro').length)`), [0, 1]); await r.wait(2500); assert.equal(await r.ev(`document.querySelectorAll('.mksvg.intro').length`), 0);
  });

  it("a double click on a page, or the button by its name, gives that side the whole view, and again brings both back; a change brings both back; Esc goes one step at a time", async (t) => {
    const r = await rig(t); await r.open(0); await r.ev(`document.getElementById('lbn').click()`); const view = () => r.ev(`['pb','pa'].map(i=>Math.round(document.getElementById(i).getBoundingClientRect().width))`) as Promise<[number, number]>; const both = await view(); assert.ok(both[0] > 300 && both[1] > 300);
    const blank = (side: string) => r.ev(`(()=>{const b=document.getElementById('${side}').getBoundingClientRect();return [b.left+b.width*.9,b.top+b.height*.35]})()`) as Promise<[number, number]>; const twice = async (p: [number, number]) => { await r.mouse("mouseMoved", 5, 5); await r.mouse("mouseMoved", ...p); await r.press(...p, 1); await r.press(...p, 2); await r.wait(120); };
    await twice(await blank("pb")); let v = await view(); assert.ok(v[0] > both[0] * 1.9 && v[1] === 0, "before alone " + v); assert.equal(await r.ev(`document.getElementById('zoomctl').getBoundingClientRect().width>0`), true, "the zoom control is still there"); await twice(await blank("pb")); assert.deepEqual(await view(), both);
    await twice(await blank("pa")); v = await view(); assert.ok(v[1] > both[1] * 1.9 && v[0] === 0, "after alone " + v); await twice(await blank("pa")); assert.deepEqual(await view(), both);
    await r.ev(`document.getElementById('xpb').click()`); await r.wait(80); assert.equal((await view())[1], 0); assert.equal(await r.ev(`document.getElementById('xpb').title`), "Show both sides (double-click the page)"); await r.click(...(await r.at(2, "vb"))); await r.wait(80); assert.deepEqual([lvl(await r.st()), await view()], [{ both: true, frost: true, sel: "2" }, both]);
    await r.key("Escape"); await r.ev(`document.getElementById('xpb').click()`); await r.wait(60); await blur(r); await r.key("Escape"); assert.deepEqual(await view(), both); await r.key("Escape"); assert.deepEqual(lvl(await r.st()), AFTER);
    await r.mouse("mouseMoved", 5, 5); const m = await r.at(2); await r.mouse("mouseMoved", ...m); await r.press(...m, 1); await r.press(...m, 2); await r.wait(100); assert.deepEqual(lvl(await r.st()), { both: true, frost: true, sel: "2" }, "on a change a double click is one press"); assert.deepEqual(r.problems, []);
  });

  it("with motion on, either side grows to the whole view and back with no jump", async (t) => {
    const r = await rig(t); await r.open(0, false); await r.wait(400); await r.ev(`document.getElementById('lbn').click()`); await r.wait(800);
    for (const [btn, pane] of [["xpb", "pb"], ["xpb", "pb"], ["xpa", "pa"], ["lbn", "pa"]] as const) {
      await r.ev(`(()=>{const q=()=>{const w=[...document.querySelectorAll('#${pane} .pagewrap')].find(x=>x.clientWidth>0).getBoundingClientRect();return [w.left,w.width]};window.L=[q()];const me=window.R=(window.R0=(window.R0||0)+1);(function k(){if(window.R!==me)return;window.L.push(q());requestAnimationFrame(k)})();document.getElementById('${btn}').click()})()`); await r.wait(750); const L = await r.ev(`window.R=0;window.L`) as number[][];
      const big = Math.max(...L.slice(1).map((x, i) => Math.max(Math.abs(x[0]! - L[i]![0]!), Math.abs(x[1]! - L[i]![1]!)))); assert.ok(L.length > 12 && big < 170, `${btn}: largest step ${big.toFixed(0)} in ${L.length} frames`); assert.ok(Math.abs(L[0]![1]! - L.at(-1)![1]!) > 200, "it changed size");
      assert.equal(await r.ev(`['pa','pb','colb'].map(i=>document.getElementById(i).style.transform+document.getElementById(i).style.opacity).join('')`), "");
    }
  });

  it("a page with more than fits is dragged around from anywhere, marks included; both sides and the chip go with it; it is never a click, and a wobble never a drag", async (t) => {
    const r = await rig(t); await r.open(0); const pull = async (x: number, y: number, dx: number, dy: number, back = false) => { await r.mouse("mouseMoved", x, y); await r.mouse("mousePressed", x, y); for (let i = 1; i <= 5; i++) await r.mouse("mouseMoved", x + dx * i / 5, y + dy * i / 5, 1, true); if (back) await r.mouse("mouseMoved", x, y, 1, true); await r.mouse("mouseReleased", back ? x : x + dx, back ? y : y + dy); await r.wait(90); };
    const free = () => r.ev(`(()=>{const b=document.querySelector('#va>.vw').getBoundingClientRect();return [b.left+b.width*.5,b.top+b.height*.3]})()`) as Promise<[number, number]>;
    assert.equal(await r.ev(`getComputedStyle(document.querySelector('#va .pagewrap')).cursor`), "grab"); let f = await free(); const s0 = (await hosts(r))[0]![1]; await pull(...f, 0, 60); assert.equal((await hosts(r))[0]![1], Math.max(0, s0 - 60)); await pull(...f, 0, -40); assert.equal((await hosts(r))[0]![1], Math.max(0, s0 - 60) + 40); assert.deepEqual(lvl(await r.st()), AFTER);
    await r.ev(`(()=>{const z=document.getElementById('zoomr');z.value=50;z.dispatchEvent(new Event('input'))})()`); await r.wait(80); await r.head(4); await r.wait(80); let h0 = await hosts(r); const chip = () => r.ev(`(()=>{const b=document.querySelector('.mksf').getBoundingClientRect();return [Math.round(b.left),Math.round(b.top)]})()`) as Promise<[number, number]>; const c0 = await chip(); const m = await r.at(4); h0 = await hosts(r); const c1 = await chip(); void c0;
    await pull(...m, -40, 30); const h1 = await hosts(r), c2 = await chip(); assert.deepEqual([h1[0]![0] - h0[0]![0], h1[0]![1] - h0[0]![1]], [40, -30], "dragged by a mark"); assert.deepEqual(h1[0], h1[1], "both sides"); assert.ok(Math.abs(c2[0] - c1[0] + 40) < 3 && Math.abs(c2[1] - c1[1] - 30) < 3, "the chip follows"); assert.equal((await r.st()).sel, "4", "still in focus");
    await pull(...(await r.at(4)), -60, 40, true); assert.equal((await r.st()).sel, "4", "out and back is still a drag"); const h2 = await hosts(r); const q = await r.at(4); await r.mouse("mouseMoved", ...q); await r.mouse("mousePressed", ...q); await r.mouse("mouseMoved", q[0] + 2, q[1] + 1, 1, true); await r.mouse("mouseReleased", q[0] + 2, q[1] + 1); await r.wait(80); assert.deepEqual(await hosts(r), h2); assert.equal((await r.st()).sel, null, "a wobble is a click");
    /* let go where the page cannot see it: the next move with no button held ends the drag */
    f = await free(); await r.mouse("mouseMoved", ...f); await r.mouse("mousePressed", ...f); await r.mouse("mouseMoved", f[0] - 20, f[1], 1, true); const h3 = await hosts(r); await r.ev(`dispatchEvent(new PointerEvent('pointermove',{clientX:${f[0] - 200},clientY:${f[1]},buttons:0}))`); await r.ev(`dispatchEvent(new PointerEvent('pointermove',{clientX:${f[0] - 300},clientY:${f[1]},buttons:1}))`); assert.deepEqual(await hosts(r), h3); await r.mouse("mouseReleased", ...f); assert.equal(await r.ev(`document.getElementById('stage').classList.contains('panning')`), false);
    r.posts.length = 0; await blur(r); await r.key("f"); const h4 = await hosts(r); f = await free(); await pull(...f, 60, 50); assert.deepEqual(await hosts(r), h4, "with a note open a drag draws"); await r.wait(100); assert.equal(r.posts.filter((x) => x.url.endsWith("/region")).length, 1); assert.deepEqual(r.problems, []);
  });

  it("a new 128-page document is its pages and the word New: no marks, no row, no card, pages fetched as they come near, and a strip that leaves the page its room", async (t) => {
    const r = await rig(t); await r.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] }); await r.send("Page.navigate", { url: `${r.base}#5` }); await r.wait(1500);
    const s = await r.ev(`({label:document.getElementById('lsa').textContent,marks:document.querySelectorAll('.bx,.num,.mkhc').length,card:document.getElementById('cmtbtn').hidden,pages:document.querySelectorAll('#va .pagewrap').length,loaded:[...document.querySelectorAll('#va .pagewrap img')].filter(i=>i.complete&&i.naturalWidth).length,col:document.querySelector('#va .pscroll').getBoundingClientRect().height,strip:document.getElementById('sta').getBoundingClientRect().height})`);
    assert.deepEqual([s.label, s.marks, s.card, s.pages], ["New", 0, true, 128]); assert.ok(s.loaded < 20, "loaded " + s.loaded); assert.ok(s.col > 400 && s.strip < 120, JSON.stringify(s)); assert.deepEqual(r.problems, []);
  });

  /* ---------- what the second independent review broke ---------- */
  const named = (r: any, label: string) => r.ev(`[...document.querySelectorAll('.mkhc')].find(x=>x.textContent.includes('${label}')).click()`);
  const lbn = (r: any) => r.ev(`document.getElementById('lbn').click()`); const xpb = (r: any) => r.ev(`document.getElementById('xpb').click()`);
  const widths = (r: any) => r.ev(`['pb','pa'].map(i=>Math.round(document.getElementById(i).getBoundingClientRect().width))`) as Promise<[number, number]>;
  /* the point of a side's page under a point of the window, as fractions of the page */
  const under = (r: any, side: string, x: number, y: number) => r.ev(`(()=>{const w=[...document.querySelectorAll('#${side} .pagewrap')].find(x=>x.clientWidth>0).getBoundingClientRect();return [(${x}-w.left)/w.width,(${y}-w.top)/w.height]})()`) as Promise<[number, number]>;
  const zoomTo = (r: any, v: number) => r.ev(`(()=>{const z=document.getElementById('zoomr');z.value=${v};z.dispatchEvent(new Event('input'))})()`);

  it("a change with places on two tabs goes to the one on the tab showing, scrolled out of sight or not", async (t) => {
    const r = await rig(t); await r.open(4); await r.ev(`document.querySelectorAll('#ta .tab')[1].click()`); await r.ev(`document.querySelector('#va>.vw:not([hidden])').scrollTop=900`); await r.wait(80); await named(r, "Z9"); await r.wait(120);
    assert.equal(await tab(r), "page 2 of 2,page 2 of 2"); assert.equal(await seen(r, "va", "6"), true); assert.equal((await r.st()).chips, 1);
    await r.ev(`document.querySelectorAll('#ta .tab')[0].click()`); await r.ev(`document.querySelector('#va>.vw:not([hidden])').scrollTop=0`); await r.wait(80); await named(r, "Z9"); await r.wait(120); assert.equal(await tab(r), "page 1 of 2,page 1 of 2"); assert.equal(await seen(r, "va", "6"), true);
  });

  it("the before alone ends above the docked bar, scrolls by Page Down, and carries its notes to their places", async (t) => {
    const r = await rig(t); await r.open(0); await lbn(r); await xpb(r); await r.wait(80); const b = () => r.ev(`document.querySelector('#vb>.vw').getBoundingClientRect().bottom`); assert.ok((await b()) <= 950 - 64, "bottom " + await b());
    await blur(r); const top = () => r.ev(`document.querySelector('#vb>.vw').scrollTop`) as Promise<number>; const t0 = await top(); await r.send("Input.dispatchKeyEvent", { type: "keyDown", key: "PageDown", code: "PageDown", windowsVirtualKeyCode: 34 }); await r.wait(100); assert.ok((await top()) > t0 + 100);
    await r.open(0); await r.ev(`document.getElementById('lbn').click()`); await r.ev(`(()=>{const o=fetch;window.fetch=(u,i)=>String(u).includes('/review/status')?o(u,i).then(x=>x.json()).then(j=>({ok:true,status:200,json:async()=>({...j,notes:[{id:1,text:'look',region:{change:'k1',side:'before',kind:'picture',page:null,rect:[.5,.2,.1,.05]},where:'x',stop:'chg-k1'}]})})):o(u,i)})()`);
    await r.ev(`document.getElementById('pbnote').click()`); await type(r, "n"); await r.key("Enter"); await r.wait(250); await xpb(r); await r.wait(120); const d = await r.ev(`(()=>{const m=document.querySelector('.nmark').getBoundingClientRect(),w=document.querySelector('#vb .pagewrap').getBoundingClientRect();return [(m.left+m.width/2-w.left)/w.width,(m.top+m.height/2-w.top)/w.height]})()`); assert.ok(Math.abs(d[0] - 0.5) < 0.03 && Math.abs(d[1] - 0.2) < 0.03, "marker at " + d);
  });

  for (const still of [true, false]) it(`a double click keeps the point under the pointer, zoomed in, both ways and on either side${still ? "" : ", with motion on"}`, async (t) => {
    const r = await rig(t); await r.open(0, still); await lbn(r); await r.wait(still ? 60 : 800); await zoomTo(r, 30); await r.ev(`document.querySelectorAll('#va>.vw').forEach(h=>{h.scrollLeft=9999;h.scrollTop=500})`); await r.wait(120);
    for (const side of ["vb", "va"]) { const p = await r.ev(`(()=>{const h=document.querySelector('#${side}>.vw').getBoundingClientRect();for(let y=h.top+120;y<h.bottom-120;y+=17)for(let x=h.right-60;x>h.left+60;x-=23){const e=document.elementFromPoint(x,y);if(e&&e.closest('.pagewrap')&&!e.closest('.bx,.num'))return [x,y,(x-h.left)/h.width]}})()`) as [number, number, number];
      const was = await under(r, side, p[0], p[1]); await r.mouse("mouseMoved", p[0], p[1]); await r.press(p[0], p[1], 1); await r.press(p[0], p[1], 2); await r.wait(still ? 120 : 800); const x = await r.ev(`(()=>{const h=document.querySelector('#${side}>.vw').getBoundingClientRect();return h.left+${p[2]}*h.width})()`) as number; const now = await under(r, side, x, p[1]);
      assert.ok(Math.abs(now[0] - was[0]) < 0.03 && Math.abs(now[1] - was[1]) < 0.02, `${side}: ${was} then ${now}`); await (side === "vb" ? xpb(r) : lbn(r)); await r.wait(still ? 120 : 800); const h = await hosts(r); assert.deepEqual(h[0], h[1]); assert.ok(h[0]![1] > 100, "not back at the top: " + JSON.stringify(h)); await r.mouse("mouseMoved", 5, 5); }
  });

  it("the cross from the before alone opens the after where the before was", async (t) => {
    const r = await rig(t); await r.open(0); await lbn(r); await xpb(r); await r.ev(`document.querySelector('#vb>.vw').scrollTop=600`); await r.wait(80); const a = await under(r, "vb", 700, 500); await r.ev(`document.getElementById('splitclose').click()`); await r.wait(100); const b = await under(r, "va", 700, 500); assert.ok(Math.abs(a[1] - b[1]) < 0.02, `${a} then ${b}`); assert.deepEqual(lvl(await r.st()), AFTER);
  });

  it("a live redraw keeps the page tab, the place that was pressed and its line", async (t) => {
    const r = await rig(t); await r.open(4); const redraw = async () => { await r.send("Emulation.setDeviceMetricsOverride", { width: 1150, height: 950, deviceScaleFactor: 1, mobile: false }); await r.wait(500); await r.send("Emulation.setDeviceMetricsOverride", { width: 1500, height: 950, deviceScaleFactor: 1, mobile: false }); await r.wait(500); };
    await lbn(r); const q = await r.ev(`(()=>{const b=document.querySelectorAll('#va .bx.cf[data-change="5"]')[3].getBoundingClientRect();return [b.left+b.width/2,b.top+b.height/2]})()`); await r.click(q[0], q[1]); await redraw(); const y = await r.ev(`(()=>{const l=document.querySelector('.mkline path').getBBox(),s=document.getElementById('stage').getBoundingClientRect(),b=document.querySelectorAll('#va .bx.cf[data-change="5"]')[3].getBoundingClientRect();return l.y+s.top-(b.top+b.height/2)})()`); assert.ok(Math.abs(y) < 6, "line off by " + y);
    await r.ev(`document.querySelectorAll('#ta .tab')[1].click()`); await named(r, "Z9"); await r.wait(80); await redraw(); assert.equal(await tab(r), "page 2 of 2,page 2 of 2"); assert.equal((await r.st()).frost, true);
  });

  it("the enlarged pictures are of the place pressed, and the chip lies on none of the change's places when it can", async (t) => {
    const r = await rig(t); CHANGES.k5!.after = (x, y) => y > 510 && y < 530 && x > 820 && x < 980; r.ctl.docs.k5 = await docOf("k5"); await r.open(4); await lbn(r); const at5 = (i: number) => r.ev(`(()=>{const b=document.querySelectorAll('#va .bx.cf[data-change="5"]')[${i}].getBoundingClientRect();return [b.left+b.width/2,b.top+b.height/2]})()`) as Promise<[number, number]>;
    const dark = () => r.ev(`(()=>{const c=[...document.querySelectorAll('.mkchip:not(.off) .mkcut canvas')].at(-1);return [...c.getContext('2d').getImageData(0,0,c.width,c.height).data].some((v,i)=>i%4===0&&v<90)})()`); const got = []; for (const i of [0, 1]) { await r.click(...(await at5(i))); await r.wait(60); got.push(await dark()); await r.mouse("mouseMoved", 5, 5); } assert.deepEqual(got, [false, true]);
    const over = await r.ev(`(()=>{const c=document.querySelector('.mkchip:not(.off) .mkcl').getBoundingClientRect();return [...document.querySelectorAll('.bx.cf[data-change="5"]')].filter(b=>{const q=b.getBoundingClientRect();return q.width&&c.left<q.right-2&&q.left<c.right-2&&c.top<q.bottom-2&&q.top<c.bottom-2}).length})()`); assert.equal(over, 0);
  });

  it("from the before alone, a step whose contents are never shown is whole, with no buttons for a side", async (t) => {
    const r = await rig(t); await r.open(4); await lbn(r); await xpb(r); await r.ev(`document.getElementById('pbnext').click();document.getElementById('pbnext').click()`); await r.wait(600); assert.ok((await widths(r)).every((w) => w > 300), JSON.stringify(await widths(r))); assert.equal(await r.ev(`document.getElementById('xpb').hidden&&document.getElementById('xpa').hidden`), true);
  });

  it("pressed again while a side is growing, it turns round; Esc then is one step, to both sides", async (t) => {
    const r = await rig(t); await r.open(0, false); await lbn(r); await r.wait(800); const both = await widths(r);
    await xpb(r); await r.wait(120); await xpb(r); await r.wait(800); assert.deepEqual(await widths(r), both); await xpb(r); await r.wait(120); await blur(r); await r.key("Escape"); await r.wait(800); assert.deepEqual(await widths(r), both); await xpb(r); await r.wait(800); assert.equal((await widths(r))[1], 0); await xpb(r); await r.wait(120); await xpb(r); await r.wait(800); assert.equal((await widths(r))[1], 0, "turned round on the way back"); assert.deepEqual(r.problems, []);
  });

  it("Esc lets go of an added change that has only its empty place; a double click just after a drag is not one", async (t) => {
    const r = await rig(t); await r.open(4); await named(r, "Y1"); await r.wait(80); assert.equal((await r.st()).chips, 1); await blur(r); await r.key("Escape"); assert.deepEqual([(await r.st()).chips, (await r.st()).sel], [0, null]); assert.deepEqual(r.problems, []);
    await r.open(0); await lbn(r); const w = await widths(r); const p: [number, number] = [1400, 500]; await r.mouse("mouseMoved", ...p); await r.mouse("mousePressed", ...p); await r.mouse("mouseMoved", p[0] - 6, p[1], 1, true); await r.mouse("mouseReleased", p[0] - 6, p[1]); await r.press(p[0] - 6, p[1], 2); await r.wait(100); assert.deepEqual(await widths(r), w);
  });

  it("in a narrow window the Before button opens both sides on the same rows", async (t) => {
    const r = await rig(t); await r.send("Emulation.setDeviceMetricsOverride", { width: 1000, height: 900, deviceScaleFactor: 1, mobile: false }); await r.open(0); await r.ev(`document.querySelector('#va>.vw').scrollTop=400`); await r.wait(80); await lbn(r); await r.wait(120); const h = await hosts(r); assert.deepEqual(h[0], h[1]); assert.ok(h[0]![1] > 100);
  });

  /* ---------- the 2026-12-14 reviews, as the owner ruled ---------- */
  const ver = (k: string) => ({ change: k, stop: `chg-${k}`, sha: "0".repeat(64), lane: "main", chip: "C", at: null, label: "Changed", kind: "modified", kept: true });
  const ticks = (r: any) => r.ev(`({list:[...document.querySelectorAll('#fileslist .fi')].map(b=>b.querySelector('.jm').className.slice(3)),strip:[...document.querySelectorAll('#strip .vn')].map(b=>b.querySelector('.jm')?b.querySelector('.jm').className.slice(3):'-')})`);
  const press = async (r: any, id: string) => { const p = await r.ev(`(()=>{const b=document.getElementById('${id}').getBoundingClientRect();return [b.left+b.width/2,b.top+b.height/2]})()`); await r.click(p[0], p[1]); await r.wait(300); };

  it("Deliverables: the ticks on the file rows and the version cards are right when the page opens and after every verdict", async (t) => {
    const r = await rig(t);
    (r.ctl.model as any).files = [{ file: "work/k1.xlsx", name: "k1.xlsx", start: "kept", versions: [ver("k3"), ver("k1")] }, { file: "work/k2.xlsx", name: "k2.xlsx", start: "kept", versions: [ver("k2")] }];
    const load = async () => { await r.send("Page.navigate", { url: "about:blank" }); await r.send("Page.navigate", { url: `${r.base}#v=files` }); for (let i = 0; i < 50; i++) { await r.wait(100); if (await r.ev(`!document.getElementById('progress').hidden&&document.querySelectorAll('#strip .vn').length===4`)) break; } await r.wait(300); };
    await load();
    const open = ["open", "open"], none = ["-", "-", "-", "-"];
    assert.deepEqual(await ticks(r), { list: open, strip: none }, "nothing judged yet");
    await r.ev(`fetch('/timeline/7/review/verdict'+location.search,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({stop:'chg-k1',status:'passed',note:''})}).then(x=>x.status)`);
    await load();
    assert.deepEqual(await ticks(r), { list: ["pass", "open"], strip: ["-", "-", "pass", "-"] }, "reopened after a Pass: the ticks are there at once, no other file picked");
    await press(r, "pbpass"); assert.deepEqual(await ticks(r), { list: open, strip: none }, "Pass again clears it");
    await press(r, "pbpass");
    assert.deepEqual(await ticks(r), { list: ["pass", "open"], strip: ["-", "-", "pass", "-"] }, "Pass ticks the file and the version it judged");
    await r.key("f"); await type(r, "wrong total"); await r.key("Enter"); await r.wait(300);
    assert.deepEqual(await ticks(r), { list: ["fail", "open"], strip: ["-", "-", "fail", "-"] }, "Pass changed to Fail: the card's tick becomes a cross");
    await press(r, "pbfail");
    assert.deepEqual(await ticks(r), { list: open, strip: none }, "cleared");
    await press(r, "undo");
    assert.deepEqual(await ticks(r), { list: ["fail", "open"], strip: ["-", "-", "fail", "-"] }, "undone");
    assert.equal(await r.ev(`document.getElementById('progtext').textContent`), "1 of 7 changes reviewed");
    assert.deepEqual(r.problems, []);
  });

  it("Deliverables: Now carries no sentence of CoCheck's above the view; a version keeps its own line, and the view is the same", async (t) => {
    const r = await rig(t);
    (r.ctl.model as any).files = [{ file: "work/k1.xlsx", name: "k1.xlsx", start: "kept", versions: [ver("k3"), ver("k1")] }];
    await r.send("Page.navigate", { url: "about:blank" }); await r.send("Page.navigate", { url: `${r.base}#v=files` }); for (let i = 0; i < 50; i++) { await r.wait(100); if (await r.ev(`[...document.querySelectorAll('#va img')].some(i=>i.complete)`)) break; } await r.wait(300);
    const head = () => r.ev(`({order:document.getElementById('fvorder').textContent,cur:document.querySelector('#strip .vn.cur').dataset.p,marks:[...document.querySelectorAll('#va img')].map(i=>i.getAttribute('src').replace(/[?].*/,'')).join()})`);
    const now = await head();
    assert.equal(now.cur, "3"); assert.equal(now.order, "", "no sentence about the file as it is now");
    assert.match(now.marks, /cpic\/[0-9a-f]{64}/, "Now shows the last version's after");
    await r.key("ArrowLeft"); await r.wait(400);
    const v2 = await head(); assert.equal(v2.cur, "2"); assert.equal(v2.order, "Cv2 of 2: changed by Claude.", "the chip, then the line"); assert.equal(v2.marks, now.marks, "the same picture as Now");
    assert.deepEqual(r.problems, []);
  });

  it("Undo puts a failed step back with its spots: the one drawn and the one of the change it is about, after a Pass and after a clear by the Fail button", async (t) => {
    const r = await rig(t); await r.open(0); await r.head(4); await blur(r); await r.key("f"); await type(r, "too high");
    const p = await r.at(2); await r.mouse("mouseMoved", ...p); await r.mouse("mousePressed", ...p); await r.mouse("mouseMoved", p[0] + 40, p[1] + 30, 1, true); await r.mouse("mouseReleased", p[0] + 40, p[1] + 30); await r.wait(200);
    await r.ev(`document.getElementById('vnote').focus()`); await r.key("Enter"); await r.wait(300);
    const saved = r.posts.filter((x) => x.url.endsWith("/verdict")).at(-1)!.body;
    assert.equal(saved.status, "failed"); assert.equal(saved.regions.length, 2, "the drawn spot and the change's own");
    const last = () => r.posts.filter((x) => x.url.endsWith("/verdict")).at(-1)!.body;
    await blur(r); await r.key("p"); await r.wait(300); assert.equal(last().status, "passed");
    await r.key("u"); await r.wait(400);
    assert.deepEqual(last(), saved, "U after P: the fail, its note and both spots");
    await press(r, "pbfail"); assert.equal(last().status, "not_reviewed");
    await press(r, "undo"); await r.wait(200);
    assert.deepEqual(last(), saved, "Undo after the Fail button cleared it: the same");
    assert.deepEqual(r.problems, []);
  });

  it("F on a step already failed opens its saved note to edit, as a click on the note does; saving keeps the note's spot", async (t) => {
    const r = await rig(t); await r.open(1); await r.head(1); await blur(r); await r.key("f"); await type(r, "gone too soon"); await r.key("Enter"); await r.wait(300);
    const first = r.posts.filter((x) => x.url.endsWith("/verdict")).at(-1)!.body;
    await blur(r); await r.key("f"); await r.wait(100);
    assert.deepEqual(await box(r), { open: true, text: first.note, pencil: false, about: 0 }, "the saved note, not an empty box");
    await r.ev(`(()=>{const n=document.getElementById('vnote');n.setSelectionRange(n.value.length,n.value.length)})()`); await type(r, ", put it back"); await r.key("Enter"); await r.wait(300);
    assert.deepEqual(notes(r).at(-1), [`${first.note}, put it back`, first.regions], "saved as an edit of the old note, its spot kept");
    await r.key("Escape"); await r.ev(`document.getElementById('vstat').click()`); await r.wait(100);
    assert.equal((await box(r)).text, `${first.note}, put it back`, "the click opens the same");
    assert.deepEqual(r.problems, []);
  });

  const until = async (r: any, x: string, ms = 12000) => { for (let i = 0; i < ms / 100; i++) { if (await r.ev(x)) return true; await r.wait(100); } return false; };
  const other = (r: any, body: unknown) => fetch(r.base.replace("/?", "/timeline/7/review/verdict?"), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  it("two tabs: a verdict given elsewhere reaches this one, so Pass here is seen to replace it and Undo puts it back; a note being typed and a save in flight are never undone", async (t) => {
    const r = await rig(t); await r.open(0);
    await other(r, { stop: "chg-k1", status: "failed", note: "A says no" });
    assert.ok(await until(r, `document.getElementById('pbfail').getAttribute('aria-pressed')==='true'&&document.getElementById('progtext').textContent==='1 of 7 changes reviewed'`), "the other tab's fail shows here");
    assert.equal(await r.ev(`document.getElementById('vstat').textContent.indexOf('A says no')>=0`), true, "with its note");
    await blur(r); await press(r, "pbpass"); await r.wait(200);
    await r.key("u"); await r.wait(400);
    const last = () => r.posts.filter((x) => x.url.endsWith("/verdict")).at(-1)!.body;
    assert.deepEqual(last(), { stop: "chg-k1", status: "failed", note: "A says no" }, "Undo puts the other tab's fail back, note and all");
    await blur(r); await r.key("f"); await r.wait(100); await r.ev(`document.getElementById('vnote').select()`); await type(r, "B is typing");
    await other(r, { stop: "chg-k1", status: "passed", note: "" });
    await r.wait(6000);
    assert.deepEqual(await box(r), { open: true, text: "B is typing", pencil: false, about: 0 }, "the note being typed stays");
    /* a read that left before the save and lands after it (it holds the verdicts as they were: passed) */
    r.ctl.statusSlow = 4000; r.ctl.etag++; await r.wait(3500);
    await r.ev(`document.getElementById('vnote').focus()`); await r.key("Enter"); await r.wait(300);
    assert.equal(last().note, "B is typing");
    await r.wait(4000); r.ctl.statusSlow = 0;
    assert.equal(await r.ev(`document.getElementById('pbfail').getAttribute('aria-pressed')+document.getElementById('pbpass').getAttribute('aria-pressed')`), "truefalse", "the old read lays nothing over the save");
    assert.deepEqual(r.problems, []);
  });

  it("a failed read of the verdicts keeps everything on screen, off; it tries again quietly, then says so with Try again; a good read brings it all back", async (t) => {
    const r = await rig(t); await r.open(0);
    await blur(r); await r.key("f"); await type(r, "half a thought");
    r.ctl.statusFail = 100; r.ctl.etag++;
    assert.ok(await until(r, `document.getElementById('pbpass').disabled`, 8000), "a read failed: Pass is off");
    const look = () => r.ev(`({box:!document.getElementById('pcomp').hidden&&document.getElementById('vnote').value,pass:document.getElementById('pbpass').offsetWidth>0&&document.getElementById('pbpass').disabled,fail:document.getElementById('pbfail').offsetWidth>0&&document.getElementById('pbfail').disabled,note:document.getElementById('pbnote').offsetWidth>0&&document.getElementById('pbnote').disabled,signoff:document.getElementById('submit').offsetWidth>0&&document.getElementById('submit').disabled,line:document.getElementById('trouble').hidden?'':document.getElementById('troubletext').textContent,retry:!document.getElementById('troubleretry').hidden})`);
    assert.deepEqual(await look(), { box: "half a thought", pass: true, fail: true, note: true, signoff: true, line: "", retry: false }, "on screen, off, the note kept, nothing said yet");
    await r.ev(`document.getElementById('vnote').focus()`); await r.key("Enter"); await r.wait(200);
    assert.equal((await box(r)).text, "half a thought", "Enter saves nothing and keeps the words");
    assert.equal(r.posts.filter((x) => x.url.endsWith("/verdict")).length, 0);
    assert.ok(await until(r, `!document.getElementById('trouble').hidden`, 20000), "after the quiet tries, the line");
    assert.deepEqual(await look(), { box: "half a thought", pass: true, fail: true, note: true, signoff: true, line: "CoCheck can’t read this task’s verdicts right now, so Pass, Fail, Note and Sign off are off. They come back as soon as it answers.", retry: true });
    r.ctl.statusFail = 0; await r.ev(`document.getElementById('troubleretry').click()`);
    assert.ok(await until(r, `document.getElementById('trouble').hidden&&!document.getElementById('pbpass').disabled`, 3000), "Try again: back");
    assert.equal((await box(r)).text, "half a thought");
    await r.ev(`document.getElementById('vnote').focus()`); await r.key("Enter"); await r.wait(300);
    assert.equal(notes(r).at(-1)![0], "half a thought", "and it saves");
    assert.deepEqual(r.problems, []);
  });

  /* ---------- the review of bf4c7d84 ---------- */
  const sendbacks = (r: any) => r.posts.filter((x: any) => /\/sendback(-copy)?$/.test(x.url)).map((x: any) => [x.url.endsWith("-copy") ? "copy" : x.body.preview ? "preview" : "record", x.body.basis === undefined ? null : "basis"]);

  it("an untouched Send back panel stays after this tab's own verdict; it goes when a failed step arrives from elsewhere", async (t) => {
    const r = await rig(t); await r.open(0);
    await blur(r); await r.key("f"); await type(r, "wrong"); await r.key("Enter"); await r.wait(400);
    await r.ev(`document.getElementById('sendback').click()`); await r.wait(400);
    assert.equal(await r.ev(`document.getElementById('sbout').hidden`), false);
    await r.wait(9000);
    assert.equal(await r.ev(`document.getElementById('sbout').hidden`), false, "nine seconds on, the panel is still there");
    await other(r, { stop: "chg-k2", status: "failed", note: "B says no" });
    assert.ok(await until(r, `document.getElementById('sbout').hidden`, 9000), "another failed step: the text no longer covers it, so it goes");
    assert.deepEqual(sendbacks(r), [["preview", null]], "nothing recorded");
    assert.deepEqual(r.problems, []);
  });

  /* ---------- the send-back panel's small points (owner ruling, 2026-12-14) ---------- */
  it("the Send back panel opens at its first line, its message shows inside it, and Esc closes it: untouched as Done does, edited put away for Send back to bring back", async (t) => {
    const r = await rig(t); r.ctl.pad = 200; await r.open(0);
    await blur(r); await r.key("f"); await type(r, "wrong"); await r.key("Enter"); await r.wait(400);
    await r.ev(`document.getElementById('sendback').click()`); await r.wait(400);
    assert.deepEqual(await r.ev(`(()=>{const t=document.getElementById('sbtext');return {shown:!document.getElementById('sbout').hidden,long:t.scrollHeight>t.clientHeight,top:t.scrollTop,caret:t.selectionStart,focus:document.activeElement===t};})()`), { shown: true, long: true, top: 0, caret: 0, focus: true }, "a long text opens at its top, the cursor on its first line");
    assert.equal(await r.ev(`document.getElementById('sbout').contains(document.getElementById('sbmsg'))`), true, "the panel's message sits inside the panel, never under it");
    await r.key("Escape"); await r.wait(200);
    assert.deepEqual(await r.ev(`({hidden:document.getElementById('sbout').hidden,text:document.getElementById('sbtext').value,focus:document.activeElement&&document.activeElement.id})`), { hidden: true, text: "", focus: "sendback" }, "untouched: Esc is Done");
    await r.ev(`document.getElementById('sendback').click()`); await r.wait(400);
    await r.ev(`(()=>{const t=document.getElementById('sbtext');t.value+=' MY EDIT';t.dispatchEvent(new Event('input'));})()`);
    await blur(r); await r.key("Escape"); await r.wait(200);
    assert.equal(await r.ev(`document.getElementById('sbout').hidden`), true, "Esc with the focus outside the text closes it too");
    await r.ev(`document.getElementById('sendback').click()`); await r.wait(200);
    assert.deepEqual(await r.ev(`({hidden:document.getElementById('sbout').hidden,edit:/MY EDIT$/.test(document.getElementById('sbtext').value),msg:document.getElementById('sbmsg').textContent})`), { hidden: false, edit: true, msg: "Your edited text is kept. Press Done to start over." }, "the edited text comes back");
    assert.deepEqual(sendbacks(r), [["preview", null], ["preview", null]], "nothing recorded by opening or closing");
    assert.deepEqual(r.problems, []);
  });

  /* ---------- a real run, 2026-12-14 ---------- */
  const panel = (r: any) => r.ev(`({open:!document.getElementById('sbout').hidden,text:document.getElementById('sbtext').value,msg:document.getElementById('sbmsg').textContent,bar:document.getElementById('sbbar').textContent})`) as Promise<{ open: boolean; text: string; msg: string; bar: string }>;
  const pushBtn = (r: any, id: string) => r.ev(`document.getElementById('${id}').click()`);
  const failNow = async (r: any, why: string) => { await blur(r); await r.key("f"); await type(r, why); await r.key("Enter"); await r.wait(400); };
  const clips = (r: any) => r.send("Browser.grantPermissions", { permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"] });
  const untilPolled = async (r: any) => { r.ctl.polled = false; for (let i = 0; i < 100; i++) { if (r.ctl.polled) return true; await r.wait(80); } return false; };

  it("the session's name is edited in place: Enter saves, Escape does not, an empty box goes back to the first request; a refused save puts the old one back and says so", async (t) => {
    const r = await rig(t); await r.open(0);
    const at = () => r.ev(`({name:document.getElementById('taskname').textContent,editing:!document.getElementById('tasknamein').hidden,bar:document.getElementById('sbbar').textContent})`) as Promise<{ name: string; editing: boolean; bar: string }>;
    const sent = () => r.posts.filter((x) => x.url.endsWith("/review/name")).map((x) => x.body.name);
    const edit = async (text: string, key: string) => { await r.ev(`document.getElementById('taskname').click()`); await type(r, text); await r.key(key); await r.wait(250); };
    const auto = (await at()).name;
    await edit("Nope", "Escape"); assert.deepEqual(await at(), { name: auto, editing: false, bar: "" }); assert.deepEqual(sent(), []);
    await edit("pf", "Enter"); assert.deepEqual(await at(), { name: "pf", editing: false, bar: "" }); assert.deepEqual(sent(), ["pf"], "P and F typed in the box judge nothing");
    assert.equal(r.posts.filter((x) => x.url.endsWith("/verdict")).length, 0);
    await r.ev(`(()=>{document.getElementById('taskname').click();document.getElementById('tasknamein').value='';document.getElementById('tasknamein').blur();})()`); await r.wait(250);
    assert.equal((await at()).name, auto); assert.deepEqual(sent(), ["pf", ""]);
    r.ctl.nameFail = true; await edit("Lost", "Enter"); assert.deepEqual(await at(), { name: auto, editing: false, bar: "Not now." });
    assert.deepEqual(r.problems, []);
  });

  it("leaving the name box: untouched it saves nothing, even when the name changed meanwhile; a press on a button elsewhere lands; a save is not undone by an answer from before it", async (t) => {
    const r = await rig(t); await r.open(0); const name = () => r.ev(`document.getElementById('taskname').textContent`);
    const sent = () => r.posts.filter((x) => x.url.endsWith("/review/name")).map((x) => x.body.name);
    const click = async (id: string) => { const p = await r.ev(`(()=>{const b=document.getElementById('${id}').getBoundingClientRect();return [b.left+b.width/2,b.top+b.height/2]})()`) as [number, number]; await r.mouse("mouseMoved", p[0], p[1]); await r.mouse("mousePressed", p[0], p[1]); await r.wait(120); await r.mouse("mouseReleased", p[0], p[1]); await r.wait(300); };
    await r.ev(`document.getElementById('taskname').click()`); (r.ctl.model as any).name = "From another tab"; r.ctl.etag++;
    assert.ok(await until(r, `document.getElementById('taskname').textContent==='From another tab'`, 9000)); await r.key("Enter"); await r.wait(200);
    assert.deepEqual(sent(), []); assert.equal(await name(), "From another tab");
    await r.ev(`(()=>{window.__hits=0;document.getElementById('vsteps').addEventListener('click',()=>{window.__hits++});document.getElementById('taskname').click()})()`); await type(r, "M"); await click("vsteps");
    assert.deepEqual(sent(), ["M"]); assert.equal(await r.ev(`window.__hits`), 1, "one press on the view switch lands, though the box beside it closes");
    r.ctl.modelSlow = 900; r.ctl.etag++; assert.ok(await untilPolled(r)); (r.ctl as any).polled = false;
    await r.ev(`document.getElementById('taskname').click()`); await type(r, "Mine"); await r.key("Enter");
    for (let i = 0; i < 12; i++) { assert.equal(await name(), "Mine", `still there after ${i * 100} ms`); await r.wait(100); }
    assert.deepEqual(r.problems, []);
  });

  it("words typed while a Copy is on its way are kept by Esc; Done on them, with nothing left to send, takes the button away", async (t) => {
    const r = await rig(t); await clips(r); await r.open(0); await failNow(r, "wrong one"); await pushBtn(r, "sendback"); await r.wait(400);
    r.ctl.sbSlow = 700; await pushBtn(r, "sbcopy"); await r.wait(60); await r.ev(`document.getElementById('sbtext').focus()`); await type(r, "TYPED LATE "); await r.wait(1100);
    await r.key("Escape"); await r.wait(200); r.ctl.sbSlow = 0; await pushBtn(r, "sendback"); await r.wait(300);
    assert.match((await panel(r)).text, /TYPED LATE/);
    await r.key("Escape"); await r.wait(100); await blur(r); await r.key("u"); await r.ev(`document.getElementById('undo').click()`); await r.wait(400); await pushBtn(r, "sendback"); await r.wait(300); await pushBtn(r, "sbclose"); await r.wait(100);
    assert.equal(await r.ev(`document.getElementById('sendback').hidden`), true);
    assert.deepEqual(r.problems, []);
  });

  it("the rail's nodes sit evenly on the line, from the start marker up", async (t) => {
    const r = await rig(t); await r.open(0); await r.ev(`document.getElementById('vsteps').click()`); await r.wait(400);
    const ys = await r.ev(`[...document.querySelectorAll('#tl .mark')].map(m=>{const b=m.getBoundingClientRect();return Math.round((b.top+b.bottom)/2)}).sort((a,b)=>a-b)`) as number[];
    assert.ok(ys.length > 2); assert.deepEqual([...new Set(ys.slice(1).map((y, i) => y - ys[i]!))], [28]);
  });

  /* ---------- the review of 908c2d68 ---------- */

  it("a sticky note's refused spot says so in sight while the Send back panel is closed", async (t) => {
    const r = await rig(t); r.ctl.regionFail = true; await r.open(0); await pushBtn(r, "pbnote"); await r.wait(300);
    const p = await r.ev(`(()=>{const b=document.querySelector('#va .pagewrap').getBoundingClientRect();return [b.left+120,Math.max(b.top,200)+60]})()`) as [number, number];
    await r.mouse("mouseMoved", p[0], p[1]); await r.mouse("mousePressed", p[0], p[1]); await r.mouse("mouseMoved", p[0] + 80, p[1] + 60, 1, true); await r.mouse("mouseReleased", p[0] + 80, p[1] + 60); await r.wait(400);
    assert.equal(await r.ev(`document.body.innerText.includes('That picture is gone.')`), true);
  });

  it("Esc in the sign-off question closes the question and leaves the Send back panel behind it", async (t) => {
    const r = await rig(t); r.ctl.statusExtra = { notes: [{ id: 5, text: "a note", regionId: null }], submit: { blocking: [], superseded: [], notReviewed: ["chg-k2", "chg-k3"], eligible: true } };
    await r.open(0); await r.wait(300); await pushBtn(r, "sendback"); await r.wait(400); await pushBtn(r, "submit"); await r.wait(200);
    assert.equal(await r.ev(`document.getElementById('subdlg').open`), true);
    await r.key("Escape"); await r.wait(200);
    assert.equal(await r.ev(`document.getElementById('subdlg').open`), false); assert.equal((await panel(r)).open, true);
  });

  it("edited text that was copied is finished: Esc ends it, and the next Send back is a new one with the new fail", async (t) => {
    const r = await rig(t); await clips(r); await r.open(0); await failNow(r, "first fail"); await pushBtn(r, "sendback"); await r.wait(400); await type(r, "MY EDIT ");
    await pushBtn(r, "sbcopy"); await r.wait(800); await r.ev(`document.getElementById('sbtext').focus()`); await r.key("Escape"); await r.wait(200);
    assert.deepEqual(await panel(r), { open: false, text: "", msg: "", bar: "" });
    await pushBtn(r, "pbnext"); await r.wait(1000); await failNow(r, "second fail"); await pushBtn(r, "sendback"); await r.wait(400);
    const now = await panel(r); assert.match(now.text, /second fail/); assert.doesNotMatch(now.text, /MY EDIT/);
    await type(r, "AGAIN "); await pushBtn(r, "sbcopy"); await r.wait(800); await type(r, "MORE "); await r.key("Escape"); await r.wait(200); await pushBtn(r, "sendback"); await r.wait(300);
    assert.match((await panel(r)).text, /MORE/, "words typed after the copy are kept");
  });

  it("a Copy closed over by Esc still says how it ended, under the bar; its edited text comes back only if it was not copied", async (t) => {
    const r = await rig(t); await clips(r); await r.open(0); await failNow(r, "wrong one"); await pushBtn(r, "sendback"); await r.wait(400); await type(r, "MY EDIT ");
    r.ctl.sbSlow = 600; await pushBtn(r, "sbcopy"); await r.wait(80); await r.key("Escape"); await r.wait(1300);
    assert.deepEqual([(await panel(r)).open, (await panel(r)).bar], [false, "Copied."]);
    r.ctl.sbSlow = 0; await pushBtn(r, "sendback"); await r.wait(400); assert.doesNotMatch((await panel(r)).text, /MY EDIT/);
    await type(r, "KEEP ME "); await r.ev(`navigator.clipboard.write=()=>new Promise((_,no)=>setTimeout(()=>no(new Error('no')),900))`);
    r.ctl.sbSlow = 600; await pushBtn(r, "sbcopy"); await r.wait(80); await r.key("Escape"); await r.wait(1300);
    assert.deepEqual([(await panel(r)).open, (await panel(r)).bar], [false, "Could not copy; select the text and copy it yourself."]);
    await pushBtn(r, "sendback"); await r.wait(300); assert.match((await panel(r)).text, /KEEP ME/);
  });

  it("Esc calls off a panel still on its way; an untouched Copy closed over by Esc and then refused says nothing was copied", async (t) => {
    const r = await rig(t); await clips(r); await r.open(0); await failNow(r, "wrong one"); r.ctl.sbSlow = 600;
    await pushBtn(r, "sendback"); await r.wait(100); await r.key("Escape"); await r.wait(900); assert.equal((await panel(r)).open, false);
    await pushBtn(r, "sendback"); await r.wait(900); assert.equal((await panel(r)).open, true);
    await other(r, { stop: "chg-k2", status: "failed", note: "B says no" }); await pushBtn(r, "sbcopy"); await r.wait(80); await r.key("Escape"); await r.wait(1200);
    assert.deepEqual([(await panel(r)).open, (await panel(r)).bar], [false, "Nothing was copied: failed steps or notes changed. Press Send back again."]);
  });

  it("Copy after the failed steps changed records nothing and copies nothing: the panel is made again and says so; the next Copy records what it shows", async (t) => {
    const r = await rig(t); await r.send("Browser.grantPermissions", { permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"] }); await r.open(0);
    await blur(r); await r.key("f"); await type(r, "wrong one"); await r.key("Enter"); await r.wait(400);
    await r.ev(`document.getElementById('sendback').click()`); await r.wait(400);
    await r.ev(`(()=>{const t=document.getElementById('sbtext');t.value+=' MY EDIT';t.dispatchEvent(new Event('input'));})()`);
    await r.ev(`document.getElementById('pbnext').click()`); await r.wait(1200);
    await blur(r); await r.key("f"); await type(r, "wrong two"); await r.key("Enter"); await r.wait(400);
    assert.equal(await r.ev(`document.getElementById('sbout').hidden`), false, "edited text stays on show");
    await r.ev(`navigator.clipboard.writeText('before')`);
    await r.ev(`document.getElementById('sbcopy').click()`); await r.wait(800);
    assert.deepEqual(sendbacks(r), [["preview", null], ["record", "basis"], ["preview", null]], "the record was refused; no copy row; the panel made again");
    assert.equal(await r.ev(`navigator.clipboard.readText()`), "before", "nothing copied");
    assert.equal(await r.ev(`document.getElementById('sbmsg').textContent`), "Failed steps or notes changed since this text was made, so it was made again. Check it and press Copy again. Your changes to the text were not kept.");
    const now = await r.ev(`document.getElementById('sbtext').value`) as string;
    assert.match(now, /wrong two/); assert.doesNotMatch(now, /MY EDIT/);
    await r.ev(`document.getElementById('sbcopy').click()`); await r.wait(800);
    assert.deepEqual(sendbacks(r).slice(3), [["record", "basis"], ["copy", null]]);
    assert.equal(await r.ev(`navigator.clipboard.readText()`), `${now}\n\nMARK1`);
    assert.deepEqual(r.posts.filter((x) => x.url.endsWith("-copy")).map((x) => x.body), [{ id: 1, text: `${now}\n\nMARK1` }]);
    assert.deepEqual(r.problems, []);
  });

  it("while the verdicts cannot be read, Undo and the sign-off question save nothing either", async (t) => {
    const r = await rig(t); await r.open(0);
    await blur(r); await r.key("p"); await r.wait(400);
    r.ctl.statusExtra = { submit: { blocking: [], superseded: [], notReviewed: ["chg-k2", "chg-k3"], eligible: true } }; r.ctl.etag++;
    await r.wait(3500);
    const verdicts = () => r.posts.filter((x) => x.url.endsWith("/verdict")).length, submits = () => r.posts.filter((x) => x.url.endsWith("/submit")).length;
    assert.equal(verdicts(), 1);
    await r.ev(`document.getElementById('submit').click()`); await r.wait(200);
    assert.equal(await r.ev(`document.getElementById('subdlg').open`), true, "the question is open");
    r.ctl.statusFail = 100; r.ctl.etag++;
    assert.ok(await until(r, `document.getElementById('pbpass').disabled`, 8000), "the verdicts cannot be read");
    await r.ev(`document.getElementById('subgo').click()`); await r.wait(300);
    assert.equal(submits(), 0, "no sign-off saved");
    await r.ev(`document.getElementById('undo').click()`); await r.wait(300);
    assert.equal(verdicts(), 1, "no undo saved");
    assert.equal(await r.ev(`document.getElementById('vmsg').textContent`), "CoCheck can’t be reached right now, so nothing was saved.");
  });
});
