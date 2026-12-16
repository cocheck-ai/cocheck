// The JPEG check a connector's picture passes before it is kept, and the copy of it that is kept. A JPEG is never stored as it was received: its bytes
// are not seen by the secret redactor, so `drawingJpeg` reads the whole file, coded data included, and writes a new one holding only what draws the
// picture. The dots do not change: nothing is decoded to pixels or compressed again, every coded coefficient is copied as it is.
//
// Taken: 8-bit, Huffman coded, baseline, extended or progressive (SOF0, SOF1, SOF2), one or three components. Anything else is undefined: arithmetic,
// lossless, hierarchical, 12-bit, four components (CMYK), a file that is cut short, damaged or not well formed.
//
// Where a JPEG has room for text, and what happens to it:
//   APPn (EXIF, XMP, ICC, thumbnails), COM, unknown segments, bytes after the end marker  -> dropped
//   the JFIF or Adobe segment, which says how colour is read                                -> written new from fixed bytes
//   component ids, table slots, padding bits                                                -> written new
//   tables no scan uses                                                                     -> dropped
//   quantization steps of coefficients that are zero in the whole picture                   -> written as 1 (zero times any step is zero)
//   bytes in a scan after its last coded block                                              -> dropped (why the coded data is walked)
//   a scan that sends again what an earlier scan sent                                       -> the file is refused
//   Huffman symbols                                                                         -> only values a decoder can use, none twice

/** Largest side of a kept picture, in pixels (a page at 2x is about 2000). */
export const MAX_PICTURE_SIDE = 32_768;
/** Most coded blocks walked over all scans, so a small file of many scans cannot hold the process. */
const MAX_BLOCK_STEPS = 2 ** 27;
/** Most blocks of a progressive picture: which coefficients are set is held in memory, 8 bytes a block. */
const MAX_PROGRESSIVE_BLOCKS = 2 ** 23;

/** How many codes of each length (16 bytes) and the symbols they stand for; `look` maps the next 16 bits to `length << 8 | symbol`, made on first use. */
interface Huffman { counts: Buffer; symbols: Buffer; look?: Uint16Array }
interface Quant { steps: number[]; used: Uint8Array }
interface Component { id: number; h: number; v: number; tq: number; quant?: Quant; blocksWide: number; blocksHigh: number; stride: number; rows: number; set?: Uint8Array; /** per coefficient, the lowest bit sent so far; -1 for none */ sent: Int8Array }
interface Frame { sof: number; width: number; height: number; components: Component[]; mcusWide: number; mcusHigh: number }
type Part = { marker: number; body: Buffer } | { marker: 0xda; body: Buffer; coded: Buffer[] };

/** The file's segments up to the end marker, each whole, a scan with its coded data cut at the restart markers; undefined when it is not well formed. */
function partsOf(bytes: Buffer): Part[] | undefined {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return undefined;
  const parts: Part[] = [];
  for (let at = 2; at < bytes.length;) {
    if (bytes[at] !== 0xff) return undefined;
    while (bytes[at] === 0xff) at++; // any number of fill bytes may stand before a marker
    const marker = bytes[at++];
    if (marker === 0xd9) return parts;
    if (marker === undefined || marker <= 0x01 || (marker >= 0xd0 && marker <= 0xd8) || at + 2 > bytes.length) return undefined;
    const len = bytes.readUInt16BE(at);
    if (len < 2 || at + len > bytes.length) return undefined;
    const body = bytes.subarray(at + 2, at + len);
    at += len;
    if (marker !== 0xda) { parts.push({ marker, body }); continue; }
    const coded: Buffer[] = [];
    for (let from = at; ;) {
      at = bytes.indexOf(0xff, at);
      if (at < 0) return undefined;
      let next = at + 1;
      while (bytes[next] === 0xff) next++;
      const m = bytes[next];
      if (m === 0x00 && next === at + 1) { at += 2; continue; }
      coded.push(bytes.subarray(from, at));
      if (m === undefined || m < 0xd0 || m > 0xd7) break;
      if (m !== 0xd0 + ((coded.length - 1) % 8)) return undefined;
      at = from = next + 1;
    }
    parts.push({ marker, body, coded });
  }
  return undefined;
}

const isSof = (m: number): boolean => m === 0xc0 || m === 0xc1 || m === 0xc2;

