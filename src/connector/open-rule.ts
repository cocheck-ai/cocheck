// The page's rule for a `cocheck.changes/2` document (docs/change-format.md, "The page's rule"), computed by the core so the page and any
// harness read the same split. Pure: a document and the boxes its connector said look the same in, the split out. The core compares no pictures:
// what changed, and whether a place looks the same, is the connector's answer. Format-blind: it reads only v2 keys.
//
//   open     a change whose `error` is "after" (it breaks: tested first, whatever its cause, kind or boxes; any box it has is still drawn), or
//            a change with no box the page can draw on the document's views (drawableAnchors), every box of which the connector said looks the same on both sides, or of kind `outward`,
//            or a change whose drawable boxes are all on the before side of views that are a picture on both sides (`beforeOnly`: the page opens on the after alone, so nothing marks it there; on any other view the box stays onBox)
//   onBox    every other change with a box on a picture: it is drawn there, its chip as the box's tag
//   causedBy a change that names a cause and does not break never opens: it is counted under the cause at the top of its chain (its box, if any, is still drawn)
//   folded   the grey line: every listed change that did not open, counted by kind, plus `more` and `notCompared`
//
// A change that opened because it breaks is drawn once, open: it is not counted under its cause nor in the grey line.
// Must not happen: a change that is neither open, on a box, nor counted under a cause (nothing drawn for it).
import { KINDS } from "./changes-v2.ts";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

export type OpenWhy = "breaks" | "unboxed" | "same" | "outward" | "beforeOnly";
/** A picture's size, per view and side, when the core read it. */
export type ViewSizes = Record<string, { before?: { width: number; height: number }; after?: { width: number; height: number } }>;

export interface StepSplit {
  /** Changes that open as their own chip in the step's header row, in document order (an index into `changes`). */
  open: Array<{ change: number; why: OpenWhy }>;
  /** Changes drawn on their boxes, the chip as the box's tag, in document order. Changes with a cause are here too when they have a box. */
  onBox: number[];
  /** Per cause (a change with no cause of its own): the changes that follow from it. */
  consequences: Array<{ change: number; changes: number[] }>;
  /** Every box side the page draws, with the indexes of its anchors it can draw (drawableAnchors): the page draws these and nothing else. */
  drawable: Array<{ change: number; box: number; side: "before" | "after"; at: number[] }>;
  /** The step's grey line. `count` and `kinds` count every listed change that did not open (a change's `count` stands for that many). */
  folded: { count: number; kinds: Array<{ kind: string; count: number }>; more: number; notCompared: Array<string | { name: string; detail?: string }> };
}

/** The stored state's lines for each view side that is text, as the core serves them to the page (row-doc.ts `viewText`). */
export type ViewText = Record<string, { before?: string[]; after?: string[] }>;

/**
 * Which anchors of one box side the page can draw: the indexes of its rects (a single rect is index 0) that have an area and lie at least
 * partly on a picture whose size the core read, or [0] for a [from, to] line range that lies inside the side's stored text. A picture the
 * core could not read, a data: URL picture, a text side with no stored lines, a zero-size rect and a rect wholly off its picture are drawn
 * nowhere, so they give no index. The open rule and the page both read this, so a change counts as on a box exactly when a box is drawn.
 */
export function drawableAnchors(anchor: unknown, size: { width: number; height: number } | undefined, lines: readonly string[] | undefined): number[] {
  if (Array.isArray(anchor) && anchor.length === 2 && anchor.every((n) => Number.isInteger(n))) {
    const [from, to] = anchor as [number, number];
    return lines !== undefined && from >= 1 && from <= to && to <= lines.length ? [0] : [];
  }
  if (size === undefined) return [];
  const rects = Array.isArray(anchor) ? (anchor as unknown[]) : [anchor];
  return rects.flatMap((r, i) => isObj(r) && isNum(r.x) && isNum(r.y) && isNum(r.w) && isNum(r.h) && r.w > 0 && r.h > 0
    && r.x < size.width && r.y < size.height && r.x + r.w > 0 && r.y + r.h > 0 ? [i] : []);
}

/** The kind a chip is drawn and counted as: a kind this version does not know is `other`. */
export function kindOf(ch: Obj): string {
  return typeof ch.kind === "string" && (KINDS as readonly string[]).includes(ch.kind) ? ch.kind : ch.kind === undefined ? "content" : "other";
}

/**
 * The split of one step. `same` holds the boxes the connector said look the same on both sides, as "change:box" (v1-to-v2.ts `looksSame`). `sizes` and `text` are the picture sizes and stored lines the core read: a box counts only
 * where drawableAnchors finds something the page can draw, so without them no box counts and every change opens.
 */
