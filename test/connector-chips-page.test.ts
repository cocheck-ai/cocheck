// The review page draws a served v2 change list as chips: open changes in the step's chip row, the rest on their boxes, one grey folded
// line, no sentences. Values show their whitespace and invisible characters; refs are outlined while the change is hovered.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import type { Pixels } from "../src/connector/png-pixels.ts";
import { connectorRowDoc } from "../src/connector/row-doc.ts";
import { drawn, type N } from "./helpers/made-page.ts";
import { png } from "./helpers/png-writer.ts";

const encode = (p: Pixels): Buffer => png(p.width, p.height, (x, y) => { const o = (y * p.width + x) * 4; return [p.rgba[o]!, p.rgba[o + 1]!, p.rgba[o + 2]!]; });
function table(marks: number[], width = 60): Pixels {
  const height = marks.length * 10, rgba = Buffer.alloc(width * height * 4, 255);
  marks.forEach((m, i) => { for (let r = 1; r < 9; r++) for (let x = m; x < m + 6; x++) { const o = ((i * 10 + r) * width + x) * 4; rgba[o] = 0; rgba[o + 1] = 0; rgba[o + 2] = 0; } });
  return { width, height, rgba };
}
/** Pictures are named as the store names them (cpic/<sha256 of the PNG>), and read back from this map. */
const store = new Map<string, Buffer>();
const pic = (p: Pixels): string => { const b = encode(p), sha = createHash("sha256").update(b).digest("hex"); store.set(sha, b); return `cpic/${sha}`; };
/** A frozen list is named by the hash of its bytes, as the store names it. */
const rowOf = (frozen: unknown) => ({ connector: "excel", subject: "E016.xlsx", served: { kind: "frozen" as const, ref: createHash("sha256").update(JSON.stringify(frozen)).digest("hex") }, changes: [], caveats: [] });
const readPicture = async (src: string): Promise<Buffer | undefined> => store.get(src.slice(5));
const serve = async (frozen: unknown): Promise<unknown> => connectorRowDoc(rowOf(frozen) as never, { before: null, after: null, readFrozen: async () => frozen, readPicture });
const cls = (n: N, c: string): boolean => n.className.split(/\s+/).includes(c);

function excelV1(before: Pixels, after: Pixels, changes: unknown[]): unknown {
  return {
    spec: "cocheck.changes/1", level: 3, caveats: [],
    pictures: [
      { id: "before:g1:0", side: "before", type: "image", group: "g1", order: 0, label: "Before - Data!A14:E23", src: pic(before), width: before.width, height: before.height },
      { id: "after:g1:0", side: "after", type: "image", group: "g1", order: 0, label: "After - Data!A14:E23", src: pic(after), width: after.width, height: after.height },
    ],
    changes,
  };
}
const boxes = (y: number) => [{ picture: "before:g1:0", rect: { x: 0, y, w: 60, h: 10 } }, { picture: "after:g1:0", rect: { x: 0, y, w: 60, h: 10 } }];

async function viewTable(): Promise<Record<string, (...a: unknown[]) => unknown>> {
  const g: Record<string, unknown> = {}; g.window = g; g.globalThis = g;
  vm.runInContext(await readFile(new URL("../src/timeline/rail/assets/view-table.js", import.meta.url), "utf8"), vm.createContext(g));
  return g.CoCheckViewTable as Record<string, (...a: unknown[]) => unknown>;
}

/** The same boxes, with the connector saying they look the same on both sides: the change opens as its own chip. */
const saysSame = (y: number) => boxes(y).map((b) => ({ ...b, looksSame: true }));

