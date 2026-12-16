// The optional `error` key of a v2 change (docs/change-format.md): which side of the change is in a state the item's own app or toolchain
// reports as an error. A change whose after side is an error and whose before side was not (`error: "after"`) opens as its own chip, before
// every other part of the page's rule, with or without a cause and with or without a box; "before" and "both" change nothing about opening.
// Every side named in `error` is marked wherever its value is drawn.
// Must not: a change that did not break anything opens (noise that blames the agent), or a breaking change is hidden (folded under its
// cause, counted in the grey line, or left behind `more`).
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import type { Pixels } from "../src/connector/png-pixels.ts";
import { connectorRowDoc } from "../src/connector/row-doc.ts";
import { checkChangesV2, checkListedBeforeMore } from "../src/connector/changes-v2.ts";
import { openRule, precheckStep } from "../src/connector/open-rule.ts";
import { v1ToV2 } from "../src/connector/v1-to-v2.ts";
import { png } from "./helpers/png-writer.ts";
import { drawn, type N } from "./helpers/made-page.ts";

type Obj = Record<string, unknown>;
const R = { x: 0, y: 10, w: 60, h: 10 };
const R2 = { x: 0, y: 30, w: 60, h: 10 };
const VIEWS = [{ id: "v", label: "Data", before: "b.png", after: "a.png" }];
const SIZES = { v: { before: { width: 60, height: 60 }, after: { width: 60, height: 60 } } };
const box = (r = R) => [{ view: "v", before: r, after: r }];
/** A document with views, no box said to look the same (so a boxed change sits on its box by the rest of the rule). */
function split(changes: Obj[]) {
  const doc = { spec: "cocheck.changes/2", views: VIEWS, changes };
  return openRule(doc, new Set(), SIZES);
}
// boxed on both sides: a cause boxed only on the before opens as beforeOnly, which these cases are not about
const cause = { id: "c1", label: "Data!5:5", kind: "layout", mark: "removed", boxes: [{ view: "v", before: R, after: R }] };

describe("a change that breaks opens", () => {
  it("a consequence with a cause and a box whose error is after opens, and its box is still drawn", () => {
    const s = split([cause, { label: "Summary!B4", name: "Bonus", before: "240", after: "#REF!", causedBy: "c1", error: "after", boxes: box(R2) }]);
    assert.deepEqual(s.open, [{ change: 1, why: "breaks" }]);
    assert.ok(s.drawable.some((d) => d.change === 1), "its box is still drawn");
  });

  it("a direct edit with a box whose error is after opens", () => {
    const s = split([{ label: "Data!D2", kind: "logic", before: "=SUM(B2:C2)", after: "=SUMM(B2:C2)", error: "after", boxes: box() }]);
    assert.deepEqual(s.open, [{ change: 0, why: "breaks" }]);
    assert.ok(s.drawable.some((d) => d.change === 0), "its box is still drawn");
  });

  it("breaking is tested before outward and before an unboxed or same-looking change", () => {
    assert.deepEqual(split([{ label: "Outbox", kind: "outward", after: "x", error: "after" }]).open, [{ change: 0, why: "breaks" }]);
    assert.deepEqual(split([{ label: "Workbook", before: "a", after: "#N/A", error: "after" }]).open, [{ change: 0, why: "breaks" }]);
  });
});

describe("dangerous direction: a change that did not break anything does not open", () => {
  for (const error of ["before", "both", undefined] as const) {
    it(`a direct edit with a box and error ${String(error)} sits on its box`, () => {
      const s = split([{ label: "Data!D2", before: "#DIV/0!", after: "#DIV/0!", ...(error === undefined ? {} : { error }), boxes: box() }]);
      assert.deepEqual(s.open, []);
      assert.deepEqual(s.onBox, [0]);
    });
    it(`a consequence with a box and error ${String(error)} folds under its cause and is counted`, () => {
      const s = split([cause, { label: "Summary!B4", before: "#DIV/0!", after: "4", causedBy: "c1", ...(error === undefined ? {} : { error }), boxes: box(R2) }]);
      assert.deepEqual(s.open, []);
      assert.deepEqual(s.consequences, [{ change: 0, changes: [1] }]);
      assert.equal(s.folded.count, 2);
    });
  }
});

