// The page's open rule, computed by the core from a served change document: which changes open as their own chip, which
// sit on their box, and what folds into the grey line. The core compares no pictures.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import type { Pixels } from "../src/connector/png-pixels.ts";
import { connectorRowDoc } from "../src/connector/row-doc.ts";
import { checkChangesV2 } from "../src/connector/changes-v2.ts";
import { png } from "./helpers/png-writer.ts";

const encode = (p: Pixels): Buffer => png(p.width, p.height, (x, y) => { const o = (y * p.width + x) * 4; return [p.rgba[o]!, p.rgba[o + 1]!, p.rgba[o + 2]!]; });
/** A picture of ten-pixel table rows, each with a dark mark at its x (an inserted mark is an edited cell). */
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
type Served = { spec?: string; changes?: Array<Record<string, unknown>>; split?: Record<string, unknown> & { open: Array<{ change: number; why: string }>; onBox: number[]; consequences: Array<{ change: number; changes: number[] }>; folded: { count: number; kinds: Array<{ kind: string; count: number }>; more: number; notCompared: string[] } } };
const serve = async (frozen: unknown): Promise<Served> => (await connectorRowDoc(rowOf(frozen) as never, { before: null, after: null, readFrozen: async () => frozen, readPicture })) as unknown as Served;

/** A v1 Excel answer in the shape the spreadsheet connector freezes: one grouped picture per side, boxes by picture id. */
function excelV1(before: Pixels, after: Pixels, changes: unknown[], extra: Record<string, unknown> = {}): unknown {
  return {
    spec: "cocheck.changes/1", level: 3, caveats: [],
    pictures: [
      { id: "before:g1:0", side: "before", type: "image", group: "g1", order: 0, label: "Before - Data!A14:E23", src: pic(before), width: before.width, height: before.height },
      { id: "after:g1:0", side: "after", type: "image", group: "g1", order: 0, label: "After - Data!A14:E23", src: pic(after), width: after.width, height: after.height },
    ],
    changes, ...extra,
  };
}
const cellBoxes = (y: number) => [{ picture: "before:g1:0", rect: { x: 0, y, w: 60, h: 10 } }, { picture: "after:g1:0", rect: { x: 0, y, w: 60, h: 10 } }];