describe("the review page draws chips", () => {
  it("a whitespace-only change through the v1 adapter draws its trailing space as a visible mark in an open chip", async () => {
    const served = await serve(excelV1(table([5, 15]), table([5, 15]), [{ id: "c1", label: "Data!B18", mark: "changed", aspect: "content", before: "Alpha", after: "Alpha ", text: "The displayed value did not change", boxes: saysSame(10) }]));
    const p = await drawn(served);
    const chips = p.byId("chiprow");
    assert.equal(chips.hidden, false);
    const text = chips.textContent;
    assert.match(text, /Alpha␣/, "the trailing space is drawn as ␣");
    assert.match(text, /Data!B18/);
    assert.ok(!text.includes("The displayed value did not change"), "no sentence on the page");
  });

  it("an open chip reads kind, label, values and count, with no sentence", async () => {
    const served = { spec: "cocheck.changes/2", source: { name: "toy" }, changes: [{ label: "Workbook", name: "Calculation", kind: "setting", before: "Automatic", after: "Manual", count: 3 }], split: { open: [{ change: 0, why: "unboxed" }], onBox: [], consequences: [], folded: { count: 0, kinds: [], more: 2, notCompared: ["Macros"] } } };
    const p = await drawn(served);
    const t = p.byId("chiprow").textContent;
    for (const want of ["setting", "Calculation", "Workbook", "Automatic", "→", "Manual", "×3", "+2 not listed", "Macros"]) assert.ok(t.includes(want), `chip row shows ${want}: ${t}`);
  });

  it("refs outline their boxes while the change's box is hovered", async () => {
    const v2 = {
      spec: "cocheck.changes/2",
      views: [{ id: "sum", label: "Summary", before: pic(table([5, 15, 25])), after: pic(table([5, 40, 25])) }],
      changes: [{ label: "Summary!B2", name: "Total sales", before: "1", after: "2", boxes: [{ view: "sum", before: { x: 0, y: 10, w: 60, h: 10 }, after: { x: 0, y: 10, w: 60, h: 10 } }], refs: [{ view: "sum", after: { x: 0, y: 20, w: 60, h: 10 } }] }],
    };
    const p = await drawn(await serve(v2));
    const box = p.all.find((n) => cls(n, "cf") && cls(n, "bx") && n.getAttribute("data-change") === "0" && n.getAttribute("data-side") === "after");
    assert.ok(box, "the change's box is drawn");
    const refs = () => p.all.filter((n) => cls(n, "bxref"));
    assert.equal(refs().length, 1, "the ref outline is drawn");
    assert.ok(refs().every((n) => !cls(n, "on")), "and hidden until hover");
    for (const f of box!.listeners.mouseenter ?? []) f({});
    assert.ok(refs().every((n) => cls(n, "on")), "hovering the box shows its refs");
  });

  it("the words a connector highlighted inside a box are marked on the picture, and are not boxes of their own", async () => {
    const hl = { x: 10, y: 11, w: 20, h: 8 };
    const p = await drawn(await serve(excelV1(table([5, 15]), table([5, 40]), [{ id: "c1", label: "paragraph 4", mark: "changed", before: "butter, 225 g", after: "oil, 225 g",
      boxes: [{ picture: "before:g1:0", rect: { x: 0, y: 10, w: 60, h: 10 } }, { picture: "after:g1:0", rect: { x: 0, y: 10, w: 60, h: 10 }, highlights: [hl] }] }])));
    assert.equal(p.all.filter((n) => cls(n, "bx") && cls(n, "cf")).length, 2, "one box per side");
    const marks = p.all.filter((n) => cls(n, "cf-hl"));
    assert.equal(marks.length, 1, "the highlighted words are marked");
    const st = marks[0]!.style as unknown as Record<string, string>;
    assert.deepEqual([st.left, st.width].map((v) => Math.round(parseFloat(v!))), [17, 33]);
  });

  it("an added row with no rect on its empty side draws nothing there: the same place on the other picture is not hatched", async () => {
    const VT = await viewTable();
    const doc = { spec: "cocheck.changes/2", views: [{ id: "v1", label: "Data", before: "b.png", after: "a.png" }],
      changes: [{ label: "Data!6:6", mark: "added", after: "Echo Point", boxes: [{ view: "v1", after: { x: 0, y: 50, w: 60, h: 10 } }] }],
      split: { drawable: [{ change: 0, box: 0, side: "after", at: [0] }] } };
    const scene = VT.sceneOfV2!(doc) as { marks: Array<{ side: string; hatch?: boolean }> };
    assert.deepEqual(JSON.parse(JSON.stringify(scene.marks.map((m) => [m.side, m.hatch === true]))), [["after", false]]);
    // a rect the document gives for the empty side is still the place, hatched
    const given = { ...doc, changes: [{ ...doc.changes[0], boxes: [{ view: "v1", before: { x: 0, y: 48, w: 60, h: 4 }, after: { x: 0, y: 50, w: 60, h: 10 } }] }],
      split: { drawable: [{ change: 0, box: 0, side: "before", at: [0] }, { change: 0, box: 0, side: "after", at: [0] }] } };
    assert.deepEqual(JSON.parse(JSON.stringify((VT.sceneOfV2!(given) as { marks: Array<{ side: string; hatch?: boolean }> }).marks.map((m) => [m.side, m.hatch === true]))), [["before", true], ["after", false]]);
  });

  it("whitespace and invisible characters are made visible in any value", async () => {
    const VT = await viewTable();
    const vis = (s: string): string => (VT.visibleValue!(s) as Array<{ t: string }>).map((x) => x.t).join("");
    assert.equal(vis("Alpha "), "Alpha␣");
    assert.equal(vis(" a  b c"), "␣a␣␣b c");
    assert.equal(vis("a\nb"), "a⏎b");
    assert.equal(vis("a b"), "a⍽b");
    assert.equal(vis("a​b"), "a⟨200B⟩b");
  });
});