describe("dangerous direction: a breaking change is never hidden", () => {
  it("a breaking consequence is not counted under its cause nor in the grey line; its alike copies are drawn once, open", () => {
    const s = split([cause, { label: "Summary!B4:B40", before: "240", after: "#REF!", causedBy: "c1", error: "after", count: 37, boxes: box(R2) }]);
    assert.deepEqual(s.open, [{ change: 1, why: "breaks" }]);
    assert.deepEqual(s.consequences, [], "the cause counts no folded consequence");
    assert.equal(s.folded.count, 1, "only the cause folds");
    assert.deepEqual(s.folded.kinds, [{ kind: "layout", count: 1 }]);
  });

  it("a breaking change deep in a cause chain opens and the rest of the chain still folds under the top cause", () => {
    const s = split([cause, { id: "s4", label: "Summary!B4", before: "240", after: "#REF!", causedBy: "c1", error: "after", boxes: box(R2) }, { label: "Summary!B10", before: "48,360", after: "48,120", causedBy: "s4" }]);
    assert.deepEqual(s.open, [{ change: 1, why: "breaks" }]);
    assert.deepEqual(s.consequences, [{ change: 0, changes: [2] }]);
  });

  it("checkListedBeforeMore refuses a cut that leaves a boxed breaking change behind more", () => {
    const full = { spec: "cocheck.changes/2", views: VIEWS, changes: [{ label: "A", before: "1", after: "2", boxes: box() }, { label: "B", before: "1", after: "#REF!", error: "after", boxes: box(R2) }] };
    assert.deepEqual(checkListedBeforeMore(full, { ...full, more: 1, changes: [full.changes[0]] }).map((p) => p.field), ["changes[1]"]);
    assert.deepEqual(checkListedBeforeMore(full, { ...full, more: 1, changes: [full.changes[1]] }), [], "a plain boxed change may be cut");
    assert.deepEqual(checkListedBeforeMore(full, { ...full, more: 1, changes: [{ ...full.changes[1], error: "both" }] }).map((p) => p.field), ["changes[1]"], "a listed change answers for a breaking one only with the same error");
  });

  it("the precheck counts breaking chips apart from the open-chip ceiling", () => {
    const s = split([cause, { label: "Summary!B4", before: "1", after: "#REF!", causedBy: "c1", error: "after" }, { label: "Workbook", name: "Calculation", kind: "setting", before: "Automatic", after: "Manual" }]);
    assert.deepEqual(precheckStep(s, true), { openChips: 1, breakingChips: 1, silent: false });
  });
});

describe("the check", () => {
  const doc = (ch: Obj) => ({ spec: "cocheck.changes/2", changes: [ch] });
  it("accepts each of the three sides where the change has that side", () => {
    for (const error of ["after", "before", "both"]) assert.deepEqual(checkChangesV2(doc({ label: "A1", before: "#N/A", after: "#REF!", error })), [], error);
  });
  it("refuses an unknown value", () => {
    const p = checkChangesV2(doc({ label: "A1", before: "1", after: "#REF!", error: true }));
    assert.deepEqual(p.map((x) => [x.field, x.expected]), [["changes[0].error", 'one of "after", "before", "both"']]);
    assert.equal(checkChangesV2(doc({ label: "A1", after: "#REF!", error: "broken" })).length, 1);
  });
  it("refuses after or both on a removed change, written or derived", () => {
    for (const ch of [{ label: "A1", before: "1", error: "after" }, { label: "A1", mark: "removed", error: "both" }]) {
      const p = checkChangesV2(doc(ch));
      assert.deepEqual(p.map((x) => x.field), ["changes[0].error"], JSON.stringify(ch));
      assert.match(p[0]!.expected, /removed/);
    }
  });
  it("refuses before or both on an added change, written or derived", () => {
    for (const ch of [{ label: "A1", after: "#REF!", error: "before" }, { label: "A1", mark: "added", error: "both" }]) {
      const p = checkChangesV2(doc(ch));
      assert.deepEqual(p.map((x) => x.field), ["changes[0].error"], JSON.stringify(ch));
      assert.match(p[0]!.expected, /added/);
    }
  });
});

describe("reading v1 documents", () => {
  it("an issue joined to its change sets error to its side; issues on both sides set both", () => {
    const { doc } = v1ToV2({ spec: "cocheck.changes/1", changes: [
      { label: "A1", mark: "changed", before: "1", after: "#REF!", issues: [{ text: "x", side: "after" }] },
      { label: "A2", mark: "changed", before: "#N/A", after: "2", issues: [{ text: "x", side: "before" }] },
      { label: "A3", mark: "changed", before: "#N/A", after: "#REF!", issues: [{ text: "x", side: "before" }, { text: "y", side: "after" }] },
      { label: "A4", mark: "changed", before: "1", after: "2" },
      { label: "A5", mark: "removed", before: "1" },
    ], issues: [{ text: "z", side: "after", where: "A5" }, { text: "w", side: "after", where: "A1" }] });
    assert.deepEqual((doc.changes as Obj[]).map((c) => c.error), ["after", "before", "both", undefined, undefined], "no error on a side the change does not have");
    assert.deepEqual(checkChangesV2(doc, { stored: true }), []);
  });
});

