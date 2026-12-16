import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// A change is marked by four corners, a light wash and a number, in its side's colour (marks.js draws them; test/review-marks-chrome.test.ts measures them in Chrome). Guard: marks harder to
// see than an earlier release's on any background, dark slides included (its After outline, #e79dc2, held 2.10:1 on white). This file checks
// the stylesheet's own values without a browser, so a run with no Chrome still guards the contrast. REVIEW_CSS_ROOT points at another checkout.
const ROOT = process.env.REVIEW_CSS_ROOT ?? fileURLToPath(new URL("..", import.meta.url));
const css = readFile(join(ROOT, "src/timeline/rail/assets/review.css"), "utf8");

const hex = (h: string): number[] => { const x = h.replace("#", ""); const f = x.length === 3 ? x.split("").map((c) => c + c).join("") : x; return [0, 2, 4].map((i) => parseInt(f.slice(i, i + 2), 16)); };
const lum = (c: number[]): number => { const [r, g, b] = c.map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!; };
const ratio = (a: number[], b: number[]): number => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05); };
const token = (s: string, name: string): string => { const m = new RegExp(`${name}:(#[0-9a-fA-F]{3,6})\\b`).exec(s); assert.ok(m, `token ${name} is a colour`); return m![1]!; };

describe("change box", () => {
  it("the box itself draws nothing: the corners, the wash and the numbers over it are in the side's colour, and the wash stays light enough to read through", async () => {
    const s = await css;
    assert.match(s, /\n\.bx\{background:none\}/);
    assert.doesNotMatch(s, /\.bx(?:\.cf)?\{[^}]*outline:(?!none)/, "no outline is drawn round a change");
    assert.match(s, /\.mksvg \.before,\.mknums \.before rect\{fill:var\(--box-before\)\} \.mksvg \.after,\.mknums \.after rect\{fill:var\(--box-after\)\}/);
    assert.match(s, /\.area,\.glow\{mix-blend-mode:multiply\}\.area\{fill-opacity:\.13;/);
    assert.doesNotMatch(/\.mksvg,\.mknums\{([^}]*)\}/.exec(s)![1]!, /z-index|opacity:|filter/, "a layer of its own would stop the wash multiplying into the picture");
  });
  it("each side's corners hold 3:1 on white and on near-black", async () => {
    const s = await css;
    for (const side of ["--box-before", "--box-after"]) {
      const line = hex(token(s, side));
      for (const [bg, name] of [[[255, 255, 255], "white"], [[17, 17, 17], "near-black #111"], [[0, 0, 0], "black"]] as const) {
        assert.ok(ratio(line, [...bg]) >= 3, `${side} on ${name}: ${ratio(line, [...bg]).toFixed(2)}`);
      }
      assert.ok(ratio(line, [255, 255, 255]) > 2.1, `${side} is stronger on white than today's After outline (2.10:1)`);
    }
  });
  it("the box colours do not follow the dark scheme (they sit on the connector's picture, which is shown as delivered): neither dark token block redefines them", async () => {
    const s = await css;
    // Applies the dark tokens twice: under the system setting unless Light was chosen, and when Dark was chosen. Both blocks must exist and stay clean.
    const blocks: Array<[string, string | undefined]> = [
      ["media-query dark block", /@media \(prefers-color-scheme:dark\)\{:root:not\(\[data-theme=light\]\)\{([^}]*)\}\}/.exec(s)?.[1]],
      ["data-theme=dark block", /:root\[data-theme=dark\]\{([^}]*--canvas[^}]*)\}/.exec(s)?.[1]],
    ];
    for (const [name, body] of blocks) {
      assert.ok(body, `${name} is present`);
      assert.match(body!, /--canvas:/, `${name} is the dark token list`);
      assert.doesNotMatch(body!, /--box-(?:before|after)/, `${name} redefines no box token`);
    }
  });
});