describe("the open rule, served with a connector row's change list", () => {
  const saysSame = (y: number) => cellBoxes(y).map((b) => ({ ...b, looksSame: true }));
  it("a box the connector says looks the same opens its chip, whatever the pixels are: CoCheck does not check the claim", async () => {
    for (const after of [[5, 15, 25], [5, 40, 25]]) {
      const s = await serve(excelV1(table([5, 15, 25]), table(after), [{ id: "c1", label: "Data!B18", mark: "changed", aspect: "content", before: "Echo Point", after: "Echo Point ", boxes: saysSame(10) }]));
      assert.equal(s.spec, "cocheck.changes/2", "the page reads the converted document");
      assert.deepEqual([s.split?.open, s.split?.onBox], [[{ change: 0, why: "same" }], []]);
    }
  });

  it("a box over identical pixels that the connector does not say looks the same stays on its box", async () => {
    const s = await serve(excelV1(table([5, 15, 25]), table([5, 15, 25]), [{ id: "c1", label: "Data!B18", mark: "changed", before: "a", after: "b", boxes: cellBoxes(10) }]));
    assert.deepEqual([s.split?.open, s.split?.onBox], [[], [0]]);
    assert.equal("pixelCheck" in s, false, "no comparison is served");
  });

  it("a change said to look the same on one side only, or in one of its places only, stays on its box", async () => {
    const one = await serve(excelV1(table([5, 15, 25]), table([5, 15, 25]), [{ id: "c1", label: "B1", mark: "changed", before: "a", after: "b", boxes: [saysSame(10)[0], cellBoxes(10)[1]] }]));
    const two = await serve(excelV1(table([5, 15, 25]), table([5, 15, 40]), [{ id: "c1", label: "B1", mark: "changed", before: "a", after: "b", boxes: [...saysSame(0), ...cellBoxes(20)] }]));
    for (const s of [one, two]) assert.deepEqual([s.split?.open, s.split?.onBox], [[], [0]]);
  });

  it("what looks the same is kept for the change and the box that said it, wherever they are in the list", async () => {
    const p = table([5, 15, 25]), doc = excelV1(p, p, []) as { pictures: Array<Record<string, unknown>>; changes: unknown[] };
    doc.pictures.push(...doc.pictures.map((x) => ({ ...x, id: String(x.id).replace("g1", "g2"), group: "g2" })));
    const on2 = (boxes: Array<{ picture: string }>) => boxes.map((b) => ({ ...b, picture: b.picture.replace("g1", "g2") }));
    const change = (id: string, boxes: unknown[]) => ({ id, label: id, mark: "changed", before: "a", after: "b", boxes });
    doc.changes = [change("plain", cellBoxes(0)), change("same in both places", [...saysSame(10), ...on2(saysSame(10))]), change("same in the second place", [...cellBoxes(20), ...on2(saysSame(20))])];
    const s = await serve(doc);
    assert.deepEqual([s.split?.open, s.split?.onBox], [[{ change: 1, why: "same" }], [0, 2]]);
  });

  it("a box over differing pixels sits on its box and folds into the counted line", async () => {
    const s = await serve(excelV1(table([5, 15, 25]), table([5, 40, 25]), [{ id: "c1", label: "Data!B11", mark: "changed", aspect: "look", before: "1", after: "2", boxes: cellBoxes(10) }]));
    assert.deepEqual(s.split?.open, []);
    assert.deepEqual(s.split?.onBox, [0]);
    assert.deepEqual(s.split?.folded, { count: 1, kinds: [{ kind: "look", count: 1 }], more: 0, notCompared: [] });
  });

  it("a difference no listed change claims adds nothing: the page shows what the connector listed", async () => {
    const s = await serve(excelV1(table([5, 15, 25]), table([5, 15, 40]), []));
    assert.deepEqual([s.split?.open, s.split?.onBox, s.split?.consequences, s.split?.folded.count], [[], [], [], 0]);
  });

  it("a causedBy child folds under its parent and never opens on its own", async () => {
    const s = await serve(excelV1(table([5, 15, 25]), table([5, 40, 25]), [
      { id: "c1", label: "Data!C7", mark: "changed", aspect: "content", before: "1,200", after: "1,350", boxes: cellBoxes(10) },
      { id: "c2", label: "Summary!B2", mark: "changed", aspect: "content", before: "48,210", after: "48,360", causedBy: "c1" },
    ]));
    assert.deepEqual(s.split?.open, [], "the child has no box but does not open");
    assert.deepEqual(s.split?.consequences, [{ change: 0, changes: [1] }]);
    assert.equal(s.split?.folded.count, 2);
  });

  it("an unboxed parent opens and its unboxed child folds under it", async () => {
    const s = await serve(excelV1(table([5]), table([5]), [
      { id: "p", label: "Workbook", mark: "changed", aspect: "setting", before: "Automatic", after: "Manual" },
      { id: "k", label: "Summary!B2", mark: "changed", before: "1", after: "2", causedBy: "p" },
    ]));
    assert.deepEqual(s.split?.open, [{ change: 0, why: "unboxed" }]);
    assert.deepEqual(s.split?.consequences, [{ change: 0, changes: [1] }]);
  });

  it("an outward change opens even when its box differs", async () => {
    const v2 = { spec: "cocheck.changes/2", views: [{ id: "out", label: "Outbox", before: pic(table([5, 15])), after: pic(table([5, 40])) }], changes: [{ label: "Outbox", name: "To", kind: "outward", mark: "added", after: "team@example.com", boxes: [{ view: "out", after: { x: 0, y: 10, w: 60, h: 10 } }] }] };
    assert.deepEqual(checkChangesV2(v2), []);
    const s = await serve(v2);
    assert.deepEqual(s.split?.open, [{ change: 0, why: "outward" }]);
  });

  it("a secret in a chip value is masked before the page gets it", async () => {
    const token = "ghp_" + "R7xK2mQ9vL4pW8nT3zY6bH1cJ5dF0gS2aE7u";
    const s = await serve(excelV1(table([5]), table([5]), [{ id: "c1", label: "Config!B2", mark: "changed", before: "none", after: token, text: `now ${token}` }]));
    const ch = s.changes?.[0] ?? {};
    assert.ok(!JSON.stringify(s).includes(token), "the token is nowhere in the served document");
    assert.equal(ch.after, "[secret withheld]");
  });

  it("the pre-check calls a step silent when the file changed and nothing is drawn", async () => {
    const { openRule, precheckStep } = await import("../src/connector/open-rule.ts");
    const empty = openRule({ spec: "cocheck.changes/2", changes: [] });
    assert.deepEqual(precheckStep(empty, true), { openChips: 0, breakingChips: 0, silent: true });
    assert.deepEqual(precheckStep(empty, false), { openChips: 0, breakingChips: 0, silent: false });
    const listed = openRule({ spec: "cocheck.changes/2", changes: [], more: 3, views: [{ id: "v", after: "a.png" }] });
    assert.equal(precheckStep(listed, true).silent, false, "a +N not listed line is something drawn");
  });

  it("the check accepts a kind it does not know (the page draws it as other)", () => {
    assert.deepEqual(checkChangesV2({ spec: "cocheck.changes/2", changes: [{ label: "x", kind: "sound" }] }), []);
  });
});

