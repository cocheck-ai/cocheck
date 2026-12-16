import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { lineOf } from "../src/timeline/describe.ts";
import { readRecord, wordsOfRun } from "../src/timeline/runs.ts";

/**
 * A call's line is never taken from what the agent said around it: that is about the work so far or still to come, not about the call
 * (owner ruling, 2026-12-14). Fixture: recorded, task 12, helper a41b2fceba0cccd41's first two calls (ToolSearch, then Bash on the same words).
 */
const ops = JSON.parse(readFileSync(path.join(import.meta.dirname, "fixtures/recorded-tool-calls/first-tool-calls.json"), "utf8"));
const calls = [...readRecord(ops, []).calls.values()];
const said = (text: string) => lineOf({ tool: "Bash", description: "List the files", command: "ls", narration: { source: "agent", label: "x", text }, closedBy: "post" } as any);

describe("the agent's words around a call", () => {
  it("the two recorded calls never show a line without a letter or digit", () => {
    assert.equal(calls.length, 2);
    for (const c of calls) {
      const l = lineOf(c as any);
      assert.match(l.text, /[\p{L}\p{N}]/u, `line ${JSON.stringify(l)}`);
    }
  });
  it("what the agent said is never the line: the call's description speaks, whatever the words", () => {
    for (const t of ["EXECUTE. Go", "Plan: split the file.", "Content holds up: every quote matches. Fixing a table.", "Done.", "", ".", "...", "-", "  \n "]) {
      const l = said(t);
      assert.deepEqual([l.text, l.source], ["List the files", "description"], JSON.stringify(t));
    }
  });
  it("falls to CoCheck's own wording when the call has no description", () => {
    const l = lineOf({ tool: "Bash", description: null, command: "ls", narration: { source: "agent", label: "x", text: "." }, closedBy: "post" } as any);
    assert.equal(l.source, "shell");
  });
  it("wordsOfRun skips blank words", () => {
    const run = { calls: [{ index: 0, narration: { source: "agent", text: "." } }, { index: 1, narration: { source: "agent", text: "Done." } }] } as any;
    assert.deepEqual(wordsOfRun(run), [{ call: 1, text: "Done." }]);
  });
});
