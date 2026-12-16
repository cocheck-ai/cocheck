// The document the page gets for a connector row, plus `source` saying who drew it.
//   frozen answer     -> the document sealed at capture, as cocheck.changes/2 (ServedV2 below; a v1 answer is converted on load)
//   export connector  -> CoCheck's text renderer over the stored before and after text (source by "cocheck", name the connector id)
//   unavailable       -> an empty level-1 list whose caveat says why
//   unreadable/invalid frozen list -> an empty v2 list with status `failed`, the why as its caveat
// A frozen list is served as cocheck.changes/2 (a v1 list converted through v1ToV2) with the core's open rule (ServedV2).
import type { V1Doc, V1Source } from "../timeline/render/view-v1.ts";
import { checkChanges, CHANGES_SPEC } from "./changes-v1.ts";
import { checkChangesV2, CHANGES_SPEC_V2 } from "./changes-v2.ts";
import type { DiffChange, DiffObject } from "./diff-object.ts";
import { exportDocOf } from "./export-view.ts";
import { pictureSize } from "./frozen.ts";
import { openRule, type StepSplit, type ViewSizes, type ViewText } from "./open-rule.ts";
import { v1ToV2, type V1Highlight, type V1Hover } from "./v1-to-v2.ts";
import { redactSecrets } from "../secret-scan.ts";

export interface RowDocInputs {
  /** The stored states of an export row (null: that side does not exist). */
  before: Buffer | null;
  after: Buffer | null;
  readFrozen: (ref: string) => Promise<unknown>;
  /** A picture's PNG or JPEG bytes from its src in the frozen list (undefined: not readable). Without it no picture size is known and no box on a picture counts. */
  readPicture?: (src: string) => Promise<Buffer | undefined>;
}

/**
 * A connector row's frozen change list as the page and any harness read it: the `cocheck.changes/2` document (a v1 list converted through
 * v1ToV2), its values masked by the secret scan, plus what the core adds: `source`, `hover` (the words a v1 list carried, by change index, for
 * the box callout's tooltip only), `highlights` (the changed words a v1 box marked inside its rect, by change index), `viewSizes` (each picture's size), `viewText` (the stored states' lines for a view side that is text),
 * and `split`, the page's open rule (src/connector/open-rule.ts).
 */
export interface ServedV2 {
  spec: typeof CHANGES_SPEC_V2;
  changes: Array<Record<string, unknown>>;
  views?: Array<Record<string, unknown>>;
  more?: number;
  notCompared?: Array<string | { name: string; detail?: string }>;
  status?: Record<string, unknown>;
  drawnBy?: string;
  source: { name: string; nothingChanged?: true };
  hover: Record<number, V1Hover>;
  highlights?: Record<number, V1Highlight[]>;
  viewSizes: ViewSizes;
  viewText?: ViewText;
  split: StepSplit;
  pending?: true;
  readLater?: true;
  caveats?: string[];
}
export type RowDoc = V1Doc | ServedV2;

/** A stored state past this many lines or bytes is not given to a text view. */
const MAX_TEXT_LINES = 3000, MAX_TEXT_BYTES = 512 * 1024;

/** A frozen list and its pictures never change under one ref, so the picture sizes read for it are kept for the next request (a few lists only). */
const SIZE_CACHE_SIZE = 32;
const sizeCache = new Map<string, ViewSizes>();
async function sizesOf(ref: string, doc: Record<string, unknown>, read: (src: string) => Promise<Buffer | undefined>): Promise<ViewSizes> {
  const kept = sizeCache.get(ref);
  if (kept !== undefined) return kept;
  const sizes: ViewSizes = {};
  let complete = true;
  for (const v of Array.isArray(doc.views) ? (doc.views as Array<Record<string, unknown>>) : []) {
    for (const s of ["before", "after"] as const) {
      const src = v[s];
      if (typeof src !== "string" || !/^cpic\//.test(src) || typeof v.id !== "string") continue;
      const bytes = await read(src).catch(() => undefined);
      const size = bytes === undefined ? undefined : pictureSize(bytes);
      if (size === undefined) { complete = false; continue; }
      (sizes[v.id] ??= {})[s] = size;
    }
  }
  // only an answer with every picture read is kept: an unreadable one is asked again next time
  if (complete) {
    if (sizeCache.size >= SIZE_CACHE_SIZE) sizeCache.delete(sizeCache.keys().next().value!);
    sizeCache.set(ref, sizes);
  }
  return sizes;
}

const mask = (v: unknown): unknown => (typeof v === "string" ? redactSecrets(v) : v);
/** Every string in a value masked, at any depth (a connector's own x- data may be drawn or read anywhere). */
const maskDeep = (v: unknown): unknown => typeof v === "string" ? redactSecrets(v) : Array.isArray(v) ? v.map(maskDeep)
  : v !== null && typeof v === "object" ? Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, maskDeep(x)])) : v;