describe("a box counts as on the page only where the page can draw it", () => {
  const serveIo = async (frozen: unknown, io: { before?: Buffer | null; after?: Buffer | null } = {}): Promise<Served & Record<string, unknown>> =>
    (await connectorRowDoc({ ...rowOf(frozen), served: { kind: "frozen" as const, ref: createHash("sha256").update(JSON.stringify(frozen) + String(Math.random())).digest("hex") } } as never,
      { before: io.before ?? null, after: io.after ?? null, readFrozen: async () => frozen, readPicture })) as never;
  const textDoc = (lines: [number, number]) => ({ spec: "cocheck.changes/2", views: [{ id: "t", label: "Code", before: "b.txt", after: "a.txt" }], changes: [{ label: "line", before: "x", after: "y", boxes: [{ view: "t", before: lines, after: lines }] }] });
  const r = (y: number) => ({ x: 0, y, w: 60, h: 10 });

  it("a line box on a text view with no stored state opens", async () => {
    assert.deepEqual((await serveIo(textDoc([2, 2]))).split?.open, [{ change: 0, why: "unboxed" }]);
  });
  it("a line box past the end of the stored text opens", async () => {
    assert.deepEqual((await serveIo(textDoc([3, 3]), { before: Buffer.from("a\nb\n"), after: Buffer.from("a\nc\n") })).split?.open, [{ change: 0, why: "unboxed" }]);
  });
  it("a line box inside the stored text stays on its box", async () => {
    const s = await serveIo(textDoc([2, 2]), { before: Buffer.from("a\nb\n"), after: Buffer.from("a\nc\n") });
    assert.deepEqual([s.split?.open, s.split?.onBox], [[], [0]]);
  });
  it("a rect on a picture CoCheck cannot read opens", async () => {
    const doc = { spec: "cocheck.changes/2", views: [{ id: "v", label: "Data", before: "cpic/" + "a".repeat(64), after: "cpic/" + "b".repeat(64) }], changes: [{ label: "Data!B2", before: "1", after: "2", boxes: [{ view: "v", before: r(10), after: r(10) }] }] };
    assert.deepEqual((await serveIo(doc)).split?.open, [{ change: 0, why: "unboxed" }]);
  });
  it("a rect on a data: URL picture (the page draws none) opens", async () => {
    const b = encode(table([5, 15])).toString("base64"), a = encode(table([5, 40])).toString("base64");
    const doc = { spec: "cocheck.changes/2", views: [{ id: "v", label: "Data", before: `data:image/png;base64,${b}`, after: `data:image/png;base64,${a}` }], changes: [{ label: "Data!B2", before: "1", after: "2", boxes: [{ view: "v", before: r(10), after: r(10) }] }] };
    assert.deepEqual((await serveIo(doc)).split?.open, [{ change: 0, why: "unboxed" }]);
  });
  it("a zero-size rect in a stored list is no box: its change opens and the rest of the list is drawn", async () => {
    const doc = { spec: "cocheck.changes/2", views: [{ id: "v", label: "D", before: pic(table([5, 15])), after: pic(table([5, 40])) }], changes: [
      { label: "D!A1", before: "1", after: "2", boxes: [{ view: "v", before: { x: 0, y: 0, w: 0, h: 0 }, after: { x: 0, y: 0, w: 0, h: 0 } }] },
      { label: "D!A2", before: "3", after: "4", boxes: [{ view: "v", before: r(10), after: r(10) }] }] };
    const s = await serveIo(doc);
    assert.equal(s.spec, "cocheck.changes/2");
    assert.equal(s.status, undefined, "the list is not a failure");
    assert.deepEqual([s.split?.open, s.split?.onBox], [[{ change: 0, why: "unboxed" }], [1]]);
    assert.notDeepEqual(checkChangesV2(doc), [], "a connector's answer with a zero-size rect is still refused");
  });
  it("an invalid stored list is served as a failure with no nothing-changed licence", async () => {
    const s = await serveIo({ spec: "cocheck.changes/2", source: { name: "excel", nothingChanged: true }, changes: [{ id: "a", label: "A", causedBy: "a", after: "1" }] });
    assert.deepEqual(s.status, { kind: "failed" });
    assert.equal((s.source as Record<string, unknown>).nothingChanged, undefined);
    assert.deepEqual(s.changes, []);
  });

  it("a change whose drawable boxes are all on the before opens as beforeOnly (the page opens on the after, which shows nothing for it)", async () => {
    const doc = { spec: "cocheck.changes/2", views: [{ id: "v", label: "D", before: pic(table([5, 15, 25])), after: pic(table([40, 15, 25])) }], changes: [
      { label: "Chart1", name: "Sales trend", mark: "removed", before: "chart", boxes: [{ view: "v", before: r(0) }] }] };
    const s = await serveIo(doc);
    assert.deepEqual([s.split?.open, s.split?.onBox], [[{ change: 0, why: "beforeOnly" }], []]);
    assert.deepEqual((s.split as unknown as { drawable: Array<{ side: string }> }).drawable.map((d) => d.side), ["before"]);
  });
  it("a before-only line box on a text view stays on its box (the page does not open text views on the after alone)", async () => {
    const doc = { spec: "cocheck.changes/2", views: [{ id: "t", label: "Code", before: "b.txt", after: "a.txt" }], changes: [{ label: "line", mark: "removed", before: "x", boxes: [{ view: "t", before: [2, 2] }] }] };
    const s = await serveIo(doc, { before: Buffer.from("a\nb\n"), after: Buffer.from("a\nc\n") });
    assert.deepEqual([s.split?.open, s.split?.onBox], [[], [0]]);
  });
  it("a before-only box on a deleted subject or a picture on one side only stays on its box", async () => {
    const doc = { spec: "cocheck.changes/2", views: [{ id: "v", label: "D", before: pic(table([5, 15, 25])) }], changes: [
      { label: "Chart1", mark: "removed", before: "chart", boxes: [{ view: "v", before: r(0) }] }] };
    const s = await serveIo(doc);
    assert.deepEqual([s.split?.open, s.split?.onBox], [[], [0]]);
  });
  it("a change boxed on the after, or on both sides, does not open as beforeOnly", async () => {
    const doc = { spec: "cocheck.changes/2", views: [{ id: "v", label: "D", before: pic(table([5, 15, 25])), after: pic(table([5, 40, 25])) }], changes: [
      { label: "D!A1", before: "1", after: "2", boxes: [{ view: "v", before: r(10), after: r(10) }] },
      { label: "D!A2", mark: "added", after: "x", boxes: [{ view: "v", after: r(10) }] }] };
    const s = await serveIo(doc);
    assert.deepEqual([s.split?.open, s.split?.onBox], [[], [0, 1]]);
  });
  it("a before-only box beside an after box on another box of the same change does not open", async () => {
    const doc = { spec: "cocheck.changes/2", views: [{ id: "v", label: "D", before: pic(table([5, 15, 25])), after: pic(table([5, 40, 25])) }], changes: [
      { label: "D!A1", before: "1", after: "2", boxes: [{ view: "v", before: r(0) }, { view: "v", after: r(10) }] }] };
    assert.deepEqual((await serveIo(doc)).split?.open, []);
  });
  it("a before-only change that follows from a cause is counted under the cause, not drawn on a box", async () => {
    const doc = { spec: "cocheck.changes/2", views: [{ id: "v", label: "D", before: pic(table([5, 15, 25])), after: pic(table([5, 40, 25])) }], changes: [
      { id: "a", label: "D!A1", before: "1", after: "2", boxes: [{ view: "v", before: r(10), after: r(10) }] },
      { id: "b", label: "D!A2", causedBy: "a", mark: "removed", before: "x", boxes: [{ view: "v", before: r(0) }] }] };
    const s = await serveIo(doc);
    assert.deepEqual([s.split?.open, s.split?.onBox, s.split?.consequences], [[], [0], [{ change: 0, changes: [1] }]]);
  });
});