export function openRule(doc: Obj, same: ReadonlySet<string> = new Set(), sizes: ViewSizes = {}, text: ViewText = {}): StepSplit {
  const changes = (Array.isArray(doc.changes) ? doc.changes : []).map((c) => (isObj(c) ? c : {}));
  const views = new Map<string, Obj>();
  for (const v of Array.isArray(doc.views) ? doc.views : []) if (isObj(v) && typeof v.id === "string" && !views.has(v.id)) views.set(v.id, v);

  // the boxes of a change the page can draw on at least one side of a view in the document's views
  const drawable: StepSplit["drawable"] = [];
  const visibleBoxes = (ch: Obj, ci: number): number[] => (Array.isArray(ch.boxes) ? ch.boxes : []).flatMap((b, bi) => {
    if (!isObj(b) || typeof b.view !== "string") return [];
    const v = views.get(b.view);
    if (v === undefined) return [];
    let shows = false;
    for (const s of ["before", "after"] as const) {
      if (typeof v[s] !== "string" || b[s] === undefined) continue;
      const at = drawableAnchors(b[s], sizes[b.view]?.[s], text[b.view]?.[s]);
      if (at.length > 0) { drawable.push({ change: ci, box: bi, side: s, at }); shows = true; }
    }
    return shows ? [bi] : [];
  });

  // the page opens on the after alone only for a view that is a picture on both sides; a text view, a deleted subject and a one-sided picture never do
  const pictureBothSides = (view: string): boolean => sizes[view]?.before !== undefined && sizes[view]?.after !== undefined;
  const ids = new Map<string, number>();
  changes.forEach((c, i) => { if (typeof c.id === "string" && !ids.has(c.id)) ids.set(c.id, i); });
  // the cause at the top of a change's chain; -1 when it names none (a loop also stops at the first repeat)
  const rootOf = (i: number): number => {
    const seen = new Set<number>([i]);
    let at = i, root = -1;
    for (;;) {
      const up = typeof changes[at]!.causedBy === "string" ? ids.get(changes[at]!.causedBy as string) : undefined;
      if (up === undefined || seen.has(up)) return root;
      seen.add(up); root = up; at = up;
    }
  };

  const split: StepSplit = { open: [], onBox: [], consequences: [], drawable, folded: { count: 0, kinds: [], more: 0, notCompared: [] } };
  const under = new Map<number, { change: number; changes: number[] }>();
  const causeEntry = (root: number) => { let e = under.get(root); if (e === undefined) { e = { change: root, changes: [] }; under.set(root, e); } return e; };
  const kinds = new Map<string, number>();
  changes.forEach((ch, i) => {
    const boxes = visibleBoxes(ch, i);
    const root = rootOf(i);
    const units = Number.isInteger(ch.count) && (ch.count as number) >= 1 ? (ch.count as number) : 1;
    let why: OpenWhy | undefined;
    if (ch.error === "after") why = "breaks";
    else if (ch.kind === "outward") why = "outward";
    else if (boxes.length === 0) why = "unboxed";
    else if (!drawable.some((d) => d.change === i && d.side === "after") && drawable.filter((d) => d.change === i).every((d) => pictureBothSides((ch.boxes as Obj[])[d.box]!.view as string))) why = "beforeOnly";
    else if (boxes.every((bi) => same.has(`${i}:${bi}`))) why = "same";
    if (root >= 0 && why !== "outward" && why !== "breaks") {
      causeEntry(root).changes.push(i);
      if (boxes.length > 0 && why !== "beforeOnly") split.onBox.push(i);
    } else if (why !== undefined) {
      split.open.push({ change: i, why });
      return;
    } else split.onBox.push(i);
    split.folded.count += units;
    const k = kindOf(ch);
    kinds.set(k, (kinds.get(k) ?? 0) + units);
  });
  split.consequences = [...under.values()].sort((a, b) => a.change - b.change);
  const order = (k: string): number => { const n = (KINDS as readonly string[]).indexOf(k); return n < 0 ? KINDS.length : n; };
  split.folded.kinds = [...kinds].map(([kind, count]) => ({ kind, count })).sort((a, b) => b.count - a.count || order(a.kind) - order(b.kind));
  split.folded.more = Number.isInteger(doc.more) && (doc.more as number) > 0 ? (doc.more as number) : 0;
  split.folded.notCompared = [];
  for (const e of Array.isArray(doc.notCompared) ? doc.notCompared : []) {
    if (typeof e === "string" && e !== "") split.folded.notCompared.push(e);
    else if (typeof e === "object" && e !== null && typeof (e as { name?: unknown }).name === "string" && (e as { name: string }).name !== "") {
      const { name, detail } = e as { name: string; detail?: unknown };
      split.folded.notCompared.push(typeof detail === "string" ? { name, detail } : { name });
    }
  }
  return split;
}

export interface StepPrecheck {
  /** Chips in the step's header row, apart from breaking ones: the other open changes. */
  openChips: number;
  /** Chips that opened because the change breaks (`error` "after"). Counted apart, so a ceiling on open chips does not grade a correct one as flood. */
  breakingChips: number;
  /** The file changed and the step draws nothing: no chip, no box, no folded line. */
  silent: boolean;
}

/** What a harness checks per step before a person looks at it, from the same split the page draws. */
export function precheckStep(split: StepSplit, fileChanged: boolean): StepPrecheck {
  const breakingChips = split.open.filter((o) => o.why === "breaks").length;
  const openChips = split.open.length - breakingChips;
  const drawsSomething = openChips > 0 || breakingChips > 0 || split.onBox.length > 0 || split.folded.count > 0 || split.folded.more > 0 || split.folded.notCompared.length > 0;
  return { openChips, breakingChips, silent: fileChanged && !drawsSomething };
}
