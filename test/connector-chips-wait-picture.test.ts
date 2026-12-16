// A change whose only reason to open is that its picture is still loading is held back (not drawn as an open chip) until the picture
// arrives; it then sits on its box. If the picture never arrives or fails, it falls back to an open chip. A change that opens for its own
// reasons opens at once.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import type { Pixels } from "../src/connector/png-pixels.ts";
import { connectorRowDoc } from "../src/connector/row-doc.ts";
import { drawn, type N } from "./helpers/made-page.ts";
import { png } from "./helpers/png-writer.ts";

function table(marks: number[], width = 60): Pixels {
  const height = marks.length * 10, rgba = Buffer.alloc(width * height * 4, 255);
  marks.forEach((m, i) => { for (let r = 1; r < 9; r++) for (let x = m; x < m + 6; x++) { const o = ((i * 10 + r) * width + x) * 4; rgba[o] = 0; rgba[o + 1] = 0; rgba[o + 2] = 0; } });
  return { width, height, rgba };
}
const store = new Map<string, Buffer>();
const pic = (p: Pixels): string => {
  const b = png(p.width, p.height, (x, y) => { const o = (y * p.width + x) * 4; return [p.rgba[o]!, p.rgba[o + 1]!, p.rgba[o + 2]!]; });
  const sha = createHash("sha256").update(b).digest("hex"); store.set(sha, b); return `cpic/${sha}`;
};
const readPicture = async (src: string): Promise<Buffer | undefined> => store.get(src.slice(5));
const doc = {
  spec: "cocheck.changes/2",
  views: [{ id: "sum", label: "Summary", before: pic(table([5, 15, 25])), after: pic(table([5, 40, 25])) }],
  changes: [
    { label: "Summary!B2", name: "Boxed total", before: "1", after: "2", boxes: [{ view: "sum", before: { x: 0, y: 10, w: 60, h: 10 }, after: { x: 0, y: 10, w: 60, h: 10 } }] },
    { label: "Workbook", name: "Unboxed setting", kind: "setting", before: "Automatic", after: "Manual" },
  ],
};
const serve = (pending: boolean, tag: string) => connectorRowDoc({ connector: "excel", subject: "E1.xlsx", served: { kind: "frozen" as const, ref: createHash("sha256").update(tag + pending).digest("hex") }, changes: [], caveats: [], ...(pending ? { pending: true } : {}) } as never,
  { before: null, after: null, readFrozen: async () => doc, readPicture }) as Promise<unknown>;
const cls = (n: N, c: string): boolean => n.className.split(/\s+/).includes(c);
const chipText = (p: { byId: (id: string) => N }): string => (p.byId("chiprow").hidden ? "" : p.byId("chiprow").textContent);

describe("chips wait for their picture", () => {
  it("a box-only change is not drawn as an open chip while its picture loads", async () => {
    const p = await drawn(await serve(true, "a"), { manualTimers: true });
    assert.ok(!chipText(p).includes("Boxed total"), `the boxed change is held back: ${chipText(p)}`);
  });

  it("a change that opens for its own reasons opens at once while the picture loads (second direction)", async () => {
    const p = await drawn(await serve(true, "b"), { manualTimers: true });
    assert.ok(chipText(p).includes("Unboxed setting"), `the unboxed change is open at once: ${chipText(p)}`);
  });

  it("after the picture loads the change sits on its box and is no open chip", async () => {
    const ready = await serve(false, "c"), waiting = await serve(true, "c");
    let asks = 0;
    const p = await drawn(waiting, { manualTimers: true, then: () => (asks++ === 0 ? waiting : ready) });
    await p.tick();
    assert.ok(!chipText(p).includes("Boxed total"), "not an open chip once drawn");
    assert.ok(chipText(p).includes("Unboxed setting"), "the other change stays open");
    assert.ok(p.all.some((n) => cls(n, "bx") && n.getAttribute("data-change") === "0"), "the change is drawn on its box");
  });

  it("after the picture fails the change is an open chip (never hidden: a picture that never arrives)", async () => {
    const p = await drawn(await serve(true, "d"), { manualTimers: true });
    for (let k = 0; k < 60; k++) await p.tick();
    assert.ok(chipText(p).includes("Boxed total"), `a stuck picture counts as failed, the change is open: ${chipText(p)}`);
    assert.ok(chipText(p).includes("Unboxed setting"));
  });
});
