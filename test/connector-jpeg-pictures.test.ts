import assert from "node:assert/strict";
import http from "node:http";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { cp, mkdir, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { gradeLevel } from "../src/connector/conformance.ts";
import { freezeChanges, readFrozen, readPicture } from "../src/connector/frozen.ts";
import { handleHook, type HookPayload } from "../src/hook-adapter.ts";
import { openLedger } from "../src/ledger.ts";
import { startReviewServer } from "../src/review-server.ts";
import { memoryKeyProvider, setKeyProvider, sha256Hex } from "../src/seal.ts";
import { cropPng, cropPngPath, decodePng } from "../src/timeline/render/png-crop.ts";
import { encodePng } from "./fixtures/png-encode.ts";
import { workbookClaims } from "./helpers/claims.ts";
import { runCleanups } from "./helpers/cleanups.ts";
import { decode, EOI, flatJpeg, jpeg, jpegParts, PROGRESSIVE, segment, sof, SOI } from "./helpers/jpeg-writer.ts";
import { png } from "./helpers/png-writer.ts";
import { makeRig } from "./hook-corpus.ts";

// A connector may send an `image` picture as a JPEG. Kept as sent (never compressed again), without anything that does not draw it; served as image/jpeg;
// an area marked on it is cut from its dots into a PNG. Must not happen: text in a picture file reaching the store, a damaged or mislabelled file shown,
// the connector test passing or faulting a box over a difference that is only JPEG compression.
const TOKEN = "t".repeat(40);
const SECRET = ["ghp_Zx8K", "q2Lm9Nw4Rt7Yp1Vb6Cd3Fg5Hj0As2De4"].join("");
const CONNECTOR = path.join(import.meta.dirname, "fixtures", "connector-toy-image");
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => { await runCleanups(cleanups); setKeyProvider(null); });

type Paint = (x: number, y: number) => [number, number, number];
const blob: Paint = (x, y) => (x > 12 && x < 40 && y > 10 && y < 30 ? [200, 40, 30] : [235, 240, 250 - (x % 60)]);
const url = (b: Buffer, type = "jpeg"): string => `data:image/${type};base64,${b.toString("base64")}`;

/** Freezes an answer whose one picture has this src. */
async function freeze(src: string): Promise<{ picture: Record<string, unknown>; caveats: string[]; stored?: Buffer; files: string[] }> {
  setKeyProvider(memoryKeyProvider());
  const home = mkdtempSync(path.join(tmpdir(), "cocheck-"));
  const r = await freezeChanges(home, 7, { spec: "cocheck.changes/1", changes: [], pictures: [{ id: "p", side: "after", type: "image", src }] });
  const doc = (await readFrozen(home, 7, r.sha256)) as { pictures: Array<Record<string, unknown>>; caveats?: string[] };
  const sha = /^cpic\/([0-9a-f]{64})$/.exec(String(doc.pictures[0]!.src))?.[1];
  const files = await readdir(path.join(home, "tasks", "7", "pictures")).catch(() => []);
  return { picture: doc.pictures[0]!, caveats: doc.caveats ?? [], files, ...(sha === undefined ? {} : { stored: await readPicture(home, 7, sha) }) };
}

