// Pane zoom: a slider with fit-width in its middle. Guards against: a slider that does not open at fit-width or cannot come back to it, a position that does not
// read back as the zoom it set, plus or minus stepping past fit-width, and Cmd/Ctrl +, - or 0 stealing the browser's zoom inside a text field.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import vm from "node:vm";

interface VTApi {
  zoomAt(pos: number): number; zoomPos(z: number): number; zoomStep(z: number, dir: number): number | null; zoomText(z: number): string;
  zoomShortcut(e: Record<string, unknown>): string | null;
}
async function vt(): Promise<VTApi> {
  const ctx = vm.createContext({ console });
  vm.runInContext(await readFile(new URL("../src/timeline/rail/assets/view-table.js", import.meta.url), "utf8"), ctx);
  return (ctx as unknown as { CoCheckViewTable: VTApi }).CoCheckViewTable;
}

describe("pane zoom math", () => {
  it("the middle of the slider is fit-width, with a small catch around it; the ends are 40% and 600% of it", async () => {
    const VT = await vt();
    for (const p of [0, 3, -4]) assert.equal(VT.zoomAt(p), 1, String(p));
    assert.equal(VT.zoomAt(-100), 0.4); assert.equal(VT.zoomAt(100), 6);
    assert.equal(VT.zoomAt(500), 6, "past the end"); assert.equal(VT.zoomAt(Number.NaN), 1);
    assert.ok(VT.zoomAt(5) > 1 && VT.zoomAt(-5) < 1);
  });
  it("a position reads back as itself, and every step to the right is larger", async () => {
    const VT = await vt();
    for (let p = -100; p <= 100; p += 5) assert.ok(Math.abs(VT.zoomPos(VT.zoomAt(p)) - p) <= 1, `${p}: ${VT.zoomPos(VT.zoomAt(p))}`);
    for (let p = -100; p < 100; p += 10) assert.ok(VT.zoomAt(p + 10) > VT.zoomAt(p), String(p));
    assert.equal(VT.zoomPos(12), 100, "a zoom past the slider's end rests at the end");
  });
  it("plus and minus stop at fit-width on the way past it, and end at the ends", async () => {
    const VT = await vt();
    assert.equal(VT.zoomStep(VT.zoomAt(12), -1), 1); assert.equal(VT.zoomStep(VT.zoomAt(-12), 1), 1);
    assert.ok(VT.zoomStep(1, 1)! > 1 && VT.zoomStep(1, -1)! < 1);
    assert.equal(VT.zoomStep(6, 1), null); assert.equal(VT.zoomStep(0.4, -1), null);
  });
  it("reads Fit at fit-width, else a percent of it", async () => {
    const VT = await vt();
    assert.deepEqual([1, 1.5, 0.4].map((z) => VT.zoomText(z)), ["Fit", "150%", "40%"]);
  });
});

describe("pane zoom keys", () => {
  it("Cmd or Ctrl with plus, equals, minus, 0 are in, in, out, fit", async () => {
    const VT = await vt();
    const t = { tagName: "DIV" };
    for (const mod of ["metaKey", "ctrlKey"]) {
      assert.equal(VT.zoomShortcut({ [mod]: true, key: "+", target: t }), "in");
      assert.equal(VT.zoomShortcut({ [mod]: true, key: "=", target: t }), "in");
      assert.equal(VT.zoomShortcut({ [mod]: true, key: "-", target: t }), "out");
      assert.equal(VT.zoomShortcut({ [mod]: true, key: "0", target: t }), "fit");
    }
  });
  it("does nothing without the modifier, with Alt, or inside a text field", async () => {
    const VT = await vt();
    assert.equal(VT.zoomShortcut({ key: "+", target: { tagName: "DIV" } }), null);
    assert.equal(VT.zoomShortcut({ metaKey: true, altKey: true, key: "+", target: { tagName: "DIV" } }), null);
    for (const tag of ["TEXTAREA", "INPUT", "SELECT"]) assert.equal(VT.zoomShortcut({ metaKey: true, key: "+", target: { tagName: tag } }), null, tag);
    assert.equal(VT.zoomShortcut({ ctrlKey: true, key: "0", target: { tagName: "DIV", isContentEditable: true } }), null);
    assert.equal(VT.zoomShortcut({ metaKey: true, key: "p", target: { tagName: "DIV" } }), null);
  });
});
