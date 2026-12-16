// The v2 change-document check (src/connector/changes-v2.ts), the v1 adapter (src/connector/v1-to-v2.ts) and the spec page
// (docs/change-format.md). The adapter is held to real documents: every v1 document the kit's conformance fixtures answer.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { CHANGES_SPEC_V2, KEYS, KEY_COUNT, KINDS, checkChangesV2, checkListedBeforeMore, markOf } from "../src/connector/changes-v2.ts";
import { v1ToV2 } from "../src/connector/v1-to-v2.ts";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Doc = any;
const fields = (d: unknown, stored = false) => checkChangesV2(d, { stored }).map((p) => p.field);
const minimum = (): Doc => ({ spec: CHANGES_SPEC_V2, changes: [{ label: "Note n1", before: "buy milk", after: "buy oat milk" }] });
const view = { id: "p1", label: "Page 1", before: "b1.png", after: "a1.png" };
const box = { view: "p1", before: { x: 1, y: 2, w: 3, h: 4 }, after: { x: 1, y: 2, w: 3, h: 4 } };

interface KitDoc { id: string; doc: Doc }
/** v1 documents from running each node fixture under public-kit/conformance/fixtures on each distinct input pair of the conformance cases. Error answers are skipped. */
function conformanceDocs(root: string): KitDoc[] {
  const kit = path.join(root, "public-kit", "conformance");
  const pairs = new Map<string, { before: string; after: string }>();
  for (const n of readdirSync(path.join(kit, "cases")).filter((f) => /^C\d+\.json$/.test(f)).sort()) {
    const c = JSON.parse(readFileSync(path.join(kit, "cases", n), "utf8")) as { inputs?: unknown };
    const list = c.inputs == null ? [] : Array.isArray(c.inputs) ? c.inputs : [c.inputs];
    for (const i of list as Array<{ before?: unknown; after?: unknown }>) {
      if (typeof i.before !== "string" || typeof i.after !== "string") continue;
      pairs.set(path.basename(i.before).replace(/\.before\.json$/, ""), { before: path.join(root, i.before), after: path.join(root, i.after) });
    }
  }
  const out: KitDoc[] = [];
  const fixtures = path.join(kit, "fixtures");
  for (const fx of readdirSync(fixtures).sort()) {
    const manifestPath = path.join(fixtures, fx, "cocheck-connector.json");
    if (!existsSync(manifestPath)) continue;
    const run = (JSON.parse(readFileSync(manifestPath, "utf8")) as { run?: unknown }).run;
    if (!Array.isArray(run) || run[0] !== "node" || typeof run[1] !== "string") continue;
    for (const [name, p] of [...pairs].sort(([a], [b]) => a.localeCompare(b))) {
      const input = `${JSON.stringify({ id: 1, method: "hello", params: {} })}\n${JSON.stringify({ id: 2, method: "diff", params: p })}\n`;
      const r = spawnSync(process.execPath, [run[1], ...run.slice(2)], { cwd: path.join(fixtures, fx), input, encoding: "utf8", timeout: 20_000 });
      const answer = r.stdout.split("\n").filter((l) => l.trim() !== "").map((l) => JSON.parse(l) as { id?: number; result?: unknown }).find((m) => m.id === 2);
      if (answer?.result !== undefined) out.push({ id: `${fx}:${name}`, doc: answer.result });
    }
  }
  return out;
}