describe("a JPEG picture is kept as it was sent, with only what draws it", () => {
  it("a baseline and a progressive one are stored under the hash of the kept bytes, sized, and decode to the dots that were sent", async () => {
    for (const bytes of [jpeg(61, 43, blob), PROGRESSIVE]) {
      const f = await freeze(url(bytes)), sent = decode(bytes);
      assert.ok(f.stored, JSON.stringify(f.caveats));
      assert.equal(f.picture.src, `cpic/${sha256Hex(f.stored)}`);
      assert.deepEqual([f.picture.width, f.picture.height], [sent.width, sent.height]);
      assert.deepEqual(decode(f.stored), sent);
      assert.ok((await freeze(url(f.stored))).stored!.equals(f.stored), "a kept picture sent again is kept byte for byte");
    }
  });

  it("a secret in any place that does not draw is not stored, and the dots stay the same", async () => {
    const p = jpegParts(61, 43, blob), text = Buffer.from(SECRET, "latin1"), sent = decode(jpeg(61, 43, blob));
    const unusedTable = Buffer.concat([Buffer.from([3]), Buffer.alloc(64, 1)]);
    text.copy(unusedTable, 1);
    const hiding: Record<string, Buffer[]> = {
      ...Object.fromEntries(Array.from({ length: 16 }, (_, n) => [`APP${n}`, [SOI, segment(0xe0 + n, text), p.dqt, p.sof, p.dht, p.scan, EOI]])),
      "EXIF": [SOI, segment(0xe1, Buffer.concat([Buffer.from("Exif\0\0MM\0*", "latin1"), text])), p.dqt, p.sof, p.dht, p.scan, EOI],
      "XMP": [SOI, segment(0xe1, Buffer.concat([Buffer.from("http://ns.adobe.com/xap/1.0/\0", "latin1"), text])), p.dqt, p.sof, p.dht, p.scan, EOI],
      "ICC": [SOI, segment(0xe2, Buffer.concat([Buffer.from("ICC_PROFILE\0\x01\x01", "latin1"), text])), p.dqt, p.sof, p.dht, p.scan, EOI],
      "JFIF thumbnail": [SOI, segment(0xe0, Buffer.concat([Buffer.from("JFIF\0\x01\x01\0\0\x01\0\x01\x0e\x01", "latin1"), text, Buffer.alloc(2)])), p.dqt, p.sof, p.dht, p.scan, EOI],
      "Adobe tail": [SOI, segment(0xee, Buffer.concat([Buffer.from("Adobe\0\x64\0\0\0\0\x01", "latin1"), text])), p.dqt, p.sof, p.dht, p.scan, EOI],
      "COM": [SOI, p.dqt, p.sof, p.dht, segment(0xfe, text), p.scan, EOI],
      "reserved segment": [SOI, segment(0xf3, text), p.dqt, p.sof, p.dht, p.scan, EOI],
      "quantization table no scan uses": [SOI, segment(0xdb, unusedTable), p.dqt, p.sof, p.dht, p.scan, EOI],
      "after the last coded block": [SOI, p.dqt, p.sof, p.dht, p.scan, text, EOI],
      "after the end marker": [SOI, p.dqt, p.sof, p.dht, p.scan, EOI, text],
    };
    for (const [where, parts] of Object.entries(hiding)) {
      const bytes = Buffer.concat(parts);
      assert.ok(bytes.includes(text), where);
      const f = await freeze(url(bytes));
      assert.ok(f.stored, `${where}: ${f.caveats.join()}`);
      assert.ok(!f.stored.includes(text), `${where}: the secret is stored`);
      assert.deepEqual(decode(f.stored), sent, `${where}: the dots changed`);
    }
  });

  it("a secret between two scans of a progressive picture, as a comment or as loose bytes, is not stored", async () => {
    const text = Buffer.from(SECRET, "latin1"), second = PROGRESSIVE.indexOf(Buffer.from([0xff, 0xc4]), PROGRESSIVE.indexOf(Buffer.from([0xff, 0xda])));
    assert.ok(second > 0);
    for (const put of [segment(0xfe, text), text]) {
      const f = await freeze(url(Buffer.concat([PROGRESSIVE.subarray(0, second), put, PROGRESSIVE.subarray(second)])));
      assert.ok(f.stored && !f.stored.includes(text));
      assert.deepEqual(decode(f.stored), decode(PROGRESSIVE));
    }
  });

  it("a secret in the steps of coefficients that are zero everywhere is not stored", async () => {
    const flat = jpegParts(16, 16, () => [90, 90, 90]), dqt = Buffer.from(flat.dqt);
    dqt.write(SECRET, 10, "latin1");
    const bytes = Buffer.concat([SOI, dqt, flat.sof, flat.dht, flat.scan, EOI]);
    const f = await freeze(url(bytes));
    assert.ok(f.stored && !f.stored.includes(Buffer.from(SECRET, "latin1")));
    assert.deepEqual(decode(f.stored), decode(bytes));
  });

  it("how colour is read is kept: an Adobe or JFIF segment is written new, ids R G B still mean red, green, blue", async () => {
    const p = jpegParts(16, 16, blob), app = (t: number) => segment(0xee, Buffer.from(`Adobe\0\x65\x80\0\0\0${String.fromCharCode(t)}`, "latin1"));
    const rgbIds = Buffer.from(p.sof), rgbScan = Buffer.from(p.scan);
    [..."RGB"].forEach((c, i) => { rgbIds[10 + i * 3] = c.charCodeAt(0); rgbScan[5 + i * 2] = c.charCodeAt(0); });
    const plain = decode(jpeg(16, 16, blob));
    for (const [bytes, same] of [
      [Buffer.concat([SOI, app(0), p.dqt, p.sof, p.dht, p.scan, EOI]), false],
      [Buffer.concat([SOI, app(1), p.dqt, p.sof, p.dht, p.scan, EOI]), true],
      [Buffer.concat([SOI, p.dqt, rgbIds, p.dht, rgbScan, EOI]), false],
    ] as const) {
      const f = await freeze(url(bytes));
      assert.ok(f.stored, f.caveats.join());
      assert.deepEqual(decode(f.stored), decode(bytes));
      assert.equal(decode(f.stored).rgb.equals(plain.rgb), same);
    }
  });
});

