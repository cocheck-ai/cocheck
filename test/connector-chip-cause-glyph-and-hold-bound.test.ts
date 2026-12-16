// The cause link glyph belongs to a change that opened because it breaks (error "after"); a box tag or an open chip that only
// follows from another change has none. A change held back for its picture is held no longer than the normal picture bound,
// even while the connector keeps answering "not ready"; the picture arriving later still puts it on its box.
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
const R = { x: 0, y: 10, w: 60, h: 10 };
const view = { id: "sum", label: "Summary", before: pic(table([5, 15, 25, 35])), after: pic(table([5, 40, 25, 45])) };
const boxes = [{ view: "sum", before: R, after: R }];
const serveDoc = (doc: unknown, pending: boolean, tag: string) => connectorRowDoc({ connector: "excel", subject: "E1.xlsx", served: { kind: "frozen" as const, ref: createHash("sha256").update(tag + pending).digest("hex") }, changes: [], caveats: [], ...(pending ? { pending: true } : {}) } as never,
  { before: null, after: null, readFrozen: async () => doc, readPicture }) as Promise<unknown>;
const cls = (n: N, c: string): boolean => n.className.split(/\s+/).includes(c);
const chipText = (p: { byId: (id: string) => N }): string => (p.byId("chiprow").hidden ? "" : p.byId("chiprow").textContent);

const under = (n: N): N[] => [n, ...n.children.flatMap(under)];
describe("the cause link glyph", () => {
  const R2 = { x: 0, y: 30, w: 60, h: 10 };
  const cause = { id: "c1", label: "Summary!A1", name: "Rate", before: "1", after: "2", boxes };
  // the glyphs on the chip row and on the tag of the follower's box (shown while its box is hovered)
  const glyphs = async (follower: Record<string, unknown>, tag: string): Promise<number> => {
    const p = await drawn(await serveDoc({ spec: "cocheck.changes/2", views: [view], changes: [cause, { label: "Summary!B4", name: "Bonus", before: "240", after: "250", causedBy: "c1", boxes: [{ view: "sum", before: R2, after: R2 }], ...follower }] }, false, tag), { quietTimers: true });
    const bx = p.all.find((n) => cls(n, "bx") && cls(n, "cf") && n.getAttribute("data-change") === "1");
    assert.ok(bx, "the follower's box is drawn");
    for (const f of bx!.listeners.mouseenter ?? []) f({});
    const tags = under(p.byId("va")).concat(under(p.byId("vb"))).filter((n) => cls(n, "cf-chip") && n.getAttribute("data-change") === "1");
    assert.ok(tags.length > 0, "the follower's tag is drawn");
    return tags.concat(under(p.byId("chiprow")).filter((n) => cls(n, "chip2") && n.getAttribute("data-change") === "1")).flatMap(under).filter((n) => cls(n, "ck-c")).length;
  };
  it("a box tag of a change that only follows from another change has no cause glyph", async () => {
    assert.equal(await glyphs({}, "g1"), 0);
  });
  it("a breaking change keeps the cause glyph on its open chip and its tag (second direction)", async () => {
    assert.ok(await glyphs({ after: "#REF!", error: "after" }, "g3") >= 2);
  });
});

describe("a held change is released at the normal picture bound", () => {
  const doc = { spec: "cocheck.changes/2", views: [view], changes: [
    { label: "Summary!B2", name: "Boxed total", before: "1", after: "2", boxes },
    { label: "Workbook", name: "Unboxed setting", kind: "setting", before: "Automatic", after: "Manual" },
  ] };
  it("not before the bound (a slow picture does not flash the change open), open after it while the connector says not ready, on its box when the picture arrives", async () => {
    const waiting = await serveDoc(doc, true, "h1"), ready = await serveDoc(doc, false, "h1");
    let arrived = false;
    const p = await drawn(waiting, { manualTimers: true, then: () => (arrived ? ready : waiting) });
    // the asks come every 30 s; the release is queued for the normal picture bound (95 s: 1+2+4 s and eleven asks of 8 s)
    const bound = p.queuedDelays().find((ms) => ms > 30_000);
    assert.ok(bound !== undefined && bound >= 80_000 && bound <= 95_000, `a release is queued at the normal picture bound: ${p.queuedDelays().join(", ")}`);
    for (let k = 0; k < 3; k++) { await p.tickUpTo(30_000); assert.ok(!chipText(p).includes("Boxed total"), `still held after ask ${k + 1} (90 s at most): ${chipText(p)}`); }
    await p.tickUpTo(95_000);
    assert.ok(chipText(p).includes("Boxed total"), `open once the bound has passed: ${chipText(p)}`);
    assert.ok(chipText(p).includes("Unboxed setting"));
    // the page keeps asking; the change stays open, never held again
    for (let k = 0; k < 3; k++) { await p.tick(); assert.ok(chipText(p).includes("Boxed total"), `stays open while it keeps asking: ${chipText(p)}`); }
    arrived = true;
    await p.tick();
    assert.ok(!chipText(p).includes("Boxed total"), "no open chip once the picture is drawn");
    assert.ok(p.all.some((n) => cls(n, "bx") && n.getAttribute("data-change") === "0"), "the change sits on its box");
  });
});
