import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { asServed } from "./helpers/v1-served.ts";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { buildRailModel } from "../src/timeline/rail/model.ts";
import type { Change, Timeline } from "../src/timeline/timeline.ts";

// A box a connector flags `absent` (the change does not exist on that side) draws hatched, as "nothing here", and a box `caption` is drawn beside the box
// as text. Both are general v1 box fields: the page reads nothing else to draw them. Harness: the vm page of test/connector-cpic-pages.test.ts.

const SHA = "a".repeat(64);
const ref = (sha: string) => ({ sha256: sha, size: 10, kept: "whole" as const, stored: true, why: null, preview: { label: "p", ref: null, missing: null } });
function change(id: string, file: string, generic: Record<string, unknown> = { tier: "fingerprint", label: `label of ${id}` }): Change {
  return { id, file, outside: false, at: null, kind: "modified", step: 1, before: ref(SHA), after: ref("b".repeat(64)), credit: { calls: ["c"], joint: false, text: "x" }, note: null, format: null, alsoNamedBy: [], missing: [], generic } as unknown as Change;
}
const request = (id: string, index: number, text: string, changes: Change[]) => ({
  id, index, session: "s", texts: [{ text, source: "user", label: "what you typed" }], at: null, placement: { kind: "recorded", note: "" }, closing: null, missing: [],
  runs: [{ id: `run-${id}`, rule: "x", files: [], callCount: 1, failedCount: 0, changedFiles: [], changedAtCall: 1, endedBy: "change", missing: [],
    calls: [{ id: `call-${id}`, index: 1, of: 1, host: "claude", tool: "Bash", start: 1, end: null, outcome: "succeeded", closedBy: "post", background: false, onTarget: true, files: [], missing: [], changes, line: { text: "t", source: "agent-description", label: "l" } }] }],
});
const timeline = (reqs: unknown[]): Timeline => ({ schema: "cocheck.timeline/1", build: "b", task: 7, builtFrom: { highestOpId: 1, highestStateId: 1, valuesExpiredAt: null }, folder: "work", hosts: ["claude"], expired: null, unplaced: [], missing: [], requests: reqs }) as unknown as Timeline;
const TL = timeline([request("r0", 0, "Do it", [change("c1", "a.txt")])]);
const baseModel = () => JSON.parse(JSON.stringify(buildRailModel(TL)));