describe("v2 check: the minimum and the closed key set", () => {
  it("accepts the three-key change (label, before, after) and an empty list", () => {
    assert.deepEqual(fields(minimum()), []);
    assert.deepEqual(fields({ spec: CHANGES_SPEC_V2, changes: [] }), []);
    assert.deepEqual(fields({ spec: CHANGES_SPEC_V2, changes: [{ label: "Workbook" }] }), []);
  });

  it("rejects say and risk, on any change, by their field path", () => {
    const d = minimum();
    d.changes[0].say = "Note n1 now reads buy oat milk.";
    d.changes.push({ label: "Note n2", after: "x", risk: "low" });
    assert.deepEqual(fields(d), ["changes[0].say", "changes[1].risk"]);
  });

  it("rejects an unknown key at every level and accepts x- keys anywhere", () => {
    const d: Doc = { spec: CHANGES_SPEC_V2, views: [{ ...view, width: 10 }], changes: [{ label: "A1", colour: "red", boxes: [{ ...box, looksSame: true }] }], caveats: [] };
    assert.deepEqual(fields(d).sort(), ["caveats", "changes[0].boxes[0].looksSame", "changes[0].colour", "views[0].width"]);
    const x: Doc = { spec: CHANGES_SPEC_V2, "x-run": 3, views: [{ ...view, "x-dpi": 2 }], status: { kind: "busy", "x-try": 1 }, changes: [{ label: "A1", "x-cell": "A1", boxes: [{ ...box, "x-why": "edge", before: { x: 1, y: 2, w: 3, h: 4, "x-px": 1 } }] }] };
    assert.deepEqual(fields(x), []);
  });

  it("kind: the eleven kinds, outward among them; an unknown name is accepted (drawn as other), a non-string is refused", () => {
    assert.equal(KINDS.length, 11);
    assert.ok(KINDS.includes("outward"));
    for (const k of KINDS) assert.deepEqual(fields({ spec: CHANGES_SPEC_V2, changes: [{ label: "x", kind: k }] }), [], k);
    assert.deepEqual(fields({ spec: CHANGES_SPEC_V2, changes: [{ label: "x", kind: "formula" }] }), []);
    assert.deepEqual(fields({ spec: CHANGES_SPEC_V2, changes: [{ label: "x", kind: 3 }, { label: "y", kind: "" }] }), ["changes[0].kind", "changes[1].kind"]);
  });

  it("count is a whole number from 1; refs is a list of boxes on views", () => {
    assert.deepEqual(fields({ spec: CHANGES_SPEC_V2, changes: [{ label: "B2:B41", count: 40 }] }), []);
    assert.deepEqual(fields({ spec: CHANGES_SPEC_V2, changes: [{ label: "B2", count: 0 }, { label: "B3", count: 1.5 }] }), ["changes[0].count", "changes[1].count"]);
    assert.deepEqual(fields({ spec: CHANGES_SPEC_V2, views: [view], changes: [{ label: "B2", refs: [{ view: "p1", after: [{ x: 0, y: 0, w: 5, h: 5 }] }] }] }), []);
    assert.deepEqual(fields({ spec: CHANGES_SPEC_V2, views: [view], changes: [{ label: "B2", refs: [{ label: "Sales" }] }] }), ["changes[0].refs[0].label", "changes[0].refs[0].view", "changes[0].refs[0]"]);
  });

  it("a box names a view that exists, on a side that has a picture, with one geometry per view", () => {
    const d: Doc = { spec: CHANGES_SPEC_V2, views: [{ id: "p1", before: "b.png" }], changes: [
      { label: "a", boxes: [{ view: "nope", before: { x: 0, y: 0, w: 1, h: 1 } }] },
      { label: "b", boxes: [{ view: "p1", before: { x: 0, y: 0, w: 1, h: 1 }, after: { x: 0, y: 0, w: 1, h: 1 } }] },
      { label: "c", boxes: [{ view: "p1", before: [3, 4] }] },
    ] };
    assert.deepEqual(fields(d), ["changes[0].boxes[0].view", "changes[1].boxes[0].after", "changes[2].boxes[0].before"]);
  });

  it("causedBy names another change; a cycle is refused", () => {
    const d: Doc = { spec: CHANGES_SPEC_V2, changes: [{ id: "a", label: "a", causedBy: "b" }, { id: "b", label: "b", causedBy: "a" }, { label: "c", causedBy: "zz" }] };
    assert.deepEqual(fields(d), ["changes[0].causedBy", "changes[1].causedBy", "changes[2].causedBy"]);
  });

  it("source is CoCheck's: refused in a connector's answer, checked in a stored document", () => {
    const d: Doc = { ...minimum(), source: { name: "toy", nothingChanged: true } };
    assert.deepEqual(fields(d), ["source"]);
    assert.deepEqual(fields(d, true), []);
    assert.deepEqual(fields({ ...minimum(), source: { name: "toy", level: 3 } }, true), ["source.level"]);
  });

  it("the mark is derived when absent", () => {
    assert.equal(markOf({ label: "x", after: "1" }), "added");
    assert.equal(markOf({ label: "x", before: "1" }), "removed");
    assert.equal(markOf({ label: "x", before: "1", after: "2" }), "changed");
    assert.equal(markOf({ label: "x" }), "changed");
    assert.equal(markOf({ label: "x", mark: "moved", before: "1", after: "1" }), "moved");
  });

  it("the spec page names the same 32 keys the check accepts, and every example in it passes", () => {
    assert.equal(KEY_COUNT, 32);
    const spec = readFileSync(path.join(ROOT, "docs", "change-format.md"), "utf8");
    for (const [level, keys] of Object.entries(KEYS)) for (const k of keys) assert.ok(spec.includes("`" + k + "`"), `${level}.${k}`);
    assert.match(spec, /32 keys/);
    const blocks = [...spec.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => JSON.parse(m[1]!));
    assert.ok(blocks.length >= 4);
    for (const b of blocks.filter((b) => b.spec === CHANGES_SPEC_V2)) assert.deepEqual(checkChangesV2(b, { stored: "source" in b }), [], JSON.stringify(b).slice(0, 80));
  });
});

