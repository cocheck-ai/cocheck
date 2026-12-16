// Writes small JPEG files for tests: baseline, three components, no subsampling, its own Huffman tables (fixed-length codes, so there is nothing to look
// up). Written from the JPEG standard, not from src. `decode` reads one back with the decoder CoCheck ships, called directly.
import { createRequire } from "node:module";

const ZIGZAG = [0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63];
/** The standard's luminance table at quality 90, by row. */
const STEPS = [3, 2, 2, 3, 5, 8, 10, 12, 2, 2, 3, 4, 5, 12, 12, 11, 3, 3, 3, 5, 8, 11, 14, 11, 3, 3, 4, 6, 10, 17, 16, 12, 4, 4, 7, 11, 14, 22, 21, 15, 5, 7, 11, 13, 16, 21, 23, 18, 10, 13, 16, 17, 21, 24, 24, 20, 14, 18, 19, 20, 22, 20, 21, 20];
const DC = Array.from({ length: 12 }, (_, i) => i);
const AC = [0x00, 0xf0, ...Array.from({ length: 160 }, (_, i) => (Math.floor(i / 10) << 4) | ((i % 10) + 1))];
const COS = Array.from({ length: 8 }, (_, x) => Array.from({ length: 8 }, (_, u) => Math.cos(((2 * x + 1) * u * Math.PI) / 16) * (u === 0 ? Math.SQRT1_2 : 1) / 2));

export const segment = (marker: number, body: Buffer | number[]): Buffer => {
  const b = Buffer.from(body);
  return Buffer.concat([Buffer.from([0xff, marker, (b.length + 2) >> 8, (b.length + 2) & 255]), b]);
};
export const SOI = Buffer.from([0xff, 0xd8]), EOI = Buffer.from([0xff, 0xd9]);
export const sof = (marker: number, width: number, height: number, components: number[][], bits = 8): Buffer => segment(marker, [bits, height >> 8, height & 255, width >> 8, width & 255, components.length, ...components.flat()]);
const counts = (len: number, n: number): number[] => Array.from({ length: 16 }, (_, i) => (i === len - 1 ? n : 0));

/** The segments of a picture in order: quantization table, frame, the two Huffman tables, the scan header with its coded data. */
export function jpegParts(width: number, height: number, paint: (x: number, y: number) => [number, number, number]): { dqt: Buffer; sof: Buffer; dht: Buffer; scan: Buffer } {
  const bytes: number[] = [];
  let held = 0, bits = 0;
  const put = (v: number, n: number): void => {
    for (let i = n - 1; i >= 0; i--) {
      held = (held << 1) | ((v >> i) & 1);
      if (++bits === 8) { bytes.push(held); if (held === 0xff) bytes.push(0); held = bits = 0; }
    }
  };
  const value = (v: number, size: number): void => put(v < 0 ? v + (1 << size) - 1 : v, size);
  const sizeOf = (v: number): number => 32 - Math.clz32(Math.abs(v));
  const last = [0, 0, 0];
  for (let by = 0; by < height; by += 8) for (let bx = 0; bx < width; bx += 8) {
    const px = Array.from({ length: 64 }, (_, i) => {
      const [r, g, b] = paint(Math.min(width - 1, bx + (i & 7)), Math.min(height - 1, by + (i >> 3)));
      return [0.299 * r + 0.587 * g + 0.114 * b - 128, -0.168736 * r - 0.331264 * g + 0.5 * b, 0.5 * r - 0.418688 * g - 0.081312 * b];
    });
    for (let c = 0; c < 3; c++) {
      const coef = ZIGZAG.map((at) => {
        let sum = 0;
        for (let i = 0; i < 64; i++) sum += px[i]![c]! * COS[i & 7]![at & 7]! * COS[i >> 3]![at >> 3]!;
        return Math.round(sum / STEPS[at]!);
      });
      const diff = coef[0]! - last[c]!, s = sizeOf(diff);
      last[c] = coef[0]!;
      put(s, 4); value(diff, s);
      let run = 0;
      for (let k = 1; k < 64; k++) {
        if (coef[k] === 0) { run++; continue; }
        for (; run > 15; run -= 16) put(AC.indexOf(0xf0), 8);
        const size = sizeOf(coef[k]!);
        put(AC.indexOf((run << 4) | size), 8); value(coef[k]!, size);
        run = 0;
      }
      if (run > 0) put(AC.indexOf(0), 8);
    }
  }
  if (bits > 0) put(0xff, 8 - bits);
  return {
    dqt: segment(0xdb, [0, ...ZIGZAG.map((at) => STEPS[at]!)]),
    sof: sof(0xc0, width, height, [[1, 0x11, 0], [2, 0x11, 0], [3, 0x11, 0]]),
    dht: segment(0xc4, [0x00, ...counts(4, DC.length), ...DC, 0x10, ...counts(8, AC.length), ...AC]),
    scan: Buffer.concat([segment(0xda, [3, 1, 0, 2, 0, 3, 0, 0, 63, 0]), Buffer.from(bytes)]),
  };
}
export function jpeg(width: number, height: number, paint: (x: number, y: number) => [number, number, number]): Buffer {
  const p = jpegParts(width, height, paint);
  return Buffer.concat([SOI, p.dqt, p.sof, p.dht, p.scan, EOI]);
}
/** A flat grey picture of any size in two bits a block, so a huge one is cheap to make. */
export function flatJpeg(width: number, height: number): Buffer {
  const blocks = Math.ceil(width / 8) * Math.ceil(height / 8), coded = Buffer.alloc(Math.ceil(blocks / 4));
  const over = (blocks * 2) % 8;
  if (over !== 0) coded[coded.length - 1] = 0xff >> over;
  return Buffer.concat([SOI, segment(0xdb, Buffer.alloc(65, 1).fill(0, 0, 1)), sof(0xc0, width, height, [[1, 0x11, 0]]),
    segment(0xc4, [0x00, ...counts(1, 1), 0]), segment(0xc4, [0x10, ...counts(1, 1), 0]), segment(0xda, [1, 1, 0, 0, 63, 0]), coded, EOI]);
}