/** An object's x- keys masked at any depth, and its listed keys masked when they are strings. */
const maskKeys = (o: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> => {
  const out = { ...o };
  for (const k of Object.keys(out)) if (k.startsWith("x-")) out[k] = maskDeep(out[k]);
  for (const k of keys) if (typeof out[k] === "string") out[k] = mask(out[k]);
  return out;
};
/**
 * Every string the page draws or a reader of the served list may show, with every secret the core's scan finds masked (the freeze already
 * scrubbed them; this holds for any source): chip values, view labels (tab names, picture alt text), drawnBy,
 * notCompared, the status evidence, x- keys at every level, and the hover words. Ids, view sides (picture paths) and kinds are left as they are.
 */
function maskChips(doc: Record<string, unknown>, hover: Record<number, V1Hover>): { doc: Record<string, unknown>; hover: Record<number, V1Hover> } {
  const boxes = (v: unknown): unknown => (Array.isArray(v) ? v.map((b) => (b !== null && typeof b === "object" && !Array.isArray(b) ? maskKeys(b as Record<string, unknown>, []) : b)) : v);
  const changes = (Array.isArray(doc.changes) ? doc.changes : []).map((c: unknown) => {
    if (c === null || typeof c !== "object" || Array.isArray(c)) return c;
    const out = maskKeys(c as Record<string, unknown>, ["label", "name", "before", "after"]);
    if (out.boxes !== undefined) out.boxes = boxes(out.boxes);
    if (out.refs !== undefined) out.refs = boxes(out.refs);
    return out;
  });
  const top = maskKeys(doc, ["drawnBy"]);
  if (Array.isArray(top.views)) top.views = top.views.map((v: unknown) => (v !== null && typeof v === "object" && !Array.isArray(v) ? maskKeys(v as Record<string, unknown>, ["label"]) : v));
  if (Array.isArray(top.notCompared)) top.notCompared = top.notCompared.map(maskDeep);
  if (Array.isArray(top.caveats)) top.caveats = top.caveats.map(mask);
  if (top.status !== null && typeof top.status === "object" && !Array.isArray(top.status)) top.status = maskKeys(top.status as Record<string, unknown>, ["evidence"]);
  const masked: Record<number, V1Hover> = {};
  for (const [i, h] of Object.entries(hover)) {
    masked[Number(i)] = {
      ...(h.text === undefined ? {} : { text: redactSecrets(h.text) }),
      ...(h.lines === undefined ? {} : { lines: h.lines.map(redactSecrets) }),
      ...(h.detail === undefined ? {} : { detail: { ...(h.detail.before === undefined ? {} : { before: redactSecrets(h.detail.before) }), ...(h.detail.after === undefined ? {} : { after: redactSecrets(h.detail.after) }) } }),
    };
  }
  return { doc: { ...top, changes }, hover: masked };
}

/** Where a v1 text picture with no src (v1: CoCheck draws that side's stored state) points in v2: the row's stored state, read by textOf. */
export const STATE_TEXT_SRC = { before: "state/before.txt", after: "state/after.txt" } as const;
function withStateText(v1: Record<string, unknown>): Record<string, unknown> {
  if (!Array.isArray(v1.pictures)) return v1;
  const pictures = (v1.pictures as unknown[]).map((p) => {
    const q = p as Record<string, unknown> | null;
    return q !== null && typeof q === "object" && q.type === "text" && q.src === undefined && (q.side === "before" || q.side === "after") ? { ...q, src: STATE_TEXT_SRC[q.side] } : p;
  });
  return { ...v1, pictures };
}

/** A frozen list as v2: a v1 list converted, a v2 list as stored; undefined when it is not a valid change document. */
function asV2(frozen: unknown): { doc: Record<string, unknown>; hover: Record<number, V1Hover>; highlights?: Record<number, V1Highlight[]>; looksSame?: string[] } | undefined {
  const spec = (frozen as { spec?: unknown } | null)?.spec;
  if (spec === CHANGES_SPEC) {
    if (checkChanges(frozen).length > 0) return undefined;
    const { doc, hover, highlights, looksSame } = v1ToV2(withStateText(frozen as Record<string, unknown>));
    return { doc, hover, looksSame, ...(Object.keys(highlights).length === 0 ? {} : { highlights }) };
  }
  if (spec === CHANGES_SPEC_V2) return checkChangesV2(frozen, { stored: true }).length > 0 ? undefined : { doc: frozen as Record<string, unknown>, hover: {} };
  return undefined;
}

/** The stored state's lines for each view side that is text (not a picture CoCheck holds), from the row's own stored states. */
function textOf(doc: Record<string, unknown>, io: RowDocInputs): ServedV2["viewText"] {
  const out: NonNullable<ServedV2["viewText"]> = {};
  const linesOf = (b: Buffer | null): string[] | undefined => {
    if (b === null || b.length > MAX_TEXT_BYTES) return undefined;
    const lines = b.toString("utf8").split(/\r\n|\n|\r/);
    if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
    return lines.length <= MAX_TEXT_LINES ? lines : undefined;
  };
  for (const v of Array.isArray(doc.views) ? (doc.views as Array<Record<string, unknown>>) : []) {
    if (typeof v.id !== "string") continue;
    for (const s of ["before", "after"] as const) {
      if (typeof v[s] !== "string" || /^(cpic\/|data:)/.test(v[s] as string)) continue;
      const lines = linesOf(s === "before" ? io.before : io.after);
      if (lines !== undefined) (out[v.id] ??= {})[s] = lines;
    }
  }
  return Object.keys(out).length === 0 ? undefined : out;
}

export async function connectorRowDoc(d: DiffObject, io: RowDocInputs): Promise<RowDoc> {
  const doc = await rowDocOf(d, io);
  // A list read later than its step carries the mark to the page (failed and pending notes say their own words).
  return d.readLater === true && d.unavailable === undefined ? ({ ...doc, readLater: true } as RowDoc) : doc;
}

async function rowDocOf(d: DiffObject, io: RowDocInputs): Promise<RowDoc> {
  const source = (level: 1 | 2 | 3): V1Source => ({ by: "connector", name: d.connector, level });
  const note = (why: string): V1Doc => ({ spec: CHANGES_SPEC, level: 1, source: source(1), changes: [], pictures: [], caveats: [why] }) as unknown as V1Doc;
  // A kept list that cannot be read or is not a valid document draws as a failure (the status band, the why in the Details panel), never as nothing changed.
  const failedList = (why: string): ServedV2 => {
    const empty = { spec: CHANGES_SPEC_V2 as typeof CHANGES_SPEC_V2, changes: [] as Array<Record<string, unknown>> };
    return { ...empty, status: { kind: "failed" }, source: { name: d.connector }, hover: {}, viewSizes: {}, split: openRule(empty), caveats: [why] };
  };
  // A row still being read is a level-1 note marked pending, so the page shows "reading the change list" and asks again.
  if (d.unavailable !== undefined && d.pending === true) return { ...note(d.unavailable), pending: true } as unknown as V1Doc;
  // A row the review process could not read is a note marked failed: the page says "No change list: <why>", never "Nothing changed".
  if (d.unavailable !== undefined && d.failed === true) return { ...note(d.unavailable), caveats: [d.unavailable, ...d.caveats], failed: true } as unknown as V1Doc;
  if (d.unavailable !== undefined) return note(d.unavailable);
  try {
    if (d.served?.kind === "export") return exportDocOf(d.connector, d.subject, io.before === null ? null : io.before.toString("utf8"), io.after === null ? null : io.after.toString("utf8"));
    if (d.served?.kind === "export-text") return exportDocOf(d.connector, d.subject, d.served.before, d.served.after);
    if (d.served?.kind === "frozen") {
      const frozen = await io.readFrozen(d.served.ref);
      const v2 = asV2(frozen);
      if (v2 === undefined) return failedList("the change list kept for this step is not a valid change document");
      // The nothing-changed opt-in recorded at capture rides on the envelope; a document frozen without it (from before the opt-in existed, or a connector that did not opt in) never gets the line
      const held = (frozen as { source?: { nothingChanged?: unknown } }).source?.nothingChanged === true;
      const { doc, hover } = maskChips(v2.doc, v2.hover);
      const envelope = { source: { name: d.connector, ...(held ? { nothingChanged: true as const } : {}) }, hover, ...(v2.highlights === undefined ? {} : { highlights: v2.highlights }) };
      const viewText = textOf(doc, io);
      // An "ask again" answer is shown while CoCheck waits: pending (the page keeps asking), with the loader's waiting line.
      if (d.pending === true) return { ...doc, ...envelope, viewSizes: {}, ...(viewText === undefined ? {} : { viewText }), split: openRule(doc, undefined, {}, viewText), pending: true, caveats: d.caveats.map(redactSecrets) } as unknown as ServedV2;
      const sizes = io.readPicture === undefined ? {} : await sizesOf(d.served.ref, doc, io.readPicture);
      const split = openRule(doc, new Set(v2.looksSame), sizes, viewText);
      return { ...doc, ...envelope, viewSizes: sizes, ...(viewText === undefined ? {} : { viewText }), split } as unknown as ServedV2;
    }
  } catch {
    return failedList("the change list kept for this step could not be read");
  }
  return note("no change list was kept for this step");
}

/** The rail reads a row's `DiffObject.changes`: this is what it sees of a cocheck.changes/1 document, one derived change per document change, in words. */
export function docToChanges(doc: { changes?: unknown }): DiffChange[] {
  return (Array.isArray(doc.changes) ? doc.changes : []).map((c: Record<string, unknown>) => ({
    kind: String(c.mark),
    anchors: [{ label: String(c.label) }],
    confidence: "derived" as const,
    ...(typeof c.before === "string" ? { before: { type: "text" as const, value: c.before } } : {}),
    ...(typeof c.after === "string" ? { after: { type: "text" as const, value: c.after } } : {}),
    ...(typeof c.text === "string" ? { note: c.text } : {}),
  }));
}
