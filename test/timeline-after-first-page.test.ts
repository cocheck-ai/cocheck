// The review page opens a step with pictures on both sides on the after alone. A click or Enter on an after box pins the change's chip and opens the
// before beside it; Esc, the close button or the same box again closes it. Chips expand on a click to the full values. A setting opens every
// pictured step side by side. Page code runs in node over the vm harness (test/helpers/made-page.ts); layout and centring are measured in a browser.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import type { Pixels } from "../src/connector/png-pixels.ts";
import { connectorRowDoc } from "../src/connector/row-doc.ts";
import { renderReviewShell } from "../src/timeline/rail/page.ts";
import { drawn as drawnBase, mkNode, N } from "./helpers/made-page.ts";
// the page has no timers in this harness; a chip fold waits on one, so they are collected and run by the test (tickUpTo)
const drawn = (served: unknown, o: Parameters<typeof drawnBase>[1] = {}) => drawnBase(served, { manualTimers: true, ...o });
import { png } from "./helpers/png-writer.ts";

// the harness node's classList.remove and removeChild do nothing; these tests watch classes and children go away
Object.defineProperty(N.prototype, "classList", {
  get() {
    const s = this as N;
    const has = (c: string) => s.className.split(/\s+/).includes(c);
    return { toggle: () => false, add: (c: string) => { if (!has(c)) s.className = (s.className + " " + c).trim(); }, remove: (c: string) => { s.className = s.className.split(/\s+/).filter((x) => x && x !== c).join(" "); }, contains: has };
  },
});
(N.prototype as unknown as { removeAttribute(k: string): void }).removeAttribute = function (this: N, k: string) { delete this.attrs[k]; };
(N.prototype as unknown as { removeChild(c: N): N }).removeChild = function (this: N, c: N) { this.children = this.children.filter((x) => x !== c); c.parentNode = null; return c; };

const encode = (p: Pixels): Buffer => png(p.width, p.height, (x, y) => { const o = (y * p.width + x) * 4; return [p.rgba[o]!, p.rgba[o + 1]!, p.rgba[o + 2]!]; });
function table(marks: number[], width = 60): Pixels {
  const height = marks.length * 10, rgba = Buffer.alloc(width * height * 4, 255);
  marks.forEach((m, i) => { for (let r = 1; r < 9; r++) for (let x = m; x < m + 6; x++) { const o = ((i * 10 + r) * width + x) * 4; rgba[o] = 0; rgba[o + 1] = 0; rgba[o + 2] = 0; } });
  return { width, height, rgba };
}
const store = new Map<string, Buffer>();
const pic = (p: Pixels): string => { const b = encode(p), sha = createHash("sha256").update(b).digest("hex"); store.set(sha, b); return `cpic/${sha}`; };
const rowOf = (frozen: unknown) => ({ connector: "excel", subject: "Book.xlsx", served: { kind: "frozen" as const, ref: createHash("sha256").update(JSON.stringify(frozen)).digest("hex") }, changes: [], caveats: [] });
const readPicture = async (src: string): Promise<Buffer | undefined> => store.get(src.slice(5));
const serve = async (frozen: unknown): Promise<unknown> => connectorRowDoc(rowOf(frozen) as never, { before: null, after: null, readFrozen: async () => frozen, readPicture });
const cls = (n: N, c: string): boolean => n.className.split(/\s+/).includes(c);

const row = (y: number) => ({ x: 0, y, w: 60, h: 10 });
const both = (y: number) => [{ view: "sum", before: row(y), after: row(y) }];
const views = () => [{ id: "sum", label: "Summary", before: pic(table([5, 15, 25])), after: pic(table([5, 40, 25])) }];
const doc = (changes: unknown[], v: unknown[] = views()) => ({ spec: "cocheck.changes/2", views: v, changes });
const BEFORE = "=Data!C3+Data!C4+Data!C5+Data!C6+Data!C7+Data!C8+Data!C9+Data!C10+Data!C11+Data!C12+Data!C13+Data!C14+Data!C15+Data!C16+Data!C17+Data!C18+Data!C19";
const AFTER = BEFORE.replace("C19", "C20");

type Page = Awaited<ReturnType<typeof drawn>>;
const boxOf = (p: Page, change: string, side: string): N => p.all.find((n) => cls(n, "bx") && cls(n, "cf") && n.getAttribute("data-change") === change && n.getAttribute("data-side") === side)!;
const press = (n: N, name = "click", e: Record<string, unknown> = {}): void => { for (const f of n.listeners[name] ?? []) f({ stopPropagation() {}, preventDefault() {}, ...e }); };
const key = (p: Page, k: string): void => { for (const f of p.listeners.keydown ?? []) f({ key: k, target: mkNode(), preventDefault() {}, stopPropagation() {} }); };
const beforeShown = (p: Page): boolean => !p.byId("colb").hidden;
const onStage = (n: N): boolean => { for (let x: N | null = n; x; x = x.parentNode) if (x.id === "va" || x.id === "vb") return true; return false; };
const pinned = (p: Page): N | undefined => p.all.find((n) => cls(n, "cf-cm") && cls(n, "pin") && onStage(n));
const full = (n: N): N | undefined => n.descendants().find((d) => cls(d, "ck-full"));
const chipRow = (p: Page): N[] => p.byId("chiprow").children;
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 30));


