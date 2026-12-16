// Decodes a kept JPEG (src/connector/jpeg.ts wrote it) to dots, for the area cut and the connector test's pixel check. The decoder is Mozilla pdf.js's
// own, in plain JavaScript, so the dots are the same on every system. It is loaded on first use, never at start-up.
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { MAX_PIXELS } from "../timeline/render/png-crop.ts";
import { jpegSize } from "./jpeg.ts";
import type { Pixels, Rect } from "./png-pixels.ts";

interface Decoder {
  JpegImage: new () => { width: number; height: number; parse(data: Uint8Array): void; getData(o: { width: number; height: number; forceRGB: boolean }): Uint8ClampedArray };
  setVerbosityLevel(level: number): void;
}

/** The decoder file: the copy CoCheck ships (dist/vendor/pdfjs), else the pdfjs-dist package (a source checkout). */
export function jpegDecoderPath(): string {
  const vendored = fileURLToPath(new URL("../vendor/pdfjs/pdf.image_decoders.min.mjs", import.meta.url));
  return existsSync(vendored) ? vendored : fileURLToPath(import.meta.resolve("pdfjs-dist/legacy/image_decoders/pdf.image_decoders.min.mjs"));
}

let decoder: Decoder | undefined;
function load(): Decoder {
  if (decoder === undefined) {
    decoder = createRequire(import.meta.url)(jpegDecoderPath()) as Decoder;
    decoder.setVerbosityLevel(0);
  }
  return decoder;
}

/** The dots of a JPEG as 8-bit RGB rows (`width * 3` each), or why it is refused. The size is checked before anything is decoded. Never throws. */
export function decodeJpeg(jpeg: Buffer): { raw: Buffer; width: number; height: number } | { refused: string } {
  const size = jpegSize(jpeg);
  if (size === undefined) return { refused: "not a JPEG picture CoCheck reads" };
  const { width, height } = size;
  if (width * height > MAX_PIXELS) return { refused: "the JPEG is too large to decode" };
  try {
    const image = new (load().JpegImage)();
    image.parse(jpeg);
    const rgb = image.getData({ width, height, forceRGB: true });
    if (image.width !== width || image.height !== height || rgb.length !== width * height * 3) return { refused: "the JPEG's picture data is damaged" };
    return { raw: Buffer.from(rgb.buffer, rgb.byteOffset, rgb.length), width, height };
  } catch {
    return { refused: "the JPEG could not be decoded" };
  }
}

/**
 * The most two JPEGs of the same thing differ by at one dot, in brightness and in any one of red, green and blue (0 to 255). JPEG codes dots in blocks, so a
 * change beside a box disturbs unchanged dots inside it. Measured on real pictures at three settings, in boxes right beside an edit: brightness up to 37,
 * one colour up to 106. A one-digit edit in small grey type moves brightness by 130 or more in most places (38 at the least).
 */
const NOISE_BRIGHTNESS = 40, NOISE_COLOUR = 110;

/** True when no dot of the two rectangles, of one size, differs by more than JPEG compression alone can make it. Rectangles of different size: false. */
export function withinJpegNoise(a: Pixels, ra: Rect, b: Pixels, rb: Rect): boolean {
  const clip = (p: Pixels, r: Rect) => ({ x0: Math.max(0, Math.floor(r.x)), y0: Math.max(0, Math.floor(r.y)), x1: Math.min(p.width, Math.ceil(r.x + r.w)), y1: Math.min(p.height, Math.ceil(r.y + r.h)) });
  const A = clip(a, ra), B = clip(b, rb), w = A.x1 - A.x0, h = A.y1 - A.y0;
  if (w <= 0 || h <= 0 || B.x1 - B.x0 !== w || B.y1 - B.y0 !== h) return false;
  for (let y = 0; y < h; y++) {
    let i = ((A.y0 + y) * a.width + A.x0) * 4, j = ((B.y0 + y) * b.width + B.x0) * 4;
    for (let x = 0; x < w; x++, i += 4, j += 4) {
      const r = a.rgba[i]! - b.rgba[j]!, g = a.rgba[i + 1]! - b.rgba[j + 1]!, l = a.rgba[i + 2]! - b.rgba[j + 2]!;
      if (Math.abs(0.299 * r + 0.587 * g + 0.114 * l) > NOISE_BRIGHTNESS || Math.max(Math.abs(r), Math.abs(g), Math.abs(l)) > NOISE_COLOUR) return false;
    }
  }
  return true;
}