describe("v2 check: a document that sets more lists every change that would open", () => {
  it("from the document alone: more above 0 with no views is refused (every unlisted change would have no box, so it would open)", () => {
    assert.deepEqual(fields({ spec: CHANGES_SPEC_V2, more: 3, changes: [{ label: "lodash", kind: "link", before: "1", after: "2" }] }), ["more"]);
    assert.deepEqual(fields({ spec: CHANGES_SPEC_V2, more: 0, changes: [] }), []);
    assert.deepEqual(fields({ spec: CHANGES_SPEC_V2, more: 3, views: [view], changes: [{ label: "A1", boxes: [box] }] }), []);
  });

  it("against the full list: an unlisted unboxed change, or an unlisted outward change, is refused; unlisted boxed changes counted by more pass", () => {
    const boxed = (n: number) => ({ label: `C${n}`, before: "1", after: "2", boxes: [box] });
    const full: Doc = { spec: CHANGES_SPEC_V2, views: [view], changes: [boxed(1), boxed(2), boxed(3), { label: "Workbook", name: "Calculation", kind: "setting", before: "Automatic", after: "Manual" }, { label: "Mail", kind: "outward", after: "sent", boxes: [box] }] };
    const good: Doc = { ...full, changes: [full.changes[3], full.changes[4], boxed(1)], more: 2 };
    assert.deepEqual(checkListedBeforeMore(full, good), []);
    const unboxedLeft: Doc = { ...full, changes: [full.changes[4], boxed(1), boxed(2), boxed(3)], more: 1 };
    assert.deepEqual(checkListedBeforeMore(full, unboxedLeft).map((p) => p.field), ["changes[3]"]);
    const outwardLeft: Doc = { ...full, changes: [full.changes[3], boxed(1), boxed(2), boxed(3)], more: 1 };
    assert.deepEqual(checkListedBeforeMore(full, outwardLeft).map((p) => p.field), ["changes[4]"]);
    assert.deepEqual(checkListedBeforeMore(full, { ...good, more: 5 }).map((p) => p.field), ["more"]);
    assert.deepEqual(checkListedBeforeMore({ ...full, changes: [{ ...boxed(1), count: 4 }] }, { ...full, changes: [], more: 4 }), []);
  });
});