describe("a JPEG that is damaged, cut off, mislabelled or of another kind is dropped with a caveat", () => {
  const whole = jpeg(61, 43, blob), p = jpegParts(61, 43, blob), three = [[1, 0x11, 0], [2, 0x11, 0], [3, 0x11, 0]];
  const withSof = (s: Buffer): Buffer => Buffer.concat([SOI, p.dqt, s, p.dht, p.scan, EOI]);
  const bad: Record<string, string> = {
    "a PNG labelled JPEG": url(png(8, 8, blob)),
    "a JPEG labelled PNG": url(whole, "png"),
    "image/jpg, which is not a type": url(whole, "jpg"),
    "cut in the coded data": url(whole.subarray(0, whole.length - 60)),
    "cut in the coded data, with an end marker put back": url(Buffer.concat([whole.subarray(0, whole.length - 60), EOI])),
    "no end marker": url(whole.subarray(0, whole.length - 2)),
    "no scan": url(Buffer.concat([SOI, p.dqt, p.sof, p.dht, EOI])),
    "no quantization table": url(Buffer.concat([SOI, p.sof, p.dht, p.scan, EOI])),
    "no Huffman tables": url(Buffer.concat([SOI, p.dqt, p.sof, p.scan, EOI])),
    "two frames": url(Buffer.concat([SOI, p.dqt, p.sof, p.sof, p.dht, p.scan, EOI])),
    "the same scan twice": url(Buffer.concat([SOI, p.dqt, p.sof, p.dht, p.scan, p.scan, EOI])),
    "a segment longer than the file": url(Buffer.concat([SOI, Buffer.from([0xff, 0xe1, 0xff, 0xff]), whole.subarray(2)])),
    "loose bytes between segments": url(Buffer.concat([SOI, p.dqt, Buffer.from("x"), p.sof, p.dht, p.scan, EOI])),
    "no width": url(withSof(sof(0xc0, 0, 43, three))),
    "a side past the limit": url(withSof(sof(0xc0, 40_000, 43, three))),
    "a taller frame than the data fills": url(withSof(sof(0xc0, 61, 430, three))),
    "12-bit": url(withSof(sof(0xc1, 61, 43, three, 12))),
    "lossless": url(withSof(sof(0xc3, 61, 43, three))),
    "arithmetic coded": url(withSof(sof(0xc9, 61, 43, three))),
    "CMYK": url(withSof(sof(0xc0, 61, 43, [...three, [4, 0x11, 0]]))),
  };
  for (const [what, src] of Object.entries(bad)) {
    it(what, async () => {
      const f = await freeze(src);
      assert.equal(f.picture.src, undefined);
      assert.deepEqual(f.caveats, ["Picture \"p\" was not a PNG or JPEG, so it is not shown."]);
      assert.deepEqual(f.files, [], "nothing is stored");
    });
  }
});