interface Node { tag: string; className: string; attrs: Record<string, string>; children: Node[]; hidden: boolean; textContent: string; [k: string]: unknown }
function makePage(answer: (u: string) => unknown, hash: string) {
  const nodes = new Map<string, Node>();
  const timers: Array<() => void> = [], delays: number[] = [], asked: string[] = [];
  const make = (tag: string): Node => {
    let text = "";
    const base = {
      tag, className: "", attrs: {} as Record<string, string>, children: [] as unknown[], hidden: false, nodeType: 1, dataset: {}, style: { setProperty() {}, removeProperty() {} },
      get textContent(): string { return text + (this.children as Node[]).map((c) => (c && typeof c === "object" ? c.textContent : "")).join(""); },
      set textContent(v: string) { text = v; this.children = []; },
      append(...c: unknown[]) { (this.children as unknown[]).push(...c); },
      setAttribute(k: string, v: unknown) { this.attrs[k] = String(v); },
      getAttribute(k: string) { return this.attrs[k] ?? null; },
      get classList() { const s = this; return { toggle: () => false, add: (c: string) => { s.className += " " + c; }, remove() {}, contains: (c: string) => s.className.split(/\s+/).includes(c) }; },
    };
    return new Proxy(base, { get: (t, k) => (k in t ? (t as Record<PropertyKey, unknown>)[k] : typeof k === "string" ? () => make("div") : undefined), set: (t, k, v) => { (t as Record<PropertyKey, unknown>)[k] = v; return true; } }) as unknown as Node;
  };
  const byId = (id: string): Node => { if (!nodes.has(id)) nodes.set(id, make("div")); return nodes.get(id)!; };
  const body = make("body"); body.getAttribute = (() => "7") as never;
  const document = { body, getElementById: byId, createElement: (t: string) => make(t), createElementNS: (_: string, t: string) => make(t), createTextNode: (t: string) => ({ nodeType: 3, textContent: t, children: [] }), querySelectorAll: () => [], addEventListener() {} };
  const g: Record<string, unknown> = {
    document, location: { search: "?t=tok", hash }, history: { replaceState() {} }, innerWidth: 1600, URLSearchParams, console,
    addEventListener() {}, setInterval: () => 1, clearInterval() {}, setTimeout: (f: () => void, ms?: number) => { timers.push(f); delays.push(ms ?? 0); return timers.length; }, clearTimeout() {},
    fetch: async (u: string) => {
      asked.push(u);
      const v = await answer(u);
      if (v instanceof Error) throw v;
      if (v && typeof v === "object" && "__status" in v) return { ok: false, status: (v as { __status: number }).__status, headers: { get: () => null }, json: async () => ({}) };
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => JSON.parse(JSON.stringify(asServed(v))) };
    },
  };
  g.window = g; g.globalThis = g;
  return { g, byId, timers, delays, asked, nodes };
}
const settle = () => new Promise((r) => setTimeout(r, 15));
async function boot(answer: (u: string) => unknown, hash = "#1") {
  const page = makePage(answer, hash);
  const ctx = vm.createContext(page.g);
  for (const f of ["view-table.js", "files-view.js", "review.js"]) vm.runInContext(await readFile(new URL(`../src/timeline/rail/assets/${f}`, import.meta.url), "utf8"), ctx, { filename: f });
  await settle();
  /* fire every timer queued so far (not the ones they queue), then let the answers land */
  const tick = async () => { const fs = page.timers.splice(0); for (const f of fs) f(); await settle(); };
  return { ...page, tick };
}
const tree = (n: Node): Node[] => (n && typeof n === "object" && Array.isArray(n.children) ? n.children.flatMap((c) => (c && typeof c === "object" && "className" in c ? [c, ...tree(c)] : [])) : []);
/** every widget under a node, as its label */
const widgets = (n: Node): string[] => tree(n).filter((c) => c.className.split(/\s+/).includes("iload")).map((c) => {
  assert.equal(c.attrs.role, "status", "the widget is a status region");
  const sr = tree(c).find((x) => x.className === "iload-sr");
  assert.ok(sr && sr.textContent.trim() !== "", "the widget carries its label in words");
  return sr!.textContent;
});
const S1 = "1".repeat(64), S2 = "2".repeat(64);
const img = (id: string, side: "before" | "after", sha: string) => ({ id, side, type: "image", label: `${side} area`, src: `cpic/${sha}`, width: 400, height: 300, group: "g1", order: 0 });
const DOC = {
  spec: "cocheck.changes/1", source: { by: "connector", name: "toy-grid", level: 3 }, caveats: [],
  pictures: [img("b1", "before", S1), img("a1", "after", S2)],
  changes: [
    { id: "c1", mark: "removed", label: "Data!D12", before: "11", boxes: [{ picture: "b1", rect: { x: 100, y: 100, w: 60, h: 20 }, caption: "was 11" }, { picture: "a1", rect: { x: 100, y: 100, w: 60, h: 20 }, absent: true, caption: "now <b>empty</b>" }] },
    { id: "c2", mark: "changed", label: "Data!E14", before: "1", after: "2", boxes: [{ picture: "b1", rect: { x: 200, y: 200, w: 60, h: 20 } }, { picture: "a1", rect: { x: 200, y: 200, w: 60, h: 20 } }] },
  ],
};
const all = (nodes: Map<string, Node>): Node[] => [...nodes.values()].flatMap((n) => [n, ...tree(n)]);
const cls = (n: Node): string[] => n.className.split(/\s+/);

describe("an absent box names a place, with its caption", () => {
  it("the box flagged absent is a named place (it takes no mark and no pointer) with its caption as text; the plain boxes do not", async () => {
    const p = await boot((u) => (u.includes("/review/model") ? baseModel() : u.includes("/view/") ? DOC : {}));
    await p.tick();
    const boxes = all(p.nodes).filter((n) => cls(n).includes("bx") && cls(n).includes("cf"));
    const key = (n: Node) => `${n.attrs["data-change"]}/${n.attrs["data-side"]}`;
    assert.deepEqual(boxes.map(key).sort(), ["c1/after", "c1/before", "c2/after", "c2/before"], JSON.stringify(boxes.map((b) => b.className)));
    const absent = boxes.filter((n) => cls(n).includes("named")).map(key);
    assert.deepEqual(absent, ["c1/after"]);
    const capOf = (n: Node) => tree(n).filter((c) => cls(c).includes("bxcap")).map((c) => c.textContent);
    const byKey = new Map(boxes.map((b) => [key(b), b] as const));
    assert.deepEqual(capOf(byKey.get("c1/after")!), ["now <b>empty</b>"], "drawn as text, never as markup");
    assert.deepEqual(capOf(byKey.get("c1/before")!), ["was 11"]);
    assert.deepEqual(capOf(byKey.get("c2/after")!), []);
    assert.ok(!tree(byKey.get("c1/after")!).some((c) => c.tag === "b"), "no element from the caption's text");
  });
  it("a named place takes no press, and a caption shows only with its change in focus", async () => {
    const css = await readFile(new URL("../src/timeline/rail/assets/review.css", import.meta.url), "utf8");
    assert.match(css, /\.bx\.cf\.named\{pointer-events:none\}/);
    assert.match(css, /\.bx:not\(\.on\)>\.bxcap\{display:none\}/);
    assert.match(css, /\.bxcap\{position:absolute/);
  });
});