const withFormula = (): unknown[] => [{ label: "Data!C3", name: "Total", kind: "formula", before: BEFORE, after: AFTER, boxes: both(10) }];

describe("after first: a step with pictures on both sides opens on the after alone", () => {
  it("the before column is hidden, the stage is the after's, and no close-up row exists", async () => {
    const p = await drawn(await serve(doc(withFormula())));
    assert.equal(p.byId("colb").hidden, true, "the before column is hidden");
    assert.ok(cls(p.byId("stage"), "afterfirst") && !cls(p.byId("stage"), "split"));
    assert.equal(p.all.filter((n) => cls(n, "cucell") || cls(n, "closeup")).length, 0, "no close-up cell");
    const html = renderReviewShell({ task: 7 } as never);
    assert.ok(!/id="cu[ab]"/.test(html) && !/class="closeup/.test(html), "the page has no close-up row");
    assert.ok(boxOf(p, "0", "after") && boxOf(p, "0", "before"), "both sides keep their boxes (the before is only hidden)");
  });

  it("a created file (nothing on the before) shows no split and a box click does not open one", async () => {
    const v = [{ id: "sum", label: "Summary", after: pic(table([5, 40, 25])) }];
    const p = await drawn(await serve(doc([{ label: "Data!C3", name: "Total", kind: "formula", before: BEFORE, after: AFTER, boxes: [{ view: "sum", after: row(10) }] }], v)));
    assert.ok(!cls(p.byId("stage"), "afterfirst"), "not an after-first step");
    const b = boxOf(p, "0", "after"); assert.ok(b, "its box is drawn");
    press(b);
    assert.ok(!cls(p.byId("stage"), "split") && !pinned(p) && p.byId("colb").hidden !== true, "no split opened");
  });

  it("there is no on-page switch and no key S", async () => {
    const html = renderReviewShell({ task: 7 } as never);
    assert.ok(!/Side by side<|id="sbs"|aria-keyshortcuts="S"/.test(html), "no switch in the page");
    const p = await drawn(await serve(doc(withFormula())));
    key(p, "s"); key(p, "S");
    assert.equal(beforeShown(p), false, "S opens nothing");
  });
});

describe("the region tool owns the pointer", () => {
  it("with the fail composer open, a box click does not open the split", async () => {
    const p = await drawn(await serve(doc(withFormula())));
    press(p.byId("pbfail")); await settle();
    assert.equal(p.byId("pcomp").hidden, false, "the fail composer is open");
    press(boxOf(p, "0", "after"));
    assert.equal(beforeShown(p), false, "no split");
    assert.ok(!cls(p.byId("stage"), "split") && pinned(p) === undefined);
    press(boxOf(p, "0", "after"), "keydown", { key: "Enter" });
    assert.equal(beforeShown(p), false, "Enter on the box is held back too");
  });
});

describe("the chip expands to the full values", () => {
  it("a header chip with a 120 character formula holds the whole before and after strings once clicked, and Esc folds it first", async () => {
    assert.ok(BEFORE.length > 100);
    const p = await drawn(await serve(doc([{ label: "Data!C3", name: "Total", kind: "formula", before: BEFORE, after: AFTER }])));
    const c = chipRow(p)[0]!; assert.ok(cls(c, "chip2"));
    assert.ok(!c.textContent.includes(BEFORE), "the chip is cut at rest");
    press(c);
    assert.ok(full(c)!.textContent.includes(BEFORE) && full(c)!.textContent.includes(AFTER), "the full before and after are in it");
    key(p, "Escape");
    assert.equal(c.getAttribute("aria-expanded"), "false", "Esc folds the chip at once");
    await p.tickUpTo(300);
    assert.equal(full(c), undefined, "and the body is gone when the motion ends");
  });

  it("a value over 4000 characters is cut with the count of what is left", async () => {
    const long = "x".repeat(4000) + "y".repeat(25);
    const p = await drawn(await serve(doc([{ label: "Data!C3", name: "Total", kind: "content", before: "a", after: long }])));
    const c = chipRow(p)[0]!; press(c);
    const t = full(c)!.textContent;
    assert.match(t, /and 25 more characters$/);
    assert.ok(!t.includes("y"), "the cut text is gone");
  });

  it("an open chip has Before and After captions, each value whole, and the changed words of two long values marked without eliding any word", async () => {
    const SB = "The delivery plan covers the first quarter, the staffing and the risks we expect, and the old budget line stays in force";
    const SA = SB.replace("old budget", "new budget");
    const p = await drawn(await serve(doc([{ label: "Data!C3", name: "Total", kind: "content", before: SB, after: SA }])));
    const c = chipRow(p)[0]!; press(c);
    const f = full(c)!, kids = f.descendants();
    assert.deepEqual(kids.filter((d) => cls(d, "ck-cap")).map((d) => d.textContent), ["Before", "After"]);
    const val = (side: string): N => kids.find((d) => cls(d, "ck-side") && cls(d, side))!.descendants().find((d) => cls(d, "ck-val"))!;
    assert.equal(val("ck-b").textContent, SB, "the before value is whole");
    assert.equal(val("ck-a").textContent, SA, "the after value is whole");
    assert.deepEqual(val("ck-b").descendants().filter((d) => cls(d, "mk")).map((d) => d.textContent), ["old"], "the removed word is marked");
    assert.deepEqual(val("ck-a").descendants().filter((d) => cls(d, "mk")).map((d) => d.textContent), ["new"], "the added word is marked");
    assert.ok(!f.textContent.includes("\u2026"), "no word is replaced by an ellipsis");
  });

  it("a value with a line break shows whole and unmarked; a short value shows plain", async () => {
    const two = BEFORE + "\n" + BEFORE;
    const p = await drawn(await serve(doc([{ label: "Data!C3", name: "Total", kind: "content", before: two, after: two + "x" }, { label: "Data!C4", name: "Note", kind: "content", before: "a", after: "b" }])));
    const [c0, c1] = chipRow(p).filter((n) => cls(n, "chip2")); press(c0!); press(c1!);
    assert.equal(full(c0!)!.descendants().filter((d) => cls(d, "mk")).length, 0, "a value with a line break is not word-diffed");
    assert.ok(full(c0!)!.textContent.split(BEFORE).length >= 3, "and is whole");
    assert.equal(full(c1!)!.descendants().filter((d) => cls(d, "mk")).length, 0);
  });

});

describe("a change boxed only on the hidden before", () => {
  // the removed thing is on the first row of the before; the after has no mark there, so the box claims the only differing band
  const gone = (): unknown[] => [{ id: "sum", label: "Summary", before: pic(table([5, 15, 25])), after: pic(table([40, 15, 25])) }];
  const removed = (): unknown[] => [{ label: "Chart1", name: "Sales trend", kind: "content", mark: "removed", before: "chart", boxes: [{ view: "sum", before: row(0) }] }];

  it("opens as a header chip with a before mark (the false clean: nothing marks it on the after)", async () => {
    const s = await serve(doc(removed(), gone())) as { split: { open: Array<{ change: number; why: string }>; onBox: number[] } };
    assert.deepEqual(s.split.open, [{ change: 0, why: "beforeOnly" }]);
    const p = await drawn(s);
    const chips = chipRow(p).filter((n) => cls(n, "chip2"));
    assert.equal(chips.length, 1, "the change is in the header row");
    assert.ok(chips[0]!.textContent.includes("Sales trend"));
    assert.ok(chips[0]!.descendants().some((d) => cls(d, "ck-bm")), "with the before mark");
    assert.equal(p.all.filter((n) => cls(n, "bx") && cls(n, "cf") && n.getAttribute("data-side") === "after").length, 0, "and nothing on the after");
  });

  it("a change boxed on the after does not also open as a header chip (noise)", async () => {
    const s = await serve(doc([{ label: "Data!C3", name: "Total", kind: "content", before: "1", after: "2", boxes: both(10) }, { label: "Data!C4", name: "Added", kind: "content", mark: "added", after: "x", boxes: [{ view: "sum", after: row(10) }] }])) as { split: { open: unknown[]; onBox: number[] } };
    assert.deepEqual(s.split.open, [], "neither opens");
    assert.deepEqual(s.split.onBox, [0, 1]);
    const p = await drawn(s);
    assert.equal(chipRow(p).filter((n) => cls(n, "chip2")).length, 0, "no header chip for either");
  });
});

describe("the setting", () => {
  it("sits beside the timeline-order setting, off by default", async () => {
    const html = renderReviewShell({ task: 7 } as never);
    assert.match(html, /id="railorder"[^>]*>Newest First<\/button><button[^>]*id="sbsbtn" aria-pressed="false"[^>]*>Always open side by side<\/button>/);
  });

  it("on, every pictured step opens split; the choice is stored", async () => {
    const p = await drawn(await serve(doc(withFormula())), { prefs: { sideBySide: true } });
    assert.equal(beforeShown(p), true, "opens split with no click");
    assert.equal(pinned(p), undefined, "nothing is pinned until a box is clicked");
    assert.equal(p.byId("sbsbtn").getAttribute("aria-pressed"), "true");
  });

  it("turning it on opens the step on show, off closes it, and each is posted", async () => {
    const p = await drawn(await serve(doc(withFormula())));
    assert.equal(beforeShown(p), false);
    press(p.byId("sbsbtn"));
    assert.equal(beforeShown(p), true);
    press(p.byId("sbsbtn"));
    assert.equal(beforeShown(p), false);
    assert.deepEqual(p.posts.map((x) => x.body), [{ sideBySide: true }, { sideBySide: false }]);
  });

  it("the notes count on the before sits on the After label", async () => {
    const html = renderReviewShell({ task: 7 } as never);
    const after = html.slice(html.indexOf('id="lsa"'), html.indexOf('id="pa"'));
    assert.match(after, /id="lbn"/);
  });
});
