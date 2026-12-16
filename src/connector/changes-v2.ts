// Hand-written check for a connector v2 change document (docs/change-format.md): { spec, changes, views?, more?, notCompared?, status?, drawnBy? },
// plus the `source` envelope CoCheck adds when it stores one. The key set is closed: a key the spec does not name is refused unless it starts
// with `x-` (the connector's own data, never read). No levels, no sentences. No JSON Schema library.
import { Collector, isObj, isStr, type Obj, type Problem } from "./schema.ts";

export const CHANGES_SPEC_V2 = "cocheck.changes/2";
export const CHANGES_FILE_V2 = "<changes>";

/** Every key of a v2 document, by where it sits. The spec page names the same keys; `KEY_COUNT` is their total. */
export const KEYS = {
  document: ["spec", "changes", "views", "more", "notCompared", "status", "drawnBy"],
  status: ["kind", "side", "evidence"],
  change: ["label", "name", "before", "after", "mark", "kind", "count", "causedBy", "id", "boxes", "refs", "error"],
  box: ["view", "before", "after"],
  view: ["id", "label", "before", "after"],
  envelope: ["source", "name", "nothingChanged"],
} as const;
export const KEY_COUNT = Object.values(KEYS).reduce((n, list) => n + list.length, 0);

export const MARKS_V2 = ["added", "removed", "changed", "moved"] as const;
export const SIDES_V2 = ["before", "after"] as const;
/** Which side of a change the item's own app or toolchain reports as an error. `after` (broken now, not before) opens the chip (the page's rule). */
export const ERRORS_V2 = ["after", "before", "both"] as const;
/** What sort of change it is: drawn as the chip's icon and word, and used for grouping. `outward` also opens the chip (the page's rule). */
export const KINDS = ["content", "logic", "look", "layout", "link", "access", "setting", "note", "info", "other", "outward"] as const;
export const STATUS_KINDS_V2 = ["prompt", "refused", "failed", "busy"] as const;
export type Mark = (typeof MARKS_V2)[number];

const RECT_KEYS = ["x", "y", "w", "h"];
/** Keys a v1 document used that v2 has no place for, each with the fix a connector moving from v1 needs. */
const V1_FIX: Record<string, string> = {
  say: "v2 carries no sentences: the chip is built from label, name, before and after. Remove say.",
  risk: "v2 has no risk: the page opens a change by its own rule (no box, outward kind, or boxes that look the same). Remove risk, and set kind.",
  aspect: "aspect is the v1 name: write it as kind.",
  caveats: "caveats is the v1 name: write the parts not compared as notCompared, a list of short nouns.",
  pictures: "pictures is the v1 shape: pair each before and after picture into one entry of views.",
  text: "v2 carries no sentences. Remove text.",
  lines: "v2 carries no sentences. Remove lines.",
  issues: "v2 has no issues: a problem a change caused is itself a change (its before and after values).",
  private: "Put the connector's own data under a key starting with x-, such as x-private.",
};

const quote = (list: readonly string[]) => list.map((s) => `"${s}"`).join(", ");
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v);
const isX = (k: string): boolean => k.startsWith("x-");

function closedKeys(c: Collector, at: string, o: Obj, allowed: readonly string[]): void {
  for (const k of Object.keys(o)) {
    if (allowed.includes(k) || isX(k)) continue;
    c.add(at === "" ? k : `${at}.${k}`, `one of ${quote(allowed)}, or a key starting with x-`, o[k], V1_FIX[k] ?? `Remove ${k}, or name it with an x- prefix if it is the connector's own data.`);
  }
}

type Geometry = "rect" | "lines";
/** The geometry of one anchor side: a rect (w and h above 0), a non-empty list of rects, or a [from, to] line range; undefined when it is none of these. */
/** `stored`: a rect with no area is accepted as a rect (the open rule then counts it as no box, so its change opens). */
function geometryOf(v: unknown, stored = false): Geometry | undefined {
  const rect = (r: unknown): boolean => isObj(r) && isNum(r.x) && isNum(r.y) && isNum(r.w) && isNum(r.h) && (stored || (r.w > 0 && r.h > 0)) && Object.keys(r).every((k) => RECT_KEYS.includes(k) || isX(k));
  if (rect(v)) return "rect";
  if (Array.isArray(v) && v.length === 2 && isInt(v[0]) && isInt(v[1]) && v[0] >= 1 && v[0] <= v[1]) return "lines";
  if (Array.isArray(v) && v.length > 0 && v.every(rect)) return "rect";
  return undefined;
}