function frameOf(sof: number, b: Buffer): Frame | undefined {
  const n = b[5];
  if (b.length < 6 || b[0] !== 8 || (n !== 1 && n !== 3) || b.length !== 6 + n * 3) return undefined;
  const height = b.readUInt16BE(1), width = b.readUInt16BE(3);
  if (width < 1 || height < 1 || width > MAX_PICTURE_SIDE || height > MAX_PICTURE_SIDE) return undefined;
  const raw = Array.from({ length: n }, (_, i) => ({ id: b[6 + i * 3]!, h: b[7 + i * 3]! >> 4, v: b[7 + i * 3]! & 15, tq: b[8 + i * 3]! }));
  if (raw.some((c) => c.h < 1 || c.h > 4 || c.v < 1 || c.v > 4 || c.tq > 3) || new Set(raw.map((c) => c.id)).size !== n) return undefined;
  const hMax = Math.max(...raw.map((c) => c.h)), vMax = Math.max(...raw.map((c) => c.v));
  const mcusWide = Math.ceil(width / (8 * hMax)), mcusHigh = Math.ceil(height / (8 * vMax));
  const components = raw.map((c): Component => ({
    ...c, blocksWide: Math.ceil(Math.ceil((width * c.h) / hMax) / 8), blocksHigh: Math.ceil(Math.ceil((height * c.v) / vMax) / 8),
    stride: mcusWide * c.h, rows: mcusHigh * c.v, sent: new Int8Array(64).fill(-1),
  }));
  return { sof, width, height, components, mcusWide, mcusHigh };
}

/** The size of a JPEG from its segments alone (the coded data is not read), or undefined when it is not one CoCheck takes. For bytes already checked. */
export function jpegSize(bytes: Buffer): { width: number; height: number } | undefined {
  const sof = (partsOf(bytes) ?? []).filter((p) => isSof(p.marker));
  const frame = sof.length === 1 ? frameOf(sof[0]!.marker, sof[0]!.body) : undefined;
  return frame === undefined ? undefined : { width: frame.width, height: frame.height };
}

/** Reads the tables of one DQT segment into `slots`. */
function readQuants(b: Buffer, slots: Array<Quant | undefined>): boolean {
  for (let at = 0; at < b.length;) {
    const wide = b[at]! >> 4, slot = b[at]! & 15;
    if (wide > 1 || slot > 3 || at + 1 + 64 * (wide + 1) > b.length) return false;
    const steps = Array.from({ length: 64 }, (_, k) => (wide === 1 ? b.readUInt16BE(at + 1 + k * 2) : b[at + 1 + k]!));
    if (steps.includes(0)) return false;
    slots[slot] = { steps, used: new Uint8Array(64) };
    at += 1 + 64 * (wide + 1);
  }
  return true;
}

/** Reads the tables of one DHT segment into `slots` (0 to 3: DC, 4 to 7: AC). */
function readHuffmans(b: Buffer, slots: Array<Huffman | undefined>): boolean {
  for (let at = 0; at < b.length;) {
    const ac = b[at]! >> 4, slot = b[at]! & 15;
    if (ac > 1 || slot > 3 || at + 17 > b.length) return false;
    const counts = b.subarray(at + 1, at + 17), n = counts.reduce((a, c) => a + c, 0);
    const symbols = b.subarray(at + 17, at + 17 + n);
    if (n < 1 || n > 256 || symbols.length !== n || new Set(symbols).size !== n) return false;
    if (ac === 0 && symbols.some((s) => s > 11)) return false; // an 8-bit DC difference takes at most 11 bits
    slots[ac * 4 + slot] = { counts, symbols };
    at += 17 + n;
  }
  return true;
}

/** The table's 16-bit lookup; undefined when its code lengths do not make a code (no code may be all ones). */
function lookOf(t: Huffman): Uint16Array | undefined {
  if (t.look !== undefined) return t.look;
  const look = new Uint16Array(65536);
  let code = 0, i = 0;
  for (let len = 1; len <= 16; len++) {
    const step = 1 << (16 - len);
    for (let n = t.counts[len - 1]!; n > 0; n--, i++, code += step) {
      if (code + step >= 65536) return undefined;
      look.fill((len << 8) | t.symbols[i]!, code, code + step);
    }
  }
  return (t.look = look);
}

const DAMAGED = Symbol("damaged");
interface Scan { parts: Array<{ c: Component; dc?: Uint16Array; ac?: Uint16Array }>; from: number; to: number; high: number; low: number }