const SECRET = ["ghp_aB3d", "E5gH7jK9mN1pQ3rS5tU7vW9xY1zA3bC5"].join("");
const serveWith = async (frozen: unknown, io: { before?: Buffer | null; after?: Buffer | null; unreadable?: true } = {}): Promise<Record<string, unknown>> =>
  connectorRowDoc({ ...rowOf(frozen), served: { kind: "frozen" as const, ref: createHash("sha256").update(JSON.stringify(frozen) + String(Math.random())).digest("hex") } } as never,
    { before: io.before ?? null, after: io.after ?? null, readFrozen: async () => { if (io.unreadable) throw new Error("gone"); return frozen; }, readPicture }) as never;
const textOfAll = (p: { all: N[] }): string => p.all.filter((n) => n.parentNode || n.attrs.id).map((n) => n.textContent).join("\n");
const r10 = (y: number) => ({ x: 0, y, w: 60, h: 10 });
/** Every node under a node (the page's list of nodes is taken when it is drawn, so a tag drawn on hover is found by walking the tree). */
const under = (n: N): N[] => n.children.flatMap((c) => [c, ...under(c)]);

describe("the review page never says more than it knows", () => {
  for (const [what, frozen, unreadable] of [
    ["a stored list with a view that has no picture on either side", { spec: "cocheck.changes/2", views: [{ id: "v", label: "X", before: null, after: null }], changes: [{ label: "L", after: "z" }] }, false],
    ["a stored list whose change names itself as its cause", { spec: "cocheck.changes/2", changes: [{ id: "a", label: "A", causedBy: "a", after: "1" }] }, false],
    ["a stored list that cannot be read", { spec: "cocheck.changes/2", changes: [] }, true],
  ] as const) it(`${what} draws as a failure, never as nothing changed`, async () => {
    const served = await serveWith(frozen, unreadable ? { unreadable: true } : {});
    const p = await drawn(served, { quietTimers: true });
    assert.ok(!textOfAll(p).includes("Nothing changed"), "no nothing-changed line");
    assert.equal(p.byId("finding").hidden, false, "the failure band is up");
    assert.equal(p.byId("finding").textContent, "Failed", "the band says one word");
    assert.ok(!p.byId("bodyview").textContent.includes("No change list"), "no sentence");
  });

  it("a line box on a text view shows the change's chip as its tag when the line is hovered", async () => {
    const doc = { spec: "cocheck.changes/2", views: [{ id: "t", label: "Code", before: "b.txt", after: "a.txt" }], changes: [{ label: "line 2", before: "b", after: "c", boxes: [{ view: "t", before: [2, 2], after: [2, 2] }] }] };
    const p = await drawn(await serveWith(doc, { before: Buffer.from("a\nb\n"), after: Buffer.from("a\nc\n") }), { quietTimers: true });
    const line = p.all.find((n) => n.tag === "td" && cls(n, "hit") && n.getAttribute("data-change") === "0" && n.getAttribute("data-side") === "after");
    assert.ok(line, "the marked line is the change's box");
    for (const f of line!.listeners.mouseenter ?? []) f({});
    const tags = under(p.byId("va")).filter((n) => cls(n, "cf-chip"));
    assert.equal(tags.length, 1, "hovering the line draws the chip tag");
    assert.match(tags[0]!.textContent, /line 2/);
  });

  it("a change with no drawable box on the page opens as a chip and draws no box: a rect wholly off its picture", async () => {
    const doc = { spec: "cocheck.changes/2", views: [{ id: "v", label: "D", before: pic(table([5, 15])), after: pic(table([5, 41])) }], changes: [{ label: "D!Z99", before: "1", after: "2", boxes: [{ view: "v", before: { x: 500, y: 500, w: 10, h: 10 }, after: { x: 500, y: 500, w: 10, h: 10 } }] }] };
    const p = await drawn(await serveWith(doc), { quietTimers: true });
    assert.ok(p.all.filter((n) => cls(n, "chip2") && n.parentNode?.attrs.id === "chiprow").some((n) => n.textContent.includes("D!Z99")), "the change opens");
    assert.deepEqual(p.all.filter((n) => cls(n, "bx") && cls(n, "cf") && n.parentNode && n.getAttribute("data-change") === "0").length, 0, "no box is drawn for it");
  });

  it("a cause's tag and its box's label carry the count of the changes that follow from it", async () => {
    const s = await serveWith({ spec: "cocheck.changes/2", views: [{ id: "v", label: "D", before: pic(table([5, 15, 25])), after: pic(table([5, 40, 25])) }], changes: [{ id: "c", label: "D!A2", before: "3", after: "4", boxes: [{ view: "v", before: r10(10), after: r10(10) }] }, { id: "k", label: "Summary!Z9", before: "100", after: "#N/A", causedBy: "c" }] });
    const p = await drawn(s, { quietTimers: true });
    const box = p.all.find((n) => cls(n, "bx") && cls(n, "cf") && n.getAttribute("data-change") === "0");
    assert.ok(box);
    assert.match(box!.getAttribute("aria-label") ?? "", /\+1/);
    for (const f of box!.listeners.mouseenter ?? []) f({});
    const tag = under(p.byId("va")).concat(under(p.byId("vb"))).find((n) => cls(n, "cf-chip"));
    assert.ok(tag, "the tag is drawn");
    assert.match(tag!.textContent, /\+1/);
  });

  it("no secret reaches the served list or the page: view labels, not-compared nouns, drawn-by, x- keys, caveats", async () => {
    const bp = pic(table([5, 15])), ap = pic(table([5, 40]));
    const v1 = { spec: "cocheck.changes/1", level: 3, caveats: [`token ${SECRET}`], pictures: [{ id: "before:g1:0", side: "before", type: "image", group: "g1", order: 0, label: `Before - ${SECRET}`, src: bp, width: 60, height: 20 }, { id: "after:g1:0", side: "after", type: "image", group: "g1", order: 0, label: `After - ${SECRET}`, src: ap, width: 60, height: 20 }],
      changes: [{ id: "c", label: `K ${SECRET}`, mark: "changed", before: "old", after: `key=${SECRET}`, text: `set to ${SECRET}`, boxes: [{ picture: "before:g1:0", rect: r10(10) }, { picture: "after:g1:0", rect: r10(10) }], issues: [{ text: `leaks ${SECRET}`, side: "after" }], private: { note: SECRET } }] };
    const v2 = { spec: "cocheck.changes/2", views: [{ id: "v", label: `Tab ${SECRET}`, before: bp, after: ap, "x-note": SECRET }], notCompared: [`Secret ${SECRET}`], drawnBy: `by ${SECRET}`, "x-run": { id: SECRET }, changes: [{ label: "X", name: `n ${SECRET}`, kind: "setting", before: "a", after: "b", "x-raw": [SECRET] }] };
    const frag = SECRET.slice(4, 16);
    for (const doc of [v1, v2]) {
      const s = await serveWith(doc);
      assert.ok(!JSON.stringify(s).includes(frag), `served JSON is masked: ${JSON.stringify(s).match(new RegExp(`.{40}${frag}`, "g"))}`);
      const p = await drawn(s, { quietTimers: true });
      const leaks = p.all.filter((n) => n.textContent.includes(frag) || Object.values(n.attrs).some((v) => v.includes(frag)));
      assert.deepEqual(leaks.map((n) => n.tag), [], "no node or attribute on the page holds it");
      assert.ok(!p.details().includes(frag), "nor any note in the Details panel");
    }
  });

  it("a view drawn on one side only hatches the missing side, with no words", async () => {
    const p = await drawn(await serveWith({ spec: "cocheck.changes/2", views: [{ id: "v", label: "New", after: pic(table([5, 15])) }], changes: [{ label: "New!A1", mark: "added", after: "x", boxes: [{ view: "v", after: r10(0) }] }] }), { quietTimers: true });
    assert.equal(p.byId("vb").textContent, "", "no words in the missing side");
    assert.ok(p.all.some((n) => n.parentNode && cls(n, "hatch") && cls(n, "empty")), "the missing side is hatched");
  });

  it("a v2 step leaves no loading words behind, and its loading widget has none", async () => {
    const p = await drawn(await serveWith({ spec: "cocheck.changes/2", changes: [] }), { quietTimers: true });
    assert.equal(p.byId("vb").textContent + p.byId("va").textContent, "", "no loading words once the step is drawn");
    const VT = await viewTable();
    const made: Array<{ tag: string; attrs: Record<string, string>; kids: unknown[] }> = [];
    const mk = (tag: string, attrs: Record<string, string>, ...kids: unknown[]) => { const n = { tag, attrs, kids }; made.push(n); return n; };
    VT.loader!(mk, "");
    assert.ok(made.every((n) => n.kids.every((k) => typeof k !== "string") && !n.attrs.title), "a wordless loader draws no words");
  });

  it("an empty value, ideographic and other space separators, and invisible characters in the grey label are all drawn as marks", async () => {
    const VT = await viewTable();
    const segs = (v: unknown): string => (v as Array<{ t: string; ws?: boolean }>).map((x) => (x.ws ? `[${x.t}]` : x.t)).join("");
    const c = VT.chipOf!({ label: "Lab​el", name: "N", before: "", after: "a　b c d" }, "0") as Record<string, unknown>;
    assert.equal(segs(c.before), '[""]', "an empty value is a visible mark");
    assert.equal(segs(c.after), "a[⟨3000⟩]b[⟨1680⟩]c[⟨205F⟩]d");
    assert.equal(segs(c.label), "Lab[⟨200B⟩]el", "the grey label gets the same marks");
  });
});