/** What a view side's picture is, by its name: a PNG or JPEG takes rects, text takes line ranges. Undefined when the name does not say. */
function pictureGeometry(src: string): Geometry | undefined {
  const s = src.toLowerCase();
  if (/^data:image\/(png|jpeg)[;,]/.test(s) || /\.(png|jpe?g)$/.test(s)) return "rect";
  if (/^data:text\//.test(s) || /\.txt$/.test(s)) return "lines";
  return undefined;
}

interface ViewInfo { sides: Set<string>; geometry?: Geometry; drawn: Partial<Record<string, Geometry>> }

function checkBox(c: Collector, f: string, b: unknown, views: Map<string, ViewInfo>, stored: boolean): void {
  if (!isObj(b)) return c.add(f, "an object { view, before?, after? }", b, `Make ${f} an object naming a view and at least one side.`);
  closedKeys(c, f, b, KEYS.box);
  const v = isStr(b.view) ? views.get(b.view) : undefined;
  if (!isStr(b.view)) c.add(`${f}.view`, "the id of a view", b.view, "Name the view this box sits on.");
  else if (v === undefined) c.add(`${f}.view`, "the id of a view in views", b.view, "Add that view to views, or name one that exists.");
  if (b.before === undefined && b.after === undefined) c.add(f, "a before side, an after side, or both", "neither", "Give the box the place it marks on at least one side.");
  for (const s of SIDES_V2) {
    if (b[s] === undefined) continue;
    const g = geometryOf(b[s], stored);
    if (g === undefined) { c.add(`${f}.${s}`, "{ x, y, w, h } (w, h above 0), a list of them, or [from, to] lines from 1", b[s], `Write ${s} as a rect in picture pixels, a list of rects, or a [from, to] line range.`); continue; }
    if (v === undefined) continue;
    const drawn = v.drawn[s];
    if (!v.sides.has(s)) c.add(`${f}.${s}`, `a side the view has a picture for`, `a box on the ${s} side of a view with no ${s} picture`, `Give view ${String(b.view)} a ${s} picture, or remove the ${s} side of the box.`);
    else if (drawn !== undefined && drawn !== g) c.add(`${f}.${s}`, drawn === "rect" ? "rects (this side is a picture)" : "[from, to] lines (this side is text)", b[s], "Mark a picture with rects and text with line ranges.");
    else if (v.geometry !== undefined && v.geometry !== g) c.add(`${f}.${s}`, v.geometry === "rect" ? "rects (this view's boxes are rects)" : "[from, to] lines (this view's boxes are line ranges)", b[s], "Use one kind of anchor on a view: rects on a picture, line ranges on text.");
    else v.geometry = g;
  }
}

function checkBoxList(c: Collector, f: string, v: unknown, views: Map<string, ViewInfo>, stored: boolean): void {
  if (v === undefined) return;
  if (!Array.isArray(v)) return void c.add(f, "a list of boxes", v, `Write ${f} as a list of { view, before?, after? }, or leave it out.`);
  v.forEach((b, i) => checkBox(c, `${f}[${i}]`, b, views, stored));
}

function checkViews(c: Collector, v: unknown): Map<string, ViewInfo> {
  const out = new Map<string, ViewInfo>();
  if (v === undefined) return out;
  if (!Array.isArray(v)) { c.add("views", "a list of views", v, "Write views as a list, or leave it out."); return out; }
  v.forEach((w, i) => {
    const f = `views[${i}]`;
    if (!isObj(w)) return c.add(f, "an object { id, label?, before?, after? }", w, `Make ${f} an object with an id and at least one picture.`);
    closedKeys(c, f, w, KEYS.view);
    if (!isStr(w.id)) c.add(`${f}.id`, "a non-empty string", w.id, "Give each view a unique id.");
    else if (out.has(w.id)) c.add(`${f}.id`, "a unique id", w.id, `Another view already uses ${w.id}; give each view its own id.`);
    if (w.label !== undefined && !isStr(w.label)) c.add(`${f}.label`, "a non-empty string (the tab name)", w.label, "Write label as the tab name, or leave it out.");
    const sides = new Set<string>();
    const drawn: ViewInfo["drawn"] = {};
    for (const s of SIDES_V2) {
      if (w[s] === undefined || w[s] === null) continue;
      if (!isStr(w[s])) c.add(`${f}.${s}`, "a path, a data: URL, or null", w[s], `Write ${s} as the picture's path or data: URL, or null when this side has no such page.`);
      else { sides.add(s); const g = pictureGeometry(w[s]); if (g !== undefined) drawn[s] = g; }
    }
    if (sides.size === 0) c.add(f, "a picture on at least one side", "none", "Give the view a before picture, an after picture, or both.");
    if (isStr(w.id) && !out.has(w.id)) out.set(w.id, { sides, drawn });
  });
  return out;
}

function checkStatus(c: Collector, v: unknown): void {
  if (v === undefined) return;
  if (!isObj(v)) return void c.add("status", `{ kind, side?, evidence? } with kind one of ${quote(STATUS_KINDS_V2)}`, v, "Write status as { \"kind\": \"prompt\" }, or leave it out.");
  closedKeys(c, "status", v, KEYS.status);
  if (!(STATUS_KINDS_V2 as readonly unknown[]).includes(v.kind)) c.add("status.kind", `one of ${quote(STATUS_KINDS_V2)}`, v.kind, `Set kind to ${quote(STATUS_KINDS_V2)}.`);
  if (v.side !== undefined && !(SIDES_V2 as readonly unknown[]).includes(v.side)) c.add("status.side", `one of ${quote(SIDES_V2)}`, v.side, "Set side to the side the app could not show, or leave it out for both.");
  if (v.evidence !== undefined && typeof v.evidence !== "string") c.add("status.evidence", "a string (the app's own words)", v.evidence, "Write evidence as the app's words, or leave it out.");
}

function checkSource(c: Collector, v: unknown, stored: boolean): void {
  if (v === undefined) return;
  if (!stored) return void c.add("source", "no source in a connector's answer", v, "Remove source: CoCheck writes it when it stores the document.");
  if (!isObj(v)) return void c.add("source", "an object { name, nothingChanged? }", v, "Write source as { \"name\": \"connector id\" }.");
  closedKeys(c, "source", v, KEYS.envelope.filter((k) => k !== "source"));
  if (!isStr(v.name)) c.add("source.name", "a non-empty string (the connector id)", v.name, "Name the connector the document came from.");
  if (v.nothingChanged !== undefined && typeof v.nothingChanged !== "boolean") c.add("source.nothingChanged", "true or false", v.nothingChanged, "Copy nothingChanged from the connector's hello, or leave it out.");
}

/** The change's mark: as written, else derived from its values (only after: added; only before: removed; otherwise changed). */
export function markOf(ch: Obj): Mark {
  if ((MARKS_V2 as readonly unknown[]).includes(ch.mark)) return ch.mark as Mark;
  const b = ch.before !== undefined, a = ch.after !== undefined;
  return a && !b ? "added" : b && !a ? "removed" : "changed";
}

export interface CheckV2Options {
  /**
   * A document CoCheck holds (stored at freeze, or converted from v1) rather than a connector's answer. It may carry the `source` envelope,
   * and the truncation rule is not checked again: a connector's answer was checked when it arrived, and a v1 document predates the rule.
   * A rect with no area is accepted (the open rule counts it as no box, so its change opens) rather than failing the whole document.
   */
  stored?: boolean;
}

/** Problems with a v2 change document, each naming the field path; an empty list means the document is valid. */
export function checkChangesV2(doc: unknown, options: CheckV2Options = {}): Problem[] {
  const c = new Collector(CHANGES_FILE_V2);
  const stored = options.stored === true;
  if (!isObj(doc)) {
    c.add("", "a JSON object", doc, "Make the document one object with spec and changes.");
    return c.problems;
  }
  closedKeys(c, "", doc, stored ? [...KEYS.document, "source"] : [...KEYS.document, ...(doc.source !== undefined ? ["source"] : [])]);
  if (doc.spec !== CHANGES_SPEC_V2) c.add("spec", `"${CHANGES_SPEC_V2}"`, doc.spec, `Set spec to "${CHANGES_SPEC_V2}".`);
  checkSource(c, doc.source, stored);
  checkStatus(c, doc.status);
  if (doc.drawnBy !== undefined && !isStr(doc.drawnBy)) c.add("drawnBy", "a non-empty string (the app, its version, the system)", doc.drawnBy, "Write drawnBy as one line such as \"Spreadsheet app 16.89, macOS 15.2\", or leave it out.");
  if (doc.notCompared !== undefined) {
    if (!Array.isArray(doc.notCompared)) c.add("notCompared", "a list of short nouns, each a non-empty string or { name, detail? }", doc.notCompared, "Write notCompared as a list of the parts not compared, or leave it out.");
    else doc.notCompared.forEach((e, i) => {
      const at = `notCompared[${i}]`;
      if (isStr(e)) return;
      if (!isObj(e)) return void c.add(at, "a non-empty string (a short noun) or { name, detail? }", e, "Write each part not compared as a short noun, or as { \"name\": \"Macros\", \"detail\": \"what was not compared\" }.");
      closedKeys(c, at, e, ["name", "detail"]);
      if (!isStr(e.name)) c.add(`${at}.name`, "a non-empty string (a short noun)", e.name, "Set name to a short noun such as \"Macros\".");
      if (e.detail !== undefined && typeof e.detail !== "string") c.add(`${at}.detail`, "a string (shown on hover)", e.detail, "Write detail as the text shown on hover, or leave it out.");
    });
  }
  if (doc.more !== undefined && !(isInt(doc.more) && doc.more >= 0)) c.add("more", "a whole number from 0 (how many changes are not listed)", doc.more, "Write more as how many changes are not listed, or leave it out.");
  const views = checkViews(c, doc.views);
  // Truncation: every change that would open is listed before `more` counts the rest. A change with no box on the document's views always
  // opens, so with no views every unlisted change would open: `more` above 0 is then a broken promise the document alone shows.
  if (!stored && isInt(doc.more) && doc.more > 0 && views.size === 0) c.add("more", "0 or no more when the document has no views (every unlisted change would have no box, so it would open)", doc.more, "List every change: a change with no box on a view opens, so it can never be left to more.");

  if (!Array.isArray(doc.changes)) {
    c.add("changes", "a list of changes", doc.changes, "Add a changes list, empty when nothing changed.");
    return c.problems;
  }
  const ids = new Map<string, number>();
  doc.changes.forEach((ch: unknown, i: number) => { if (isObj(ch) && isStr(ch.id) && !ids.has(ch.id)) ids.set(ch.id, i); });
  const seen = new Set<string>();
  doc.changes.forEach((ch: unknown, i: number) => {
    const f = `changes[${i}]`;
    if (!isObj(ch)) return c.add(f, "an object", ch, `Make ${f} an object with a label.`);
    closedKeys(c, f, ch, KEYS.change);
    if (!isStr(ch.label)) c.add(`${f}.label`, "a non-empty string (the address, in the item's own notation)", ch.label, "Write label as where the change is, as the item writes it.");
    if (ch.name !== undefined && !isStr(ch.name)) c.add(`${f}.name`, "a non-empty string copied from the item or the app", ch.name, "Write name as the item's own name for the thing, or leave it out.");
    for (const s of SIDES_V2) if (ch[s] !== undefined && typeof ch[s] !== "string") c.add(`${f}.${s}`, "a string (the value, in the item's own notation)", ch[s], `Write ${s} as a short string, or leave it out when the thing does not exist on that side.`);
    if (ch.mark !== undefined && !(MARKS_V2 as readonly unknown[]).includes(ch.mark)) c.add(`${f}.mark`, `one of ${quote(MARKS_V2)}`, ch.mark, ch.mark === "described" ? "described is v1: leave mark out (a change with no box is already drawn in words)." : `Set mark to ${quote(MARKS_V2)}, or leave it out to derive it.`);
    else if (ch.mark === "added" && ch.before !== undefined && ch.after === undefined) c.add(`${f}.mark`, "not added for a change with only a before value", ch.mark, "An added thing has an after value: give it after, or mark it removed.");
    else if (ch.mark === "removed" && ch.after !== undefined && ch.before === undefined) c.add(`${f}.mark`, "not removed for a change with only an after value", ch.mark, "A removed thing has a before value: give it before, or mark it added.");
    // a kind this version does not know (one from a later version of the spec) is accepted and drawn as `other`
    if (ch.kind !== undefined && !isStr(ch.kind)) c.add(`${f}.kind`, `a kind name, one of ${quote(KINDS)}`, ch.kind, `Set kind to the nearest of ${quote(KINDS)}, or leave it out (content).`);
    if (ch.error !== undefined) {
      const mark = markOf(ch);
      if (!(ERRORS_V2 as readonly unknown[]).includes(ch.error)) c.add(`${f}.error`, `one of ${quote(ERRORS_V2)}`, ch.error, "Set error to the side the app reports as an error (both when both are), or leave it out when neither is.");
      else if (mark === "removed" && ch.error !== "before") c.add(`${f}.error`, "before, on a removed change (it has no after side)", ch.error, "A removed thing has no after side to be in error: write before, or leave error out.");
      else if (mark === "added" && ch.error !== "after") c.add(`${f}.error`, "after, on an added change (it has no before side)", ch.error, "An added thing has no before side to be in error: write after, or leave error out.");
    }
    if (ch.count !== undefined && !(isInt(ch.count) && ch.count >= 1)) c.add(`${f}.count`, "a whole number from 1 (how many alike changes this one stands for)", ch.count, "Write count as how many alike changes this entry stands for, or leave it out.");
    if (ch.id !== undefined) {
      if (!isStr(ch.id)) c.add(`${f}.id`, "a non-empty string", ch.id, "Write id as a string, or leave it out.");
      else if (seen.has(ch.id)) c.add(`${f}.id`, "a unique id", ch.id, `Another change already uses ${ch.id}; give each change its own id.`);
      else seen.add(ch.id);
    }
    if (ch.causedBy !== undefined) {
      if (!isStr(ch.causedBy) || !ids.has(ch.causedBy) || ch.causedBy === ch.id) c.add(`${f}.causedBy`, "the id of another change in this document", ch.causedBy, "Name the id of the change that caused this one, or leave causedBy out.");
      else if (causeLoops(doc.changes as unknown[], i, ids)) c.add(`${f}.causedBy`, "a cause chain that ends", ch.causedBy, "Break the loop: a change cannot be caused, through other changes, by itself.");
    }
    checkBoxList(c, `${f}.boxes`, ch.boxes, views, stored);
    checkBoxList(c, `${f}.refs`, ch.refs, views, stored);
  });
  return c.problems;
}

function causeLoops(changes: unknown[], start: number, ids: Map<string, number>): boolean {
  const visited = new Set<number>();
  for (let at: number | undefined = start; at !== undefined;) {
    if (visited.has(at)) return true;
    visited.add(at);
    const ch: unknown = changes[at];
    at = isObj(ch) && isStr(ch.causedBy) ? ids.get(ch.causedBy) : undefined;
  }
  return false;
}

/**
 * Whether a change would open by the parts of the page's rule a connector can know: its error is `after`, it has no box on the document's
 * views, or its kind is `outward`. (A change whose every box the connector says looks the same opens too; a v2 document has no key for that, so it is not judged here.)
 */
export function opensWithoutPixels(ch: Obj, viewIds: ReadonlySet<string>): boolean {
  if (ch.error === "after" || ch.kind === "outward") return true;
  return !(Array.isArray(ch.boxes) && ch.boxes.some((b) => isObj(b) && isStr(b.view) && viewIds.has(b.view)));
}

const units = (doc: Obj): number => (Array.isArray(doc.changes) ? doc.changes : []).reduce((n: number, ch) => n + (isObj(ch) && isInt(ch.count) && ch.count >= 1 ? ch.count : 1), 0);
const sameChange = (a: Obj, b: Obj): boolean => ["label", "name", "kind", "before", "after", "error"].every((k) => a[k] === b[k]) && markOf(a) === markOf(b);

/**
 * The truncation rule checked against the full list, for a harness that holds both: `full` is every change, `cut` the document the connector
 * answered with `more`. Every change of `full` that would open (error `after`, no box, or `outward`) must be in `cut` (same label, name, kind, values, error and mark),
 * and `more` must count exactly the changes `cut` leaves out (a change with `count` stands for that many).
 */
export function checkListedBeforeMore(full: Obj, cut: Obj): Problem[] {
  const c = new Collector(CHANGES_FILE_V2);
  const viewIds = new Set((Array.isArray(full.views) ? full.views : []).filter(isObj).map((v) => v.id).filter(isStr));
  const listed = (Array.isArray(cut.changes) ? cut.changes : []).filter(isObj);
  // each listed change answers for one change of the full list, so two alike changes need two listed entries
  const used = new Set<number>();
  (Array.isArray(full.changes) ? full.changes : []).forEach((ch, i) => {
    if (!isObj(ch) || !opensWithoutPixels(ch, viewIds)) return;
    const at = listed.findIndex((l, k) => !used.has(k) && sameChange(l, ch));
    if (at >= 0) used.add(at);
    else c.add(`changes[${i}]`, "listed before more (it would open: its error is after, it has no box, or it is outward)", ch.label, "List every change that would open; more may count only changes that sit on a box.");
  });
  const want = units(full) - units(cut);
  const more = isInt(cut.more) ? cut.more : 0;
  if (more !== want) c.add("more", `${want} (the changes not listed)`, more, "Set more to how many changes the list leaves out.");
  return c.problems;
}