/** 40 by 24, made with `cjpeg -progressive -sample 2x2 -restart 1B`: ten scans, restart markers, subsampled colour. */
export const PROGRESSIVE = Buffer.from("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wgARCAAYACgDASIAAhEBAxEB/8QAGQAAAwEBAQAAAAAAAAAAAAAAAAQFAwIG/8QAGQEAAgMBAAAAAAAAAAAAAAAABAUAAgMG/90ABAAB/9oADAMBAAIQAxAAAAHyTD7JQ/8A/9CDvQYub//RQK5H/wD/0u9wF57/06O4Lg//1L4C/X//xAAaEAACAwEBAAAAAAAAAAAAAAAAAQIDEhET/9oACAEBAAEFAlTw/9DHT//RjVk//9Lz0f/TjDJ//9RQZ//V8kf/1o1n/9fz4f/QjWf/0VHp/9JU5P/TUNH/1FXk/9VVaP/EABkRAAIDAQAAAAAAAAAAAAAAAAABAgMEEf/aAAgBAwEBPwGrQf/Qp0H/0Y6Fw//Sqm0f/9Omb7w//9SNkkf/xAAiEQABAwMDBQAAAAAAAAAAAAABAAIDERMxIUFCEiJRYYH/2gAIAQIBAT8BvCht6Deufi//0DMOinDxuv/RE8tOwgD2v//SZI6VjpH5GF//0zI4w3+S/9SOJkrQ941K/8QAGBABAAMBAAAAAAAAAAAAAAAAABEhMSL/2gAIAQEABj8Cf//Qh//Rf//Sf//Tf//Uf//VrX//1rf/1+X/0Lf/0cf/0pf/03//1H//1X//xAAdEAACAgIDAQAAAAAAAAAAAAAAARExIUFRYXGh/9oACAEBAAE/IX5Ywf/QSLBH/9Gw/h//0lrVcn//06TR/9TfTjeD/9VIUl//1mOuD//XWp7B/9BL7n//0aGx/9LuIP/TpxB//9ThzJ//1bNH/9oADAMBAAIAAwAAABB7/9Bv/9E7/9ID/9Pz/9T3/8QAGREAAwEBAQAAAAAAAAAAAAAAAAEhEUEx/9oACAEDAQE/ELrXT//QqrT/0fcP/9J0kun/08Lg/9RJiZ//xAAhEQEAAgIBAwUAAAAAAAAAAAABETEAIUFRcYFhobHB8f/aAAgBAgEBPxAIvQrPx75//9CcHd9PmOaz/9EwOMljvn//0kIneqiCaNO+uf/TQJ10PkKqnpn/1JCmxZT4Yz//xAAdEAADAQADAQEBAAAAAAAAAAAAAREhMUFRYbHx/9oACAEBAAE/EHSdRpw//9CyCb4qP//Ra8008H//0smXYf/TStzb3D//1H2lZ7Rh/9WQF4jp/9ZrHLrVNP/XyaX6H//QS1V5uYf/0fNcLT//0vwSQ//T+abeT//U/lEh/9XrcZJT/9k=", "base64");

interface Decoder { JpegImage: new () => { width: number; height: number; parse(b: Uint8Array): void; getData(o: object): Uint8ClampedArray } }
export function decode(bytes: Buffer): { width: number; height: number; rgb: Buffer } {
  const { JpegImage } = createRequire(import.meta.url)("pdfjs-dist/legacy/image_decoders/pdf.image_decoders.min.mjs") as Decoder;
  const image = new JpegImage();
  image.parse(bytes);
  return { width: image.width, height: image.height, rgb: Buffer.from(image.getData({ width: image.width, height: image.height, forceRGB: true })) };
}