describe("v1 to v2 adapter", () => {
  const v1: Doc = {
    spec: "cocheck.changes/1",
    caveats: ["Macros"],
    pendingRetry: 2,
    status: { kind: "hang", evidence: "no answer in 30 s" },
    issues: [{ text: "The total no longer adds up.", where: "Summary!B2", side: "after" }],
    source: { by: "connector", name: "toy", level: 3, nothingChanged: true },
    pictures: [
      { id: "b", side: "before", type: "image", src: "b.png", group: "g", order: 0, label: "Before - Data", width: 10, height: 10, renderedBy: { tool: "Sheets", version: "2", os: "darwin" }, private: { k: 1 } },
      { id: "a", side: "after", type: "image", src: "a.png", group: "g", order: 0, label: "After - Data", width: 10, height: 10, unchanged: false, changed: true },
      { id: "gb", side: "before", type: "grid" },
    ],
    changes: [
      { id: "c1", mark: "removed", label: "Data!D12", before: "11", aspect: "content", kind: "value", say: "D12 was cleared.", private: { cell: "D12" },
        boxes: [{ picture: "b", rect: { x: 1, y: 2, w: 3, h: 4 }, caption: "was 11" }, { picture: "a", rect: { x: 1, y: 2, w: 3, h: 4 }, absent: true, caption: "now empty" }] },
      { id: "c2", mark: "changed", label: "Summary!B2", before: "=SUM(C2:C9)", after: "=SUM(D2:D9)", aspect: "formula", causedBy: "c1", text: "Now adds up Cost.", lines: ["Reads D2:D9"], detail: { before: "=SUM(C2:C9)" },
        boxes: [{ picture: "b", rect: { x: 5, y: 5, w: 5, h: 5 }, looksSame: true }, { picture: "a", rect: { x: 5, y: 5, w: 5, h: 5 } }, { picture: "gb", cell: "B2" }],
        refs: [{ label: "Cost", side: "after", boxes: [{ picture: "a", highlights: [{ x: 0, y: 0, w: 1, h: 1 }, { x: 0, y: 2, w: 1, h: 1 }] }] }],
        issues: [{ text: "Shows the error #N/A.", side: "after" }] },
      { id: "c3", mark: "described", label: "Workbook", after: "changed in ways not shown", parent: "c1", more: 4 },
    ],
  };

  it("maps every v1 field to v2, beside the document (hover), or lists it as dropped; the input is not changed", () => {
    const before = JSON.stringify(v1);
    const r = v1ToV2(v1);
    assert.equal(JSON.stringify(v1), before);
    assert.deepEqual(checkChangesV2(r.doc, { stored: true }), []);
    const d = r.doc as Doc;
    assert.equal(d.spec, CHANGES_SPEC_V2);
    assert.deepEqual(d.notCompared, ["Macros"]);
    assert.deepEqual(d.status, { kind: "failed", evidence: "no answer in 30 s" });
    assert.deepEqual(d.source, { name: "toy", nothingChanged: true });
    assert.equal(d.drawnBy, "Sheets 2, darwin");
    assert.equal(d.more, 4);
    assert.deepEqual(d.views, [{ id: "v1", label: "Data", before: "b.png", after: "a.png", "x-private": { before: { k: 1 } } }]);
    // removed cell: the absent after box keeps its rect (where the cell was); captions go; aspect becomes kind; say is hover only
    assert.deepEqual(d.changes[0], { id: "c1", mark: "removed", label: "Data!D12", before: "11", kind: "content", "x-private": { cell: "D12" }, boxes: [{ view: "v1", before: { x: 1, y: 2, w: 3, h: 4 }, after: { x: 1, y: 2, w: 3, h: 4 } }] });
    assert.deepEqual(r.hover[0], { say: "D12 was cleared." });
    // formula becomes logic; the grid cell box goes; refs keep only their boxes; the side its issue names
    // is named in error, and the value stays the one the connector wrote
    assert.deepEqual(d.changes[1], { id: "c2", mark: "changed", label: "Summary!B2", before: "=SUM(C2:C9)", after: "=SUM(D2:D9)", kind: "logic", causedBy: "c1", error: "after",
      boxes: [{ view: "v1", before: { x: 5, y: 5, w: 5, h: 5 }, after: { x: 5, y: 5, w: 5, h: 5 } }], refs: [{ view: "v1", after: [{ x: 0, y: 0, w: 1, h: 1 }, { x: 0, y: 2, w: 1, h: 1 }] }] });
    // both issues sit on Summary!B2, which a listed change is labelled with: their words join its hover, and no chip of their own is made
    assert.deepEqual(r.hover[1], { text: "Now adds up Cost.", lines: ["Reads D2:D9"], detail: { before: "=SUM(C2:C9)" }, issues: ["Shows the error #N/A.", "The total no longer adds up."] });
    // described with one side keeps its value and says changed; parent becomes causedBy; the change's more goes to the document
    assert.deepEqual(d.changes[2], { id: "c3", mark: "changed", label: "Workbook", after: "changed in ways not shown", causedBy: "c1" });
    assert.equal(d.changes.length, 3);
    for (const k of ["change.kind", "box.caption", "box.cell", "picture.width", "picture.height", "picture.changed", "picture.unchanged", "document.pendingRetry", "source.by", "source.level", "ref.label", "ref.side"]) assert.ok(r.dropped.includes(k), k);
    for (const k of ["change.say", "box.absent", "box.looksSame", "change.parent", "issue.side"]) assert.ok(!r.dropped.includes(k), k);
    for (const [from, to] of [["change.aspect", "change.kind"], ["document.caveats", "document.notCompared"], ["change.text", "hover"], ["change.say", "hover"], ["issue.text", "hover"], ["change.parent", "change.causedBy"], ["box.absent", "box.before/after (the empty place)"], ["picture.src", "view.before/after"], ["picture.renderedBy", "document.drawnBy"], ["picture.group", "view pairing"], ["picture.order", "view pairing"], ["change.more", "document.more"], ["change.private", "change.x-private"]]) assert.equal(r.mapped[from], to, from);
  });

  it("pendingRetry alone becomes status busy", () => {
    assert.deepEqual((v1ToV2({ spec: "cocheck.changes/1", pendingRetry: 1, changes: [] }).doc as Doc).status, { kind: "busy" });
  });

  it("every v1 document the conformance fixtures answer for the conformance cases converts and passes the v2 check", () => {
    const docs = conformanceDocs(ROOT);
    const ids = docs.map((d) => d.id);
    for (const want of ["toy:edit", "toy:create", "toy:delete", "toy:no-change"]) assert.ok(ids.includes(want), want);
    for (const { id, doc } of docs) {
      assert.equal(doc.spec, "cocheck.changes/1", id);
      const out = v1ToV2(doc).doc;
      assert.deepEqual(checkChangesV2(out), [], id);
    }
  });

});