/** Walks one scan's coded data block by block and returns it as it is written out: each restart interval cut after its last block, padded with ones. */
function walkScan(frame: Frame, scan: Scan, coded: Buffer[], interval: number): Buffer[] {
  const { from, to, high } = scan, progressive = frame.sof === 0xc2;
  let data: Buffer = Buffer.alloc(0), pos = 0, run = 0;
  const peek = (): number => (((data[pos >> 3]! << 16) | (data[(pos >> 3) + 1]! << 8) | data[(pos >> 3) + 2]!) >> (8 - (pos & 7))) & 0xffff;
  const symbol = (look: Uint16Array): number => {
    const hit = look[peek()]!;
    if (hit === 0) throw DAMAGED;
    pos += hit >> 8;
    return hit & 255;
  };
  const take = (n: number): number => { const v = n === 0 ? 0 : peek() >> (16 - n); pos += n; return v; };

  const sequential = (p: Scan["parts"][number]): void => {
    take(symbol(p.dc!));
    const used = p.c.quant!.used;
    for (let k = 1; k < 64; k++) {
      const s = symbol(p.ac!), size = s & 15;
      if (size === 0) {
        if (s === 0) return;
        k += 15;
        if (k > 63) throw DAMAGED;
        continue;
      }
      k += s >> 4;
      if (k > 63) throw DAMAGED;
      used[k] = 1;
      pos += size;
    }
  };
  const firstBits = (p: Scan["parts"][number], at: number): void => {
    if (run > 0) { run--; return; }
    const set = p.c.set!, used = p.c.quant!.used;
    for (let k = from; k <= to; k++) {
      const s = symbol(p.ac!), size = s & 15, zeros = s >> 4;
      if (size === 0 && zeros < 15) { run = (1 << zeros) - 1 + take(zeros); return; }
      k += zeros;
      if (k > to) throw DAMAGED;
      if (size === 0) continue;
      used[k] = 1;
      set[at + (k >> 3)]! |= 1 << (k & 7);
      pos += size;
    }
  };
  const moreBits = (p: Scan["parts"][number], at: number): void => {
    const set = p.c.set!, used = p.c.quant!.used;
    let k = from;
    if (run === 0) {
      for (; k <= to; k++) {
        const s = symbol(p.ac!), size = s & 15;
        let zeros = s >> 4;
        if (size === 0 && zeros < 15) { run = (1 << zeros) + take(zeros); break; }
        pos += size; // the new coefficient's sign
        for (; k <= to; k++) {
          if ((set[at + (k >> 3)]! >> (k & 7)) & 1) pos++; // one more bit of a coefficient already set
          else if (--zeros < 0) break;
        }
        if (size === 0) continue;
        if (k > to) throw DAMAGED;
        used[k] = 1;
        set[at + (k >> 3)]! |= 1 << (k & 7);
      }
    }
    if (run > 0) {
      for (; k <= to; k++) if ((set[at + (k >> 3)]! >> (k & 7)) & 1) pos++;
      run--;
    }
  };
  const block = (p: Scan["parts"][number], row: number, col: number): void => {
    if (!progressive) sequential(p);
    else if (from === 0) { if (high === 0) take(symbol(p.dc!)); else pos++; }
    else (high === 0 ? firstBits : moreBits)(p, (row * p.c.stride + col) * 8);
  };

  const only = scan.parts.length === 1 ? scan.parts[0]! : undefined;
  const wide = only === undefined ? frame.mcusWide : only.c.blocksWide, units = wide * (only === undefined ? frame.mcusHigh : only.c.blocksHigh);
  const each = interval === 0 ? units : interval;
  if (coded.length !== Math.ceil(units / each)) throw DAMAGED;
  return coded.map((raw, i) => {
    // The stuffed zero after each FF is taken out to read the bits and put back to write them.
    data = Buffer.alloc(raw.length + 4);
    let size = 0;
    for (let r = 0; r < raw.length; r++) { data[size++] = raw[r]!; if (raw[r] === 0xff) r++; }
    pos = run = 0;
    for (let u = i * each, end = Math.min(units, u + each); u < end; u++) {
      const row = Math.floor(u / wide), col = u % wide;
      if (only !== undefined) block(only, row, col);
      else for (const p of scan.parts) for (let y = 0; y < p.c.v; y++) for (let x = 0; x < p.c.h; x++) block(p, row * p.c.v + y, col * p.c.h + x);
      if (pos > size * 8) throw DAMAGED; // the data ended before the picture did
    }
    const kept = (pos + 7) >> 3;
    if ((pos & 7) !== 0) data[kept - 1]! |= 0xff >> (pos & 7);
    let stuffed = 0;
    for (let r = 0; r < kept; r++) if (data[r] === 0xff) stuffed++;
    const out = Buffer.alloc(kept + stuffed);
    for (let r = 0, w = 0; r < kept; r++) { out[w++] = data[r]!; if (data[r] === 0xff) w++; }
    return out;
  });
}

