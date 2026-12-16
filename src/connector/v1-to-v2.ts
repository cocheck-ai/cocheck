// Converts a `cocheck.changes/1` document to `cocheck.changes/2` (docs/change-format.md, "Reading v1 documents"). Pure: the input is never
// changed, nothing is read from disk, and the result is the same for the same input. CoCheck runs it on a v1 document it freezes or loads, so
// the core and the page read v2 only. Sentences v1 carried (`text`, `lines`, `detail`, issue text) are not part of v2: they come back beside the
// document as `hover`, by change index, for the page to show on hover. Everything else is mapped to a v2 key or named in `dropped`.
// The core reads no sentence: a value a connector wrote only inside its own words stays on hover, and an issue joins only a change with exactly its label.
import { CHANGES_SPEC_V2, markOf, type Mark } from "./changes-v2.ts";
import { isObj, isStr, type Obj } from "./schema.ts";

export const CHANGES_SPEC_V1 = "cocheck.changes/1";

/** The words a v1 change carried that v2 has no key for, shown on hover only. */
export interface V1Hover {
  say?: string; text?: string; lines?: string[]; detail?: { before?: string; after?: string }; issues?: string[];
}
/** Words a v1 box marked inside its rect: where they are on one side of a view. Beside the document, like the hover words. */
export interface V1Highlight { view: string; side: "before" | "after"; rects: Array<{ x: number; y: number; w: number; h: number }> }
export interface V1ToV2Result {
  doc: Obj;
  /** By index in `doc.changes`. */
  hover: Record<number, V1Hover>;
  /** By index in `doc.changes`. */
  highlights: Record<number, V1Highlight[]>;
  /** The boxes the connector said look the same on both sides (v1 `looksSame`), as "change:box" indexes into `doc.changes` and its `boxes`. */
  looksSame: string[];
  /** v1 key path to where it went ("change.aspect" to "change.kind"); "hover" means beside the document. */
  mapped: Record<string, string>;
  /** v1 key paths with no place in v2, sorted. */
  dropped: string[];
}

const ASPECT_TO_KIND: Record<string, string> = { content: "content", formula: "logic", look: "look", layout: "layout", access: "access", link: "link", setting: "setting", note: "note", other: "other" };
const STATUS_TO_V2: Record<string, string> = { refused: "refused", prompt: "prompt", hang: "failed", crash: "failed", unavailable: "failed" };
const V1_MARKS = new Set(["added", "removed", "changed", "moved"]);
/** The label of a value-less chip made from an issue that names no place and sits on no change or picture. */
export const ISSUE_LABEL_FALLBACK = "Item";

type Rect = { x: number; y: number; w: number; h: number };
type Lines = [number, number];
type Side = "before" | "after";
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v);
const rectOf = (r: unknown): Rect | undefined => (isObj(r) && isNum(r.x) && isNum(r.y) && isNum(r.w) && isNum(r.h) && r.w > 0 && r.h > 0 ? { x: r.x, y: r.y, w: r.w, h: r.h } : undefined);

interface PicSlot { view: string; side: Side; drawable: boolean }

/** The tab name of a picture pair: the shared label, else the shared ending of both after a separator ("Before - Data" and "After - Data": "Data"), else the first label. */
function viewLabel(b: unknown, a: unknown): string | undefined {
  const lb = isStr(b) ? b : undefined, la = isStr(a) ? a : undefined;
  if (lb === undefined || la === undefined || lb === la) return lb ?? la;
  let n = 0;
  while (n < lb.length && n < la.length && lb[lb.length - 1 - n] === la[la.length - 1 - n]) n++;
  const sep = /[\s\-:–—|/]/;
  // widen to a separator boundary on both sides, so "Sheet10" and "Sheet0" never share "0"
  while (n > 0 && !((n === lb.length || sep.test(lb[lb.length - 1 - n]!)) && (n === la.length || sep.test(la[la.length - 1 - n]!)))) n--;
  const common = lb.slice(lb.length - n).replace(/^[\s\-:–—|/]+/, "").trim();
  return common !== "" ? common : lb;
}