describe("the review page draws no sentence for a caveat", () => {
  const RECALC = "The after file asks Excel to recalculate everything when it opens; the values shown are Excel's recalculation, which may differ from the values saved in the file.";
  const chipRow = (p: { byId: (id: string) => N }): N[] => under(p.byId("chiprow")).filter((n) => cls(n, "chipfold"));

  it("a v1 document with a caveat sentence draws a grey noun chip and no sentence", async () => {
    const doc = { ...(excelV1(table([5, 15]), table([5, 15]), [{ id: "c1", label: "Data!B18", mark: "changed", aspect: "content", before: "Alpha", after: "Beta", boxes: saysSame(10) }]) as object), caveats: [RECALC] };
    const p = await drawn(await serve(doc), { quietTimers: true });
    const chips = chipRow(p);
    assert.deepEqual(chips.map((n) => n.textContent), ["Not compared"], "one grey chip with a noun");
    assert.equal(chips[0]!.getAttribute("title"), RECALC, "the sentence is on hover");
    assert.ok(!textOfAll(p).includes("recalculat"), "no sentence on the page");
    assert.ok(!p.byId("chiprow").textContent.includes("Not compared:"), "not the old sentence line");
  });

  it("a noun entry draws its noun, an object entry its name with the detail on hover, and equal names collapse into one chip listing each detail", async () => {
    const p = await drawn(await serveWith({ spec: "cocheck.changes/2", changes: [{ label: "X", name: "n", kind: "setting", before: "a", after: "b" }], notCompared: ["Macros", { name: "Recalculation", detail: "first" }, { name: "Recalculation", detail: "second" }, { name: "Picture marks" }] }), { quietTimers: true });
    const chips = chipRow(p);
    assert.deepEqual(chips.map((n) => n.textContent), ["Macros", "Recalculation", "Picture marks"]);
    assert.equal(chips[0]!.getAttribute("title"), null, "a bare noun has no hover");
    assert.match(chips[1]!.getAttribute("title")!, /first[\s\S]*second/, "the collapsed chip lists each detail");
    assert.ok(!textOfAll(p).includes("first"), "the detail is on hover only");
  });

  it("a step whose only content is a notCompared entry shows the chip and never nothing changed", async () => {
    for (const entry of ["Macros", { name: "Recalculation", detail: RECALC }, RECALC]) {
      const p = await drawn(await serveWith({ spec: "cocheck.changes/2", changes: [], notCompared: [entry] }), { quietTimers: true });
      assert.equal(p.byId("chiprow").hidden, false, "the grey line is up");
      assert.equal(chipRow(p).length, 1, JSON.stringify(entry));
      assert.ok(!/nothing changed/i.test(textOfAll(p) + p.details()), "never read as nothing changed");
    }
  });

  it("a chip-only step's Details panel has no Nothing logged line", async () => {
    const p = await drawn(await serveWith({ spec: "cocheck.changes/2", changes: [{ label: "X", name: "n", kind: "setting", before: "a", after: "b" }] }), { quietTimers: true });
    assert.ok(!textOfAll(p).includes("Nothing logged"));
  });

  it("a failed change list draws a grey No change list chip with the why on hover, and no sentence", async () => {
    const row = { connector: "toy", subject: "x.txt", unavailable: "the connector could not read the change", failed: true, caveats: ["it hung"], changes: [] };
    const served = await connectorRowDoc(row as never, { before: null, after: null, readFrozen: async () => ({}), readPicture });
    const p = await drawn(served, { quietTimers: true });
    const chips = under(p.byId("bodyview")).filter((n) => cls(n, "chipfold"));
    assert.deepEqual(chips.map((n) => n.textContent), ["No change list"]);
    assert.match(chips[0]!.getAttribute("title")!, /could not read the change[\s\S]*it hung/);
    assert.ok(!p.byId("bodyview").textContent.includes("could not read"), "the why is not drawn");
    assert.ok(!/nothing changed/i.test(p.byId("bodyview").textContent), "never read as nothing changed");
  });
});