const segment = (marker: number, ...body: Array<Buffer | number[]>): Buffer => {
  const b = Buffer.concat(body.map((x) => Buffer.from(x)));
  return Buffer.concat([Buffer.from([0xff, marker, (b.length + 2) >> 8, (b.length + 2) & 255]), b]);
};
/** JFIF 1.1, no density, no thumbnail. */
const JFIF = segment(0xe0, Buffer.from("JFIF\0", "latin1"), [1, 1, 0, 0, 1, 0, 1, 0, 0]);
const adobe = (transform: number): Buffer => segment(0xee, Buffer.from("Adobe", "latin1"), [0, 100, 0, 0, 0, 0, transform]);

/**
 * The JPEG in `bytes`, written again with only what draws it (see the file comment), and its size; undefined when it is not a JPEG CoCheck takes.
 * A file this function wrote comes back byte-identical.
 */
export function drawingJpeg(bytes: Buffer): { bytes: Buffer; width: number; height: number } | undefined {
  const parts = partsOf(bytes);
  if (parts === undefined) return undefined;
  const quants: Array<Quant | undefined> = [], huffmans: Array<Huffman | undefined> = [], written: Array<Huffman | undefined> = [];
  const scans: Buffer[] = [];
  let frame: Frame | undefined, jfif = false, transform: number | undefined, interval = 0, writtenInterval = 0, steps = 0;

  // Colour by id alone: without a JFIF or Adobe segment, ids "RGB" mean the three components are red, green and blue. Any other ids say nothing.
  const byIdRgb = (f: Frame): boolean => !jfif && transform === undefined && Buffer.from(f.components.map((c) => c.id)).toString("latin1") === "RGB";

  for (const part of parts) {
    const { marker, body } = part;
    if (marker === 0xdb) { if (!readQuants(body, quants)) return undefined; continue; }
    if (marker === 0xc4) { if (!readHuffmans(body, huffmans)) return undefined; continue; }
    if (marker === 0xdd) { if (body.length !== 2) return undefined; interval = body.readUInt16BE(0); continue; }
    if (isSof(marker)) {
      if (frame !== undefined || (frame = frameOf(marker, body)) === undefined) return undefined;
      if (marker === 0xc2 && frame.components.reduce((n, c) => n + c.stride * c.rows, 0) > MAX_PROGRESSIVE_BLOCKS) return undefined;
      continue;
    }
    // how colour is read is settled before the first scan, as browsers do
    if (marker === 0xe0 && scans.length === 0 && body.length >= 14 && body.toString("latin1", 0, 5) === "JFIF\0") jfif = true;
    if (marker === 0xee && scans.length === 0 && body.length >= 12 && body.toString("latin1", 0, 5) === "Adobe") transform = body[11]!;
    // the other frame types (SOF3 to SOF15, with JPG and DAC), DNL, DHP and EXP change what the file is: not taken. Every other segment is left out.
    if ((marker >= 0xc3 && marker <= 0xcf) || (marker >= 0xdc && marker <= 0xdf)) return undefined;
    if (!("coded" in part)) continue;

    const n = body[0]!;
    if (frame === undefined || n < 1 || n > frame.components.length || body.length !== 4 + n * 2) return undefined;
    const progressive = frame.sof === 0xc2;
    const from = progressive ? body[1 + n * 2]! : 0, to = progressive ? body[2 + n * 2]! : 63;
    const high = progressive ? body[3 + n * 2]! >> 4 : 0, low = progressive ? body[3 + n * 2]! & 15 : 0;
    if (progressive && (to > 63 || (from === 0 ? to !== 0 : to < from || n !== 1) || low > 13 || (high !== 0 && high !== low + 1))) return undefined;
    const scan: Scan = { parts: [], from, to, high, low };
    const header: number[] = [n];
    for (let i = 0; i < n; i++) {
      const at = frame.components.findIndex((c) => c.id === body[1 + i * 2]), c = frame.components[at], slots = body[2 + i * 2]!;
      if (c === undefined || scan.parts.some((p) => p.c === c)) return undefined;
      // each coefficient is sent once, then one more bit at a time: a scan that repeats one is dead weight a decoder draws over
      for (let k = from; k <= to; k++) { if (c.sent[k] !== (high === 0 ? -1 : high)) return undefined; c.sent[k] = low; }
      if ((c.quant ??= quants[c.tq]) === undefined) return undefined;
      const p: Scan["parts"][number] = { c };
      let kept = 0;
      for (const ac of [0, 1]) {
        if (progressive && (ac === 1 ? from === 0 : from > 0 || high > 0)) continue; // this scan codes nothing with it
        const slot = ac === 0 ? slots >> 4 : slots & 15, table = slot > 3 ? undefined : huffmans[ac * 4 + slot], look = table === undefined ? undefined : lookOf(table);
        if (table === undefined || look === undefined) return undefined;
        // only symbols a decoder can meet: a size of 1 to 10 bits (1 when adding a bit), or a run
        if (ac === 1 && table.symbols.some((s) => (s & 15) > (high > 0 ? 1 : 10) || (!progressive && (s & 15) === 0 && s !== 0 && s !== 0xf0))) return undefined;
        if (ac === 0) p.dc = look; else p.ac = look;
        kept |= ac === 0 ? slot << 4 : slot;
        const last = written[ac * 4 + slot];
        if (last === undefined || !last.counts.equals(table.counts) || !last.symbols.equals(table.symbols)) scans.push(segment(0xc4, [(ac << 4) | slot], table.counts, table.symbols));
        written[ac * 4 + slot] = table;
      }
      if (from > 0) c.set ??= new Uint8Array(c.stride * c.rows * 8);
      scan.parts.push(p);
      header.push(at, kept); // the id is put in at the end, when colour is settled
    }
    if (n > 1 && scan.parts.reduce((s, p) => s + p.c.h * p.c.v, 0) > 10) return undefined;
    steps += scan.parts.reduce((s, p) => s + p.c.stride * p.c.rows, 0);
    if (steps > MAX_BLOCK_STEPS) return undefined;
    let coded: Buffer[];
    try {
      coded = walkScan(frame, scan, part.coded, interval);
    } catch (error) {
      if (error === DAMAGED) return undefined;
      throw error;
    }
    if (interval !== writtenInterval) { scans.push(segment(0xdd, [interval >> 8, interval & 255])); writtenInterval = interval; }
    const rgb = byIdRgb(frame);
    for (let i = 0; i < n; i++) header[1 + i * 2] = rgb ? "RGB".charCodeAt(header[1 + i * 2]!) : header[1 + i * 2]! + 1;
    scans.push(segment(0xda, header, [from, to, (high << 4) | low]));
    coded.forEach((c, i) => { if (i > 0) scans.push(Buffer.from([0xff, 0xd0 + ((i - 1) % 8)])); scans.push(c); });
  }
  if (frame === undefined || frame.components.some((c) => c.quant === undefined || c.sent[0] === -1)) return undefined;

  const { components } = frame, tables = [...new Set(components.map((c) => c.quant!))];
  const rgb = byIdRgb(frame);
  const out = Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    // With both, a browser goes by JFIF; writing only that one keeps every decoder at the same colours.
    ...(jfif ? [JFIF] : transform === undefined ? [] : [adobe(transform <= 2 ? transform : 1)]),
    ...tables.map((t, slot) => {
      const kept = t.steps.map((s, k) => (k === 0 || t.used[k] === 1 ? s : 1)), wide = kept.some((s) => s > 255);
      return segment(0xdb, [(wide ? 0x10 : 0) | slot], wide ? kept.flatMap((s) => [s >> 8, s & 255]) : kept);
    }),
    segment(frame.sof, [8, frame.height >> 8, frame.height & 255, frame.width >> 8, frame.width & 255, components.length],
      ...components.map((c, i) => [rgb ? "RGB".charCodeAt(i) : i + 1, (c.h << 4) | c.v, tables.indexOf(c.quant!)])),
    ...scans,
    Buffer.from([0xff, 0xd9]),
  ]);
  return { bytes: out, width: frame.width, height: frame.height };
}
