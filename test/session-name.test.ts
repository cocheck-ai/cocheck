import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openLedger } from "../src/ledger.ts";
import { sessionName } from "../src/home-page.ts";
import { startReviewServer } from "../src/review-server.ts";

// The person names a session on the review page (owner ruling, 2026-12-14). The name is theirs alone: it stands over the host's title and the first
// request, on the review page and on the sessions list, and an empty one takes it back.

const TOKEN = "n".repeat(40);
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => { for (const c of cleanups.splice(0).reverse()) await c(); });

async function setup() {
  const home = await mkdtemp(path.join(tmpdir(), "cocheck-name-")), ledger = openLedger(home), task = ledger.openTask("claude-hook:/work?session=s1");
  const { server, port } = await startReviewServer(ledger, TOKEN, home, 0, undefined, {});
  cleanups.push(async () => { await new Promise<void>((r) => server.close(() => r())); ledger.close(); await rm(home, { recursive: true, force: true }); });
  const ask = (method: string, p: string, o: { json?: unknown; token?: string; origin?: string | null; tag?: string } = {}) => new Promise<{ status: number; text: string; etag?: string }>((resolve, reject) => {
    const origin = o.origin === undefined ? `http://127.0.0.1:${port}` : o.origin;
    const req = http.request({ hostname: "127.0.0.1", port, method, path: `${p}?t=${o.token ?? TOKEN}`, headers: { ...(o.json === undefined ? {} : { "content-type": "application/json" }), ...(origin === null ? {} : { origin }), ...(o.tag === undefined ? {} : { "if-none-match": o.tag }) } }, (res) => {
      let text = ""; res.on("data", (d) => (text += d)); res.on("end", () => resolve({ status: res.statusCode!, text, ...(res.headers.etag === undefined ? {} : { etag: res.headers.etag }) }));
    });
    req.on("error", reject); req.end(o.json === undefined ? undefined : JSON.stringify(o.json));
  });
  return { home, ledger, task, ask, name: (name: unknown, o = {}) => ask("POST", `/timeline/${task}/review/name`, { json: { name }, ...o }), model: (tag?: string) => ask("GET", `/timeline/${task}/review/model`, tag === undefined ? {} : { tag }) };
}

describe("the name a person gives a session", () => {
  it("shows on the review page and the sessions list, replaces an earlier one, and an empty one takes it back", async () => {
    const t = await setup(), before = await t.model();
    assert.equal(JSON.parse(before.text).name, undefined);
    assert.deepEqual(JSON.parse((await t.name("  Turing,\n 1936 ")).text), { name: "Turing, 1936" }, "spaces are folded");
    const after = await t.model(before.etag);
    assert.equal(after.status, 200, "an open page is told: the old tag no longer matches"); assert.equal(JSON.parse(after.text).name, "Turing, 1936");
    assert.equal((await t.model(after.etag)).status, 304);
    assert.deepEqual(sessionName(t.ledger, t.task), { name: "Turing, 1936", from: "person" });
    t.ledger.appendStopVerdict({ taskId: t.task, stopId: "s1", subject: "a.txt", fingerprint: "f".repeat(64), status: "passed", note: "", reviewer: "Dana" }); // the list shows sessions with something recorded
    await t.name("<b>Second</b>"); assert.match((await t.ask("GET", "/")).text, /&lt;b&gt;Second&lt;\/b&gt;/, "the list shows it, as text");
    assert.deepEqual(JSON.parse((await t.name("  ")).text), { name: null });
    assert.notEqual(sessionName(t.ledger, t.task).from, "person"); assert.equal(JSON.parse((await t.model()).text).name, undefined);
  });

  it("refuses a name that is no text or too long, a wrong token, another origin and an unknown task, and records nothing", async () => {
    const t = await setup();
    assert.equal((await t.name(7)).status, 400); assert.equal((await t.name("x".repeat(121))).status, 400);
    assert.equal((await t.name("x", { token: "z".repeat(40) })).status, 403); assert.equal((await t.name("x", { origin: "http://evil.example" })).status, 403);
    assert.equal((await t.ask("POST", "/timeline/999/review/name", { json: { name: "x" } })).status, 404); assert.equal((await t.ask("GET", `/timeline/${t.task}/review/name`)).status, 405);
    assert.equal(t.ledger.givenName(t.task), undefined);
    assert.equal((await t.name("x".repeat(120))).status, 200);
  });

  it("a record from before names opens and takes one; a saved name is never rewritten or deleted", async () => {
    const home = await mkdtemp(path.join(tmpdir(), "cocheck-name-old-")); cleanups.push(() => rm(home, { recursive: true, force: true }));
    const first = openLedger(home), id = first.openTask("c"); first.close();
    const file = path.join(home, "ledger.sqlite"), raw = new DatabaseSync(file); raw.exec("DROP TABLE session_names"); raw.close();
    const again = openLedger(home); assert.equal(again.givenName(id), undefined); again.nameSession(id, "Mine"); assert.equal(again.givenName(id), "Mine"); again.close();
    const db = new DatabaseSync(file);
    try { assert.throws(() => db.exec("UPDATE session_names SET name = 'x'"), /append-only/); assert.throws(() => db.exec("DELETE FROM session_names"), /append-only/); } finally { db.close(); }
  });

  it("stays with the session when an idle break gives it a new task; another session, and a client with no session, keep their own; expiry of one task takes only its names", async () => {
    const t = await setup(), next = t.ledger.openTask("claude-hook:/work?session=s1"), other = t.ledger.openTask("claude-hook:/work?session=s2"), a = t.ledger.openTask("plain"), b = t.ledger.openTask("plain");
    await t.name("Q4 model"); t.ledger.nameSession(a, "A");
    assert.deepEqual([t.task, next, other, a, b].map((id) => t.ledger.givenName(id)), ["Q4 model", "Q4 model", undefined, "A", undefined]);
    t.ledger.nameSession(next, "Q4 model, v2"); assert.equal(t.ledger.givenName(t.task), "Q4 model, v2", "one name for the session, the latest");
    // an older build blanks its values and leaves the name behind: an expired task still gives none
    const db = new DatabaseSync(path.join(t.home, "ledger.sqlite")); try { db.prepare("INSERT INTO task_closures (task_id, kind, ts) VALUES (?, 'expired', ?)").run(next, new Date(Date.now() - 40 * 86_400_000).toISOString()); db.prepare("INSERT INTO values_expired (task_id, ts) VALUES (?, ?)").run(next, new Date().toISOString()); } finally { db.close(); }
    assert.equal(t.ledger.givenName(next), "Q4 model"); assert.equal(t.ledger.givenName(t.task), "Q4 model");
  });

  it("a name with nothing to see in it is no name", async () => {
    const t = await setup();
    for (const blank of ["\u200b", " \u200d\u2060 ", "\ufe0f"]) assert.deepEqual(JSON.parse((await t.name(blank)).text), { name: null }, JSON.stringify(blank));
    assert.deepEqual(JSON.parse((await t.name("\u{1F468}\u200d\u{1F469}")).text), { name: "\u{1F468}\u200d\u{1F469}" }, "an emoji keeps its joiner");
  });
});