describe("the review server shows a JPEG picture and cuts marked areas from it", () => {
  async function session(after: Buffer) {
    setKeyProvider(memoryKeyProvider());
    const r = await makeRig();
    cleanups.push(() => r.cleanup());
    await mkdir(path.join(r.home, "connectors"), { recursive: true });
    await cp(CONNECTOR, path.join(r.home, "connectors", "toy-image"), { recursive: true });
    const file = path.join(r.folder, "picture.toy"), state = (b: Buffer) => JSON.stringify({ picHex: Buffer.from(url(b)).toString("hex") });
    await writeFile(file, state(jpeg(64, 48, () => [255, 255, 255])));
    let clock = 1_700_000_000_000;
    const base = { session_id: "jpeg-session", cwd: r.folder, transcript_path: "/x/t.jsonl", permission_mode: "default" };
    const send = (p: object) => handleHook({ ...base, ...p } as unknown as HookPayload, { host: "claude", home: r.home, claimed: workbookClaims, folder: r.folder, now: () => (clock += 1000) });
    const tool = { tool_name: "Bash", tool_use_id: "call_1", tool_input: { command: "python3 edit.py", description: "edit" } };
    await send({ hook_event_name: "UserPromptSubmit", prompt: "edit the picture" });
    await send({ hook_event_name: "PreToolUse", ...tool });
    await writeFile(file, state(after));
    await send({ hook_event_name: "PostToolUse", ...tool, tool_response: { stdout: "ok" } });
    const ledger = openLedger(r.home);
    const { server, port } = await startReviewServer(ledger, TOKEN, r.home, 0, undefined, { previewRenderer: async () => null, quickLook: false });
    cleanups.push(async () => { await new Promise<void>((res) => server.close(() => res())); ledger.close(); });
    const ask = (p: string, json?: unknown): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }> => new Promise((resolve, reject) => {
      const host = `127.0.0.1:${port}`;
      const rq = http.request({ hostname: "127.0.0.1", port, path: `${p}?t=${TOKEN}`, method: json === undefined ? "GET" : "POST", headers: { host, origin: `http://${host}`, ...(json === undefined ? {} : { "content-type": "application/json" }) } }, (res) => {
        const chunks: Buffer[] = []; res.on("data", (c: Buffer) => chunks.push(c)); res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
      });
      rq.on("error", reject); rq.end(json === undefined ? undefined : JSON.stringify(json));
    });
    const task = ledger.allTaskIds()[0]!;
    const timeline = JSON.parse((await ask(`/timeline/${task}`)).body.toString()) as { unplaced: Array<{ id: string }>; requests: Array<{ runs: Array<{ calls: Array<{ changes: Array<{ id: string }> }> }> }> };
    const change = [...timeline.unplaced, ...timeline.requests.flatMap((q) => q.runs.flatMap((x) => x.calls.flatMap((c) => c.changes)))][0]!.id;
    let doc: { pending?: boolean; views: Array<{ after: string }> };
    for (const until = Date.now() + 15_000; ;) {
      doc = JSON.parse((await ask(`/timeline/${task}/view/${encodeURIComponent(change)}`)).body.toString());
      if (doc.pending !== true || Date.now() > until) break;
      await new Promise((res) => setTimeout(res, 50));
    }
    const cpic = /^cpic\/([0-9a-f]{64})$/.exec(doc.views[0]!.after)?.[1];
    const mark = async (shape: object) => {
      const got = await ask(`/timeline/${task}/review/region`, { change, side: "after", kind: "picture", page: null, cpic, ...shape });
      const body = JSON.parse(got.body.toString()) as { id: number; error?: string };
      return { status: got.status, error: body.error, cut: got.status === 200 ? readFileSync(path.join(r.home, "tasks", String(task), "regions", `${body.id}.png`)) : undefined };
    };
    return { ask, task, cpic, mark };
  }

  it("served as image/jpeg under nosniff; a box and a lasso are cut from its dots, dimmed and outlined exactly as a PNG of the same dots", async () => {
    const s = await session(jpeg(64, 48, blob));
    assert.ok(s.cpic);
    const got = await s.ask(`/timeline/${s.task}/cpic/${s.cpic}`);
    assert.equal(got.status, 200);
    assert.equal(got.headers["content-type"], "image/jpeg");
    assert.equal(got.headers["x-content-type-options"], "nosniff");
    const dots = decode(got.body), twin = encodePng({ width: 64, height: 48, colorType: 2, raw: dots.rgb });
    const box = await s.mark({ rect: [0.25, 0.25, 0.5, 0.5] });
    assert.equal(box.status, 200, String(box.error));
    assert.deepEqual(decodePng(box.cut!), decodePng((cropPng(twin, 16, 12, 32, 24) as { png: Buffer }).png));
    const points: Array<[number, number]> = [[0.125, 0.125], [0.875, 0.25], [0.5, 0.875]];
    const lasso = await s.mark({ shape: { type: "lasso", points } });
    assert.equal(lasso.status, 200, String(lasso.error));
    assert.deepEqual(decodePng(lasso.cut!), decodePng((cropPngPath(twin, 8, 6, 48, 36, points.map(([x, y]) => [x * 64, y * 48])) as { png: Buffer }).png));
  });

  it("a JPEG of more dots than CoCheck decodes is shown, and marking an area on it is refused in words", async () => {
    const s = await session(flatJpeg(8000, 8000));
    assert.equal((await s.ask(`/timeline/${s.task}/cpic/${s.cpic}`)).status, 200);
    const got = await s.mark({ rect: [0.25, 0.25, 0.5, 0.5] });
    assert.equal(got.status, 422);
    assert.match(got.error!, /too large/);
  });
});