export function v1ToV2(input: unknown): V1ToV2Result {
  if (!isObj(input) || input.spec !== CHANGES_SPEC_V1) throw new TypeError(`v1ToV2 reads a "${CHANGES_SPEC_V1}" document`);
  const v1 = structuredClone(input) as Obj;
  const mapped: Record<string, string> = {};
  const dropped = new Set<string>();
  const map = (from: string, to: string): void => { mapped[from] = to; };
  const drop = (path: string): void => { dropped.add(path); };
  const doc: Obj = { spec: CHANGES_SPEC_V2 };
  map("document.spec", "document.spec");

  // Pictures pair into views: same group and order, else the same label, else by position. Each pair is one view, in order of first picture.
  const pics = (Array.isArray(v1.pictures) ? v1.pictures : []).filter(isObj);
  const slots = new Map<string, PicSlot>();
  const views: Array<{ first: number; before?: Obj; after?: Obj }> = [];
  const sideOf = (p: Obj): Side | undefined => (p.side === "before" || p.side === "after" ? p.side : undefined);
  const grouped = new Map<string, { before: Obj[]; after: Obj[]; first: number }>();
  const loose: Array<{ p: Obj; i: number }> = [];
  pics.forEach((p, i) => {
    const s = sideOf(p);
    if (s === undefined) return drop("picture (no side)");
    if (isStr(p.group)) {
      const key = `${p.group}\u0000${isInt(p.order) ? p.order : 0}`;
      const g = grouped.get(key) ?? { before: [], after: [], first: i };
      g[s].push(p);
      grouped.set(key, g);
    } else loose.push({ p, i });
  });
  for (const g of grouped.values()) for (let k = 0; k < Math.max(g.before.length, g.after.length); k++) views.push({ first: g.first, before: g.before[k], after: g.after[k] });
  const looseAfter = loose.filter((x) => sideOf(x.p) === "after");
  const used = new Set<Obj>();
  const looseBefore = loose.filter((x) => sideOf(x.p) === "before");
  const unpairedBefore: Array<{ p: Obj; i: number }> = [];
  for (const b of looseBefore) {
    const a = isStr(b.p.label) ? looseAfter.find((x) => !used.has(x.p) && x.p.label === b.p.label) : undefined;
    if (a !== undefined) { used.add(a.p); views.push({ first: Math.min(b.i, a.i), before: b.p, after: a.p }); } else unpairedBefore.push(b);
  }
  const unpairedAfter = looseAfter.filter((x) => !used.has(x.p));
  for (let k = 0; k < Math.max(unpairedBefore.length, unpairedAfter.length); k++) {
    const b = unpairedBefore[k], a = unpairedAfter[k];
    views.push({ first: Math.min(b?.i ?? Infinity, a?.i ?? Infinity), before: b?.p, after: a?.p });
  }
  views.sort((x, y) => x.first - y.first);

  const outViews: Obj[] = [];
  let drawnBy: string | undefined;
  let picStatus: Obj | undefined;
  const picIssues: Array<{ issue: Obj; label: unknown }> = [];
  for (const v of views) {
    const id = `v${outViews.length + 1}`;
    const out: Obj = { id };
    const label = viewLabel(v.before?.label, v.after?.label);
    if (label !== undefined) out.label = label;
    const priv: Obj = {};
    for (const s of ["before", "after"] as const) {
      const p = v[s];
      if (p === undefined) continue;
      const drawable = (p.type === "image" || p.type === "text") && isStr(p.src) && p.absent !== true;
      if (p.absent === true) { out[s] = null; map("picture.absent", "view.before/after (null)"); }
      else if (drawable) { out[s] = p.src; map("picture.src", "view.before/after"); }
      else drop(p.type === "grid" || p.type === "html" ? `picture.type (${String(p.type)})` : "picture (no src)");
      if (isStr(p.id)) slots.set(p.id, { view: id, side: s, drawable });
      for (const k of Object.keys(p)) {
        if (k === "src" || k === "absent") continue;
        if (k === "side" || k === "id" || k === "group" || k === "order") { map(`picture.${k}`, "view pairing"); continue; }
        if (k === "label") { map("picture.label", "view.label"); continue; }
        if (k === "renderedBy") {
          const rb = p.renderedBy;
          if (isObj(rb) && isStr(rb.tool)) {
            const line = [isStr(rb.version) ? `${rb.tool} ${rb.version}` : rb.tool, isStr(rb.os) ? rb.os : undefined].filter(Boolean).join(", ");
            if (drawnBy === undefined) drawnBy = line;
            else if (drawnBy !== line) drop("picture.renderedBy (a second, different one)");
          }
          map("picture.renderedBy", "document.drawnBy");
          continue;
        }
        if (k === "status") { if (picStatus === undefined && isObj(p.status)) picStatus = { ...p.status, side: s }; else drop("picture.status (a second one)"); map("picture.status", "document.status"); continue; }
        if (k === "private") { priv[s] = p.private; map("picture.private", "view.x-private"); continue; }
        if (k === "issues") { for (const it of Array.isArray(p.issues) ? p.issues.filter(isObj) : []) picIssues.push({ issue: it, label: p.label }); continue; }
        if (k === "type") { map("picture.type", "view.before/after (image or text)"); continue; }
        if (k.startsWith("x-")) { out[`x-${s}-${k.slice(2)}`] = p[k]; map(`picture.${k}`, "view.x-"); continue; }
        drop(`picture.${k}`);
      }
    }
    if (Object.keys(priv).length > 0) out["x-private"] = priv;
    if ((out.before ?? null) === null && (out.after ?? null) === null) {
      for (const [pid, slot] of slots) if (slot.view === id) slots.delete(pid);
      drop("picture (a pair with nothing to draw)");
      continue;
    }
    outViews.push(out);
  }

  // Boxes: each v1 box sits on one picture; a change's boxes on one view merge into one v2 box (rects listed per side), and line ranges pair in order.
  // An `absent` box on the side an added change did not exist on (before) or a removed one no longer exists on (after) is the empty place, where
  // the thing was inserted or deleted: it stays as that side of the box, and the change's mark says which side that is.
  // `sameAt` collects the indexes of the v2 boxes whose every v1 box says `looksSame`.
  const convertBoxes = (list: unknown, where: "box", emptySide?: Side, words?: V1Highlight[], sameAt?: number[]): Obj[] => {
    const per = new Map<string, { before: Array<Rect>; after: Array<Rect>; lb: Lines[]; la: Lines[]; same: boolean }>();
    for (const b of Array.isArray(list) ? list.filter(isObj) : []) {
      const slot = isStr(b.picture) ? slots.get(b.picture) : undefined;
      for (const k of Object.keys(b)) if (!["picture", "rect", "highlights", "lines", "range", "absent", "looksSame"].includes(k)) drop(`${where}.${k}`);
      if (slot === undefined || !slot.drawable) { drop(`${where} (on a picture with nothing to draw)`); continue; }
      map(`${where}.picture`, "box.view and side");
      if (b.absent === true) {
        if (slot.side !== emptySide) { drop(`${where}.absent`); continue; }
        map(`${where}.absent`, "box.before/after (the empty place)");
      }
      const e = per.get(slot.view) ?? { before: [], after: [], lb: [], la: [], same: true };
      per.set(slot.view, e);
      if (b.looksSame !== true) e.same = false;
      else if (sameAt !== undefined) map(`${where}.looksSame`, "looksSame (beside the document)");
      else drop(`${where}.looksSame`);
      const rects = slot.side === "before" ? e.before : e.after;
      const lines = slot.side === "before" ? e.lb : e.la;
      const r = rectOf(b.rect);
      if (r !== undefined) { rects.push(r); map(`${where}.rect`, "box.before/after"); } else if (b.rect !== undefined) drop(`${where}.rect (no size)`);
      // highlights inside a box's rect are the changed words in it; with no rect they are the box itself
      const marks = (Array.isArray(b.highlights) ? b.highlights : []).map(rectOf).filter((h) => h !== undefined);
      if (marks.length > 0 && r !== undefined && words !== undefined) { words.push({ view: slot.view, side: slot.side, rects: marks }); map(`${where}.highlights`, "highlights (beside the document)"); }
      else if (marks.length > 0) { rects.push(...marks); map(`${where}.highlights`, "box.before/after (rect list)"); }
      if (isObj(b.lines) && isInt(b.lines.from) && isInt(b.lines.to)) { lines.push([b.lines.from, b.lines.to]); map(`${where}.lines`, "box.before/after ([from, to])"); }
      if (isObj(b.range) && isInt(b.range.line)) { lines.push([b.range.line, b.range.line]); map(`${where}.range`, "box.before/after ([line, line])"); drop(`${where}.range.start/end`); }
    }
    const out: Obj[] = [];
    const one = (r: Rect[]): Rect | Rect[] => (r.length === 1 ? r[0]! : r);
    for (const [view, e] of per) {
      if (e.same && (e.before.length > 0 || e.after.length > 0)) sameAt?.push(out.length);
      if (e.before.length > 0 || e.after.length > 0) out.push({ view, ...(e.before.length > 0 ? { before: one(e.before) } : {}), ...(e.after.length > 0 ? { after: one(e.after) } : {}) });
      for (let k = 0; k < Math.max(e.lb.length, e.la.length); k++) out.push({ view, ...(e.lb[k] ? { before: e.lb[k] } : {}), ...(e.la[k] ? { after: e.la[k] } : {}) });
    }
    return out;
  };

  const changes: Obj[] = [];
  const hover: Record<number, V1Hover> = {};
  const highlights: Record<number, V1Highlight[]> = {};
  const looksSame: string[] = [];
  // An issue joins the change it sits on: the listed change labelled with its `where`, else (no `where`) the change that carries it. Its words go
  // to that change's hover, and its side is named in the change's `error` ("both" once issues sit on both sides; never a side the change does
  // not have). An issue on no change is a chip of its own.
  const addError = (ch: Obj, side: "before" | "after"): void => {
    const mark = markOf(ch);
    if ((mark === "added" && side === "before") || (mark === "removed" && side === "after")) return;
    ch.error = ch.error === undefined || ch.error === side ? side : "both";
    map("issue.side", "change.error");
  };
  const pending: Array<{ issue: Obj; owner?: number; ownerLabel: unknown }> = [];
  const attachIssue = ({ issue: it, owner, ownerLabel }: { issue: Obj; owner?: number; ownerLabel: unknown }): void => {
    for (const k of Object.keys(it)) if (!["text", "where", "side"].includes(k)) drop(`issue.${k}`);
    const side = it.side === "before" || it.side === "after" ? it.side : undefined;
    let at = isStr(it.where) ? changes.findIndex((c) => c.label === it.where) : -1;
    if (at < 0 && !isStr(it.where) && owner !== undefined) at = owner;
    if (at >= 0) {
      map("issue", "change (the one it sits on)");
      if (side !== undefined) addError(changes[at]!, side);
    } else {
      const label = isStr(it.where) ? it.where : isStr(ownerLabel) ? ownerLabel : ISSUE_LABEL_FALLBACK;
      map(isStr(it.where) ? "issue.where" : "issue (no where)", "change.label");
      const chip: Obj = { label };
      if (side !== undefined) addError(chip, side);
      at = changes.length;
      changes.push(chip);
    }
    if (isStr(it.text)) { (hover[at] ??= {}).issues = [...(hover[at]!.issues ?? []), it.text]; map("issue.text", "hover"); }
  };
  let more = isInt(v1.more) && v1.more >= 0 ? v1.more : undefined;
  if (more !== undefined) map("document.more", "document.more");
  for (const ch of Array.isArray(v1.changes) ? v1.changes.filter(isObj) : []) {
    const out: Obj = {};
    const h: V1Hover = {};
    const issues: Obj[] = [];
    for (const k of Object.keys(ch)) {
      const v = ch[k];
      switch (k) {
        case "id": case "label": case "causedBy": out[k] = v; map(`change.${k}`, `change.${k}`); break;
        case "say": if (isStr(v)) { h.say = v; map("change.say", "hover"); } break;
        case "parent": break;
        case "before": case "after": if (typeof v === "string") { out[k] = v; map(`change.${k}`, `change.${k}`); } else drop(`change.${k} (not a string)`); break;
        case "mark":
          if (V1_MARKS.has(String(v))) { out.mark = v as Mark; map("change.mark", "change.mark"); }
          else if (v === "described") map("change.mark (described)", "change.mark (derived, changed)");
          else drop("change.mark");
          break;
        case "aspect": if (isStr(v) && ASPECT_TO_KIND[v]) { out.kind = ASPECT_TO_KIND[v]; map("change.aspect", "change.kind"); } else drop("change.aspect"); break;
        case "text": if (isStr(v)) { h.text = v; map("change.text", "hover"); } break;
        case "lines": if (Array.isArray(v)) { h.lines = v.filter((s): s is string => typeof s === "string"); map("change.lines", "hover"); } break;
        case "detail": if (isObj(v)) { h.detail = { ...(typeof v.before === "string" ? { before: v.before } : {}), ...(typeof v.after === "string" ? { after: v.after } : {}) }; map("change.detail", "hover"); } break;
        case "private":
          out["x-private"] = v; map("change.private", "change.x-private");
          if (isObj(v) && isInt(v.count) && v.count > 1) { out.count = v.count; map("change.private.count", "change.count"); }
          // v1 has no key for the chip's noun; a connector that knows one puts it in `private.name`, copied as the item or app writes it
          if (isObj(v) && isStr(v.name) && v.name.trim() !== "") { out.name = v.name; map("change.private.name", "change.name"); }
          break;
        case "more": if (isInt(v) && v > 0) { more = (more ?? 0) + v; map("change.more", "document.more"); } break;
        case "issues": for (const it of Array.isArray(v) ? v.filter(isObj) : []) issues.push(it); break;
        case "boxes": case "refs": break;
        default: if (k.startsWith("x-")) { out[k] = v; map(`change.${k}`, `change.${k}`); } else drop(`change.${k}`);
      }
    }
    // a v1 `described` change with one value would read as added or removed in v2; it said changed
    if (ch.mark === "described" && (out.before === undefined) !== (out.after === undefined)) out.mark = "changed";
    const words: V1Highlight[] = [], sameAt: number[] = [];
    const boxes = convertBoxes(ch.boxes, "box", ch.mark === "added" ? "before" : ch.mark === "removed" ? "after" : undefined, words, sameAt);
    for (const bi of sameAt) looksSame.push(`${changes.length}:${bi}`);
    if (words.length > 0) highlights[changes.length] = words;
    if (boxes.length > 0) out.boxes = boxes;
    if (Array.isArray(ch.refs)) {
      const refBoxes: Obj[] = [];
      for (const r of ch.refs.filter(isObj)) {
        for (const k of Object.keys(r)) if (k !== "boxes") drop(`ref.${k}`);
        refBoxes.push(...convertBoxes(r.boxes, "box"));
      }
      if (refBoxes.length > 0) { out.refs = refBoxes; map("ref.boxes", "change.refs"); }
    }
    if (Object.keys(h).length > 0) hover[changes.length] = h;
    for (const it of issues) pending.push({ issue: it, owner: changes.length, ownerLabel: ch.label });
    changes.push(out);
  }
  // v1 `parent` names the container a part belongs to; in v2 the part follows from it, so it folds under it.
  const v1Changes = (Array.isArray(v1.changes) ? v1.changes.filter(isObj) : []);
  const ids = new Set(changes.map((c) => c.id).filter(isStr));
  v1Changes.forEach((ch, i) => {
    if (ch.parent === undefined) return;
    if (isStr(ch.parent) && ids.has(ch.parent) && ch.parent !== ch.id && changes[i]!.causedBy === undefined) { changes[i]!.causedBy = ch.parent; map("change.parent", "change.causedBy"); }
    else drop("change.parent (names no change, or the change has a causedBy)");
  });
  // A cause chain may not loop. In list order, each causedBy is kept unless it closes a loop with the ones kept before it; the change that
  // closes the loop loses its causedBy and opens on its own.
  const at = new Map<string, number>();
  changes.forEach((c, i) => { if (isStr(c.id) && !at.has(c.id)) at.set(c.id, i); });
  const cause = new Map<number, number>();
  changes.forEach((c, i) => {
    if (!isStr(c.causedBy)) return;
    let x = at.get(c.causedBy);
    for (let steps = 0; x !== undefined && x !== i && steps <= changes.length; steps++) x = cause.get(x);
    if (x === i) { delete c.causedBy; drop("change.causedBy (closes a loop)"); }
    else { const to = at.get(c.causedBy); if (to !== undefined) cause.set(i, to); }
  });
  for (const p of pending) attachIssue(p);
  for (const { issue, label } of picIssues) attachIssue({ issue, ownerLabel: label });
  for (const it of Array.isArray(v1.issues) ? v1.issues.filter(isObj) : []) attachIssue({ issue: it, ownerLabel: undefined });

  for (const k of Object.keys(v1)) {
    if (k === "spec" || k === "changes" || k === "pictures" || k === "more" || k === "issues") continue;
    const v = v1[k];
    if (k === "caveats") { const list = Array.isArray(v) ? v.filter(isStr) : []; if (list.length > 0) doc.notCompared = list; map("document.caveats", "document.notCompared"); }
    else if (k === "status") { if (isObj(v) && STATUS_TO_V2[String(v.kind)]) { doc.status = { kind: STATUS_TO_V2[String(v.kind)], ...(isStr(v.evidence) ? { evidence: v.evidence } : {}) }; map("document.status", "document.status"); } else drop("document.status"); }
    else if (k === "pendingRetry") { if (doc.status === undefined && v1.status === undefined) { doc.status = { kind: "busy" }; map("document.pendingRetry", "document.status (busy)"); } else drop("document.pendingRetry"); }
    else if (k === "source") {
      if (isObj(v)) {
        const src: Obj = {};
        for (const sk of Object.keys(v)) {
          if (sk === "name" && isStr(v.name)) { src.name = v.name; map("source.name", "source.name"); }
          else if (sk === "nothingChanged" && typeof v.nothingChanged === "boolean") { src.nothingChanged = v.nothingChanged; map("source.nothingChanged", "source.nothingChanged"); }
          else drop(`source.${sk}`);
        }
        doc.source = src;
      } else drop("document.source");
    }
    else if (k.startsWith("x-")) { doc[k] = v; map(`document.${k}`, `document.${k}`); }
    else drop(`document.${k}`);
  }
  if (doc.status === undefined && picStatus !== undefined && STATUS_TO_V2[String(picStatus.kind)]) {
    doc.status = { kind: STATUS_TO_V2[String(picStatus.kind)], side: picStatus.side, ...(isStr(picStatus.evidence) ? { evidence: picStatus.evidence } : {}) };
  }
  if (drawnBy !== undefined) doc.drawnBy = drawnBy;
  if (outViews.length > 0) doc.views = outViews;
  if (more !== undefined) doc.more = more;
  doc.changes = changes;
  return { doc, hover, highlights, looksSame, mapped, dropped: [...dropped].sort() };
}