describe("v1 to v2 adapter keeps what a reviewer needs", () => {
  const pics = [
    { id: "b", side: "before", type: "image", src: "b.png", group: "g", order: 0 },
    { id: "a", side: "after", type: "image", src: "a.png", group: "g", order: 0 },
  ];
  const conv = (changes: Doc[], extra: Doc = {}) => { const r = v1ToV2({ spec: "cocheck.changes/1", pictures: pics, changes, ...extra }); assert.deepEqual(checkChangesV2(r.doc, { stored: true }), []); return r; };

  it("an absent box keeps its rect as the empty place: before on an added change, after on a removed one", () => {
    const r = conv([
      { id: "c1", mark: "added", label: "Data!6:6", boxes: [{ picture: "b", rect: { x: 68, y: 191, w: 774, h: 4 }, absent: true, caption: "inserted here" }, { picture: "a", rect: { x: 68, y: 162, w: 774, h: 34 } }] },
      { id: "c2", mark: "removed", label: "Data!5:5", boxes: [{ picture: "b", rect: { x: 68, y: 134, w: 774, h: 34 } }, { picture: "a", rect: { x: 68, y: 135, w: 774, h: 4 }, absent: true }] },
    ]);
    const d = r.doc as Doc;
    assert.deepEqual(d.changes[0].boxes, [{ view: "v1", before: { x: 68, y: 191, w: 774, h: 4 }, after: { x: 68, y: 162, w: 774, h: 34 } }]);
    assert.equal(markOf(d.changes[0]), "added");
    assert.deepEqual(d.changes[1].boxes, [{ view: "v1", before: { x: 68, y: 134, w: 774, h: 34 }, after: { x: 68, y: 135, w: 774, h: 4 } }]);
    assert.equal(markOf(d.changes[1]), "removed");
  });

  it("an issue labelled like a listed change joins it and names the side in error; an issue on no listed change is a chip of its own", () => {
    const r = conv([
      { id: "c1", mark: "changed", label: "Note n1", before: "25", after: "broken" },
      { id: "c2", mark: "changed", label: "Notes n1 to n9", private: { count: 3 } },
      { id: "c3", mark: "added", label: "Note n4", after: "new" },
    ], { issues: [
      { side: "after", text: "Broken after the change.", where: "Note n1" },
      { side: "after", text: "Broken too.", where: "Note n1" },
      { side: "before", text: "An added note has no before side.", where: "Note n4" },
      { side: "after", text: "Not in the list.", where: "Note n7" },
    ] });
    const d = r.doc as Doc;
    assert.deepEqual(d.changes.map((c: Doc) => [c.label, c.before, c.after, c.error]), [
      ["Note n1", "25", "broken", "after"],
      ["Notes n1 to n9", undefined, undefined, undefined],
      ["Note n4", undefined, "new", undefined],
      ["Note n7", undefined, undefined, "after"],
    ]);
    assert.equal(d.changes[1].count, 3);
    assert.deepEqual(r.hover[0]?.issues, ["Broken after the change.", "Broken too."]);
    assert.deepEqual(r.hover[3]?.issues, ["Not in the list."]);
  });

  it("parent becomes causedBy, so a part folds under its container", () => {
    const d = conv([{ id: "c1", mark: "described", label: "Data", text: "Cells on Data changed." }, { id: "c2", mark: "described", label: "Data!A1:F41", parent: "c1", boxes: [{ picture: "b", rect: { x: 1, y: 1, w: 2, h: 2 } }, { picture: "a", rect: { x: 1, y: 1, w: 2, h: 2 } }] }]).doc as Doc;
    assert.equal(d.changes[0].id, "c1");
    assert.equal(d.changes[1].causedBy, "c1");
  });

});