// ---- the page ----
const encode = (p: Pixels): Buffer => png(p.width, p.height, (x, y) => { const o = (y * p.width + x) * 4; return [p.rgba[o]!, p.rgba[o + 1]!, p.rgba[o + 2]!]; });
function table(marks: number[], width = 60): Pixels {
  const height = marks.length * 10, rgba = Buffer.alloc(width * height * 4, 255);
  marks.forEach((m, i) => { for (let r = 1; r < 9; r++) for (let x = m; x < m + 6; x++) { const o = ((i * 10 + r) * width + x) * 4; rgba[o] = 0; rgba[o + 1] = 0; rgba[o + 2] = 0; } });
  return { width, height, rgba };
}
const store = new Map<string, Buffer>();
const pic = (p: Pixels): string => { const b = encode(p), sha = createHash("sha256").update(b).digest("hex"); store.set(sha, b); return `cpic/${sha}`; };
const serve = async (frozen: unknown): Promise<unknown> => connectorRowDoc({ connector: "toy", subject: "t.xlsx", served: { kind: "frozen" as const, ref: createHash("sha256").update(JSON.stringify(frozen)).digest("hex") }, changes: [], caveats: [] } as never,
  { before: null, after: null, readFrozen: async () => frozen, readPicture: async (src: string) => store.get(src.slice(5)) });
const cls = (n: N, c: string): boolean => n.className.split(/\s+/).includes(c);
const under = (n: N): N[] => n.children.flatMap((c) => [c, ...under(c)]);
const marked = (chip: N) => ({ chip: cls(chip, "err"), glyph: under(chip).some((n) => cls(n, "ck-err")), before: under(chip).some((n) => n.tag === "del" && cls(n, "err")), after: under(chip).some((n) => n.tag === "ins" && cls(n, "err")), cause: under(chip).some((n) => cls(n, "ck-c")) });

describe("the page marks every side named in error", () => {
  const views = () => [{ id: "v", label: "Data", before: pic(table([5, 15, 25, 35])), after: pic(table([5, 40, 25, 45])) }];

  it("a breaking consequence opens marked on its after side with the cause glyph, its box is drawn, and its tag is marked too; no word", async () => {
    const p = await drawn(await serve({ spec: "cocheck.changes/2", views: views(), changes: [
      { id: "c1", label: "Data!B2", name: "Sales", before: "1", after: "2", boxes: box() },
      { label: "Summary!B4", name: "Bonus", before: "240", after: "#REF!", causedBy: "c1", error: "after", boxes: box(R2) },
    ] }), { quietTimers: true });
    const open = under(p.byId("chiprow")).filter((n) => cls(n, "chip2"));
    assert.equal(open.length, 1, "the breaking change opens");
    assert.match(open[0]!.textContent, /Bonus/);
    assert.deepEqual(marked(open[0]!), { chip: true, glyph: true, before: false, after: true, cause: true });
    assert.ok(!/error|broke/i.test(p.byId("chiprow").textContent), "no word on the chip row");
    const bx = p.all.find((n) => cls(n, "bx") && cls(n, "cf") && n.getAttribute("data-change") === "1");
    assert.ok(bx, "its box is still drawn");
    for (const f of bx!.listeners.mouseenter ?? []) f({});
    const tag = under(p.byId("va")).concat(under(p.byId("vb"))).find((n) => cls(n, "cf-chip") && n.getAttribute("data-change") === "1");
    assert.ok(tag, "the tag is drawn");
    assert.deepEqual(marked(tag!.children[0]!), { chip: true, glyph: true, before: false, after: true, cause: true });
  });

  it("a change already in error that sits on its box is marked on its tag only on the sides named, and does not open", async () => {
    const p = await drawn(await serve({ spec: "cocheck.changes/2", views: views(), changes: [
      { label: "Data!B2", before: "#DIV/0!", after: "#DIV/0!", error: "both", boxes: box() },
      { label: "Data!B4", before: "#N/A", after: "4", error: "before", boxes: box(R2) },
    ] }), { quietTimers: true });
    assert.equal(under(p.byId("chiprow")).filter((n) => cls(n, "chip2")).length, 0, "neither opens");
    const tagOf = (id: string): N => {
      const bx = p.all.find((n) => cls(n, "bx") && cls(n, "cf") && n.getAttribute("data-change") === id)!;
      for (const f of bx.listeners.mouseenter ?? []) f({});
      return under(p.byId("va")).concat(under(p.byId("vb"))).filter((n) => cls(n, "cf-chip") && n.getAttribute("data-change") === id).pop()!.children[0]!;
    };
    assert.deepEqual(marked(tagOf("0")), { chip: true, glyph: true, before: true, after: true, cause: false });
    assert.deepEqual(marked(tagOf("1")), { chip: true, glyph: true, before: true, after: false, cause: false });
  });

  it("a chip with no error carries no mark", async () => {
    const p = await drawn(await serve({ spec: "cocheck.changes/2", changes: [{ label: "Workbook", name: "Calculation", kind: "setting", before: "Automatic", after: "Manual" }] }), { quietTimers: true });
    const open = under(p.byId("chiprow")).filter((n) => cls(n, "chip2"));
    assert.equal(open.length, 1);
    assert.deepEqual(marked(open[0]!), { chip: false, glyph: false, before: false, after: false, cause: false });
  });
});