describe("the connector test's pixel check on JPEG pictures", () => {
  const W = 96, H = 64, base: Paint = (x, y) => ((x >> 2) % 3 === 0 && y % 11 < 6 ? [40, 50, 70] : [240, 244, 250]);
  /** `base` with a red block whose left edge is at x = 50, in the same coded blocks as the dots just left of it. */
  const edited: Paint = (x, y) => (x >= 50 && x < 70 && y >= 20 && y < 40 ? [192, 0, 0] : base(x, y));
  const grade = (before: string, after: string, rect: object, looksSame = false, dir = ".") => {
    const pic = (side: string, src: string) => ({ id: side, side, type: "image", src, width: W, height: H });
    const box = (picture: string) => ({ picture, rect, ...(looksSame ? { looksSame: true } : {}) });
    const doc = { spec: "cocheck.changes/1", pictures: [pic("before", before), pic("after", after)], changes: [{ id: "c", mark: "changed", label: "x", before: "a", after: "b", boxes: [box("before"), box("after")] }] };
    return gradeLevel([doc, doc], { level: 3, beforeText: "", afterText: "", dir });
  };
  const a = url(jpeg(W, H, base)), b = url(jpeg(W, H, edited));
  const FAR = { x: 0, y: 0, w: 40, h: 16 }, BESIDE = { x: 30, y: 20, w: 20, h: 20 }, ON = { x: 48, y: 18, w: 24, h: 24 };

  it("identical dots: the PNG verdicts (looksSame holds, a box that claims a change is demoted)", () => {
    assert.deepEqual(grade(a, b, FAR, true), { passed: 3, failures: [], warnings: [], reached: 3 });
    const r = grade(a, b, FAR);
    assert.equal(r.passed, 2);
    assert.match(r.failures.join(), /identical/);
  });
  it("clearly different dots: the PNG verdicts (looksSame is a fault, a change passes)", () => {
    assert.match(grade(a, b, ON, true).failures.join(), /looksSame is true but/);
    assert.deepEqual(grade(a, b, ON), { passed: 3, failures: [], warnings: [], reached: 3 });
  });
  it("dots that differ only by compression: no fault, and a warning that the check could not decide", () => {
    for (const looksSame of [true, false]) {
      const r = grade(a, b, BESIDE, looksSame);
      assert.deepEqual(r.failures, []);
      assert.equal(r.warnings.length, 2);
      assert.match(r.warnings[0]!, /could not decide/);
    }
  });
  it("a JPEG that cannot be read: a warning that the check did not run, not a fault", () => {
    for (const looksSame of [true, false]) {
      const r = grade(a, url(jpeg(W, H, edited).subarray(0, 900)), ON, looksSame);
      assert.deepEqual(r.failures, []);
      assert.match(r.warnings.join(), /no pixel check, a JPEG picture could not be read/);
    }
  });
  it("a JPEG file beside the connector is read like a PNG file", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "cocheck-"));
    writeFileSync(path.join(dir, "a.jpg"), jpeg(W, H, base));
    writeFileSync(path.join(dir, "b.jpg"), jpeg(W, H, edited));
    assert.deepEqual(grade("a.jpg", "b.jpg", FAR, true, dir).failures, []);
    assert.match(grade("a.jpg", "b.jpg", ON, true, dir).failures.join(), /looksSame is true but/);
  });
});