describe("v1 to v2 adapter: connector knowledge stays with the connector", () => {
  const pics = [
    { id: "b", side: "before", type: "image", src: "b.png", group: "g", order: 0 },
    { id: "a", side: "after", type: "image", src: "a.png", group: "g", order: 0 },
  ];
  const doc = (changes: Doc[], issues: Doc[] = []) => ({ spec: "cocheck.changes/1", pictures: pics, changes, issues });
  const say = "The result of Total cost (Summary!B8) changed from 3108.56 to 3097.56; its formula did not.";
  const input = doc(
    [{ id: "c1", mark: "changed", label: "Summary!B8", say }, { id: "c2", mark: "changed", label: "Summary!B2:B5" }, { id: "c3", mark: "added", label: "Summary!D10", after: "=D11+1" }],
    [{ side: "after", text: "Shows the error #N/A, which the change introduced.", where: "Summary!B3" }, { side: "after", text: "Shows the error #VALUE!, which the change introduced.", where: "Summary!D10" }],
  );

  it("the core reads no sentence: no values from say, no value from an issue, and an issue joins only a change with exactly its label", () => {
    const r = v1ToV2(input);
    assert.deepEqual(checkChangesV2(r.doc, { stored: true }), []);
    assert.deepEqual((r.doc as Doc).changes.map((c: Doc) => [c.label, c.before, c.after]), [
      ["Summary!B8", undefined, undefined],
      ["Summary!B2:B5", undefined, undefined],
      ["Summary!D10", undefined, "=D11+1"],
      ["Summary!B3", undefined, undefined],
    ]);
    assert.deepEqual(r.hover[2]?.issues, ["Shows the error #VALUE!, which the change introduced."]);
  });

  it("no file under src/connector/ holds a connector's sentence forms, error words or cell-address pattern", () => {
    const dir = path.join(ROOT, "src", "connector");
    const forbidden = [/#REF!/, /changed from/, /Shows the error/, /own calculation/, /\[A-Z\]\{1,3\}/];
    const hits = readdirSync(dir).filter((f) => f.endsWith(".ts")).flatMap((f) => readFileSync(path.join(dir, f), "utf8").split("\n").flatMap((l, i) => (forbidden.some((re) => re.test(l)) ? [`${f}:${i + 1}`] : [])));
    assert.deepEqual(hits, []);
  });
});

describe("v2 check: holes", () => {
  it("a mark that contradicts the values is refused: added with only before, removed with only after", () => {
    assert.deepEqual(fields({ spec: CHANGES_SPEC_V2, changes: [{ label: "A", mark: "added", before: "5" }, { label: "B", mark: "removed", after: "5" }, { label: "C", mark: "added", after: "5" }, { label: "D", mark: "removed" }] }), ["changes[0].mark", "changes[1].mark"]);
  });

  it("a line range on a picture view, and a rect on a text view, are refused", () => {
    const tv = { id: "t", before: "b.txt", after: "data:text/plain;base64,eA==" };
    assert.deepEqual(fields({ spec: CHANGES_SPEC_V2, views: [view, tv], changes: [{ label: "A", boxes: [{ view: "p1", before: [1, 3] }] }, { label: "B", boxes: [{ view: "t", after: { x: 0, y: 0, w: 5, h: 5 } }] }, { label: "C", boxes: [{ view: "t", before: [1, 2], after: [1, 3] }] }] }), ["changes[0].boxes[0].before", "changes[1].boxes[0].after"]);
  });

  it("a zero-size or negative rect is refused", () => {
    const r = (w: number, h: number) => ({ spec: CHANGES_SPEC_V2, views: [view], changes: [{ label: "A", boxes: [{ view: "p1", before: { x: 0, y: 0, w, h } }] }] });
    assert.deepEqual(fields(r(0, 0)), ["changes[0].boxes[0].before"]);
    assert.deepEqual(fields(r(5, -1)), ["changes[0].boxes[0].before"]);
    assert.deepEqual(fields(r(5, 1)), []);
  });

  it("against the full list, alike unboxed changes are matched one for one", () => {
    const R = { view: "p1", after: { x: 0, y: 0, w: 5, h: 5 } };
    const full: Doc = { spec: CHANGES_SPEC_V2, views: [view], changes: [{ label: "U" }, { label: "U" }, { label: "B", boxes: [R] }] };
    assert.deepEqual(checkListedBeforeMore(full, { ...full, more: 1, changes: [{ label: "U" }, { label: "B", boxes: [R] }] }).map((p) => p.field), ["changes[1]"]);
    assert.deepEqual(checkListedBeforeMore(full, { ...full, more: 1, changes: [{ label: "U" }, { label: "U" }] }), []);
  });
});

describe("v2 check: notCompared entries", () => {
  const doc = (notCompared: unknown) => ({ spec: CHANGES_SPEC_V2, changes: [], notCompared });
  it("accepts a short noun and an object with a name and an optional detail", () => {
    assert.deepEqual(checkChangesV2(doc(["Macros", { name: "Recalculation", detail: "The file recalculates when it opens." }, { name: "Picture marks" }])), []);
  });
  it("refuses a number, an object without a name, an empty name, a non-string detail and an extra key", () => {
    for (const bad of [5, {}, { detail: "x" }, { name: "" }, { name: "A", detail: 3 }, { name: "A", other: 1 }, [["Macros"]]]) {
      const problems = checkChangesV2(doc([bad]));
      assert.ok(problems.length > 0, `${JSON.stringify(bad)} is refused`);
    }
    assert.ok(checkChangesV2(doc("Macros")).length > 0, "not a list");
  });
});
