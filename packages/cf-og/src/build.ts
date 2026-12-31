import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import {
  parseColorRgba,
  parseInlineStyle,
  parseTemplateHtml,
  compileTreeToIR,
  type AtlasFontInfo,
  type ElementNode,
  type ElementProps,
  type FontSlotSpec,
  type StyleSpec,
} from "./ir-compiler.js";
import type { CompiledTemplateMeta } from "./index.js";

export {
  parseColorRgba,
  parseInlineStyle,
  parseTemplateHtml,
};
export type { AtlasFontInfo, ElementNode, ElementProps, FontSlotSpec, StyleSpec };

export interface LoadGoogleFontOptions {
  family: string;
  weight?: number;
  text?: string;
  cacheDir?: string;
}

export type SpriteInput =
  | string
  | { svg: string; width?: number }
  | { width: number; height: number; data: Uint8Array | ArrayBuffer };

export interface TemplateSpec {
  width?: number;
  height?: number;
  bandHeight?: number;
  filterMode?: "none" | "sub";
  alphaBits?: 4 | 8;
  backgroundColor?: string;
  debugColor?: string;
  templateSvg?: string;
  templateHtml?: string;
  tree?: ElementNode;
  fonts: Record<string, Uint8Array | ArrayBuffer>;
  fallbackFonts?: Array<Uint8Array | ArrayBuffer>;
  fontSlots?: Record<string, FontSlotSpec>;
  sprites?: Record<string, SpriteInput>;
  codepoints?: number[];
}

export interface CompiledAssets {
  template: Uint8Array;
  atlas: Uint8Array;
  manifest: Uint8Array;
  meta: CompiledTemplateMeta;
  writeTo(outDir: string): void;
}

export interface SfntMetrics {
  unitsPerEm: number;
  ascender: number;
  descender: number;
  hasGlyph(cp: number): boolean;
  advanceUnits(cp: number): number;
}

interface ResvgRendered {
  pixels: Uint8Array;
  width: number;
  height: number;
}

interface ResvgModule {
  Resvg: new (
    svg: string,
    opts?: {
      font?: { fontBuffers?: Buffer[]; loadSystemFonts?: boolean };
      fitTo?: { mode: "original" } | { mode: "width"; value: number };
    },
  ) => { render(): ResvgRendered };
  initWasm(wasm: Buffer): Promise<void>;
}

const require = createRequire(import.meta.url);
let ResvgCtor: ResvgModule["Resvg"] | null = null;
let resvgReady = false;

async function ensureResvg(): Promise<ResvgModule["Resvg"]> {
  if (resvgReady && ResvgCtor) return ResvgCtor;
  let mod: ResvgModule;
  try {
    mod = require("@resvg/resvg-wasm") as ResvgModule;
  } catch (err) {
    throw new Error(
      `cf-og/build requires "@resvg/resvg-wasm" to rasterize static chrome, glyphs, and SVG sprites. Install it with: pnpm add -D @resvg/resvg-wasm`,
      { cause: err },
    );
  }
  const wasmPath = path.join(
    path.dirname(require.resolve("@resvg/resvg-wasm")),
    "index_bg.wasm",
  );
  await mod.initWasm(fs.readFileSync(wasmPath));
  ResvgCtor = mod.Resvg;
  resvgReady = true;
  return ResvgCtor;
}

// ---------------------------------------------------------------------------
// Constants matching core/src/og.blood
// ---------------------------------------------------------------------------

const TPL_MAGIC = 0x54474f42; // "BOGT"
const ATLAS_MAGIC = 0x41474f42; // "BOGA"

const GFLAG_ALPHA8 = 1;
const ADLER_BASE = 65521;

const BAND_ENTRY_SIZE = 16;
const FONT_ENTRY_SIZE = 20;
const GLYPH_ENTRY_SIZE = 16;
const SPRITE_ENTRY_SIZE = 16;

// Rich default Unicode coverage: printable ASCII + currency + smart punctuation + Latin-1 accents
export const DEFAULT_CODEPOINTS: number[] = (() => {
  const set = new Set<number>();
  for (let cp = 0x20; cp <= 0x7e; cp++) set.add(cp);
  const extra = [
    0x00a2, 0x00a3, 0x00a5, 0x00a9, 0x00ae, 0x00b0, 0x00b1, 0x00b7,
    0x00c0, 0x00c1, 0x00c2, 0x00c3, 0x00c4, 0x00c7, 0x00c8, 0x00c9,
    0x00ca, 0x00cb, 0x00cc, 0x00cd, 0x00ce, 0x00cf, 0x00d1, 0x00d2,
    0x00d3, 0x00d4, 0x00d5, 0x00d6, 0x00d7, 0x00d9, 0x00da, 0x00db,
    0x00dc, 0x00df, 0x00e0, 0x00e1, 0x00e2, 0x00e3, 0x00e4, 0x00e7,
    0x00e8, 0x00e9, 0x00ea, 0x00eb, 0x00ec, 0x00ed, 0x00ee, 0x00ef,
    0x00f1, 0x00f2, 0x00f3, 0x00f4, 0x00f5, 0x00f6, 0x00f7, 0x00f9,
    0x00fa, 0x00fb, 0x00fc,
    0x2013, 0x2014, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2026,
    0x20ac, 0x20b9, 0x2122,
  ];
  for (const cp of extra) set.add(cp);
  return [...set].sort((a, b) => a - b);
})();

// ---------------------------------------------------------------------------
// Google Fonts build-time fetcher (cached on disk, workers-og compatible)
// ---------------------------------------------------------------------------

export async function loadGoogleFont({
  family,
  weight = 400,
  text,
  cacheDir = ".cache/cf-og/fonts",
}: LoadGoogleFontOptions): Promise<Buffer> {
  const key = crypto
    .createHash("sha256")
    .update(`${family}:${weight}:${text ?? ""}`)
    .digest("hex")
    .slice(0, 16);
  const safeName = family.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const cachePath = path.join(cacheDir, `${safeName}-${weight}-${key}.font`);

  if (fs.existsSync(cachePath)) {
    return fs.readFileSync(cachePath);
  }

  let url = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(family)}:wght@${weight}`;
  if (text) url += `&text=${encodeURIComponent(text)}`;

  const cssRes = await fetch(url, {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Macintosh; U; Intel Mac OS X 10_6_8; de-at) AppleWebKit/533.21.1 (KHTML, like Gecko) Version/5.0.5 Safari/533.21.1",
    },
  });
  if (!cssRes.ok) {
    throw new Error(`Google Fonts CSS request failed (${cssRes.status}) for ${family} ${weight}`);
  }
  const css = await cssRes.text();
  const match = css.match(/src:\s*url\(([^)]+)\)\s*format\(['"](?:truetype|opentype|woff)['"]\)/i);
  if (!match) {
    throw new Error(`Could not find ttf/otf/woff URL in Google Fonts response for ${family} ${weight}`);
  }
  const fontUrl = match[1]!.replace(/['"]/g, "");
  const fontRes = await fetch(fontUrl);
  if (!fontRes.ok) {
    throw new Error(`Google Fonts binary download failed (${fontRes.status}) from ${fontUrl}`);
  }
  const bytes = Buffer.from(await fontRes.arrayBuffer());
  fs.mkdirSync(cacheDir, { recursive: true });
  fs.writeFileSync(cachePath, bytes);
  return bytes;
}

// ---------------------------------------------------------------------------
// WOFF -> SFNT decoder & metrics parser (with glyph presence check)
// ---------------------------------------------------------------------------

export function woffToSfnt(input: Uint8Array | ArrayBuffer): Buffer {
  const buf = input instanceof ArrayBuffer ? Buffer.from(input) : Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  const sig = buf.readUInt32BE(0);
  if (sig === 0x00010000 || sig === 0x4f54544f) return buf;
  if (sig !== 0x774f4646) {
    throw new Error(`Unsupported font format magic 0x${sig.toString(16)} (expected WOFF, TTF, or OTF)`);
  }

  const flavor = buf.readUInt32BE(4);
  const numTables = buf.readUInt16BE(12);
  const tables: Array<{ tag: number; raw: Buffer; origLength: number; origChecksum: number }> = [];
  let dirPos = 44;
  for (let i = 0; i < numTables; i++) {
    const tag = buf.readUInt32BE(dirPos);
    const offset = buf.readUInt32BE(dirPos + 4);
    const compLength = buf.readUInt32BE(dirPos + 8);
    const origLength = buf.readUInt32BE(dirPos + 12);
    const origChecksum = buf.readUInt32BE(dirPos + 16);
    dirPos += 20;
    const raw =
      compLength < origLength
        ? zlib.inflateSync(buf.subarray(offset, offset + compLength))
        : buf.subarray(offset, offset + origLength);
    tables.push({ tag, raw, origLength, origChecksum });
  }

  tables.sort((a, b) => a.tag - b.tag);
  let maxPower2 = 1;
  let entrySelector = 0;
  while (maxPower2 * 2 <= numTables) {
    maxPower2 *= 2;
    entrySelector++;
  }
  const searchRange = maxPower2 * 16;
  const rangeShift = numTables * 16 - searchRange;

  let dataOffset = 12 + numTables * 16;
  const offsets: number[] = [];
  for (const t of tables) {
    offsets.push(dataOffset);
    dataOffset += (t.origLength + 3) & ~3;
  }

  const out = Buffer.alloc(dataOffset);
  out.writeUInt32BE(flavor, 0);
  out.writeUInt16BE(numTables, 4);
  out.writeUInt16BE(searchRange, 6);
  out.writeUInt16BE(entrySelector, 8);
  out.writeUInt16BE(rangeShift, 10);

  for (let i = 0; i < tables.length; i++) {
    const t = tables[i]!;
    const rec = 12 + i * 16;
    out.writeUInt32BE(t.tag, rec);
    out.writeUInt32BE(t.origChecksum, rec + 4);
    out.writeUInt32BE(offsets[i]!, rec + 8);
    out.writeUInt32BE(t.origLength, rec + 12);
    t.raw.copy(out, offsets[i]!);
  }
  return out;
}

export function parseSfntMetrics(sfnt: Buffer): SfntMetrics {
  const numTables = sfnt.readUInt16BE(4);
  const tables = new Map<string, Buffer>();
  for (let i = 0; i < numTables; i++) {
    const rec = 12 + i * 16;
    tables.set(
      sfnt.toString("ascii", rec, rec + 4),
      sfnt.subarray(
        sfnt.readUInt32BE(rec + 8),
        sfnt.readUInt32BE(rec + 8) + sfnt.readUInt32BE(rec + 12),
      ),
    );
  }

  const head = tables.get("head");
  const hhea = tables.get("hhea");
  const hmtx = tables.get("hmtx");
  const cmap = tables.get("cmap");
  if (!head || !hhea || !hmtx || !cmap) {
    throw new Error("Font missing required SFNT table (head, hhea, hmtx, or cmap)");
  }

  const unitsPerEm = head.readUInt16BE(18);
  const ascender = hhea.readInt16BE(4);
  const descender = hhea.readInt16BE(6);
  const numberOfHMetrics = hhea.readUInt16BE(34);

  const numSub = cmap.readUInt16BE(2);
  let subOffset = -1;
  for (let i = 0; i < numSub; i++) {
    const r = 4 + i * 8;
    const platformId = cmap.readUInt16BE(r);
    const encodingId = cmap.readUInt16BE(r + 2);
    const off = cmap.readUInt32BE(r + 4);
    if (
      cmap.readUInt16BE(off) === 4 &&
      ((platformId === 3 && encodingId === 1) || platformId === 0)
    ) {
      subOffset = off;
      if (platformId === 3) break;
    }
  }
  if (subOffset < 0) throw new Error("No cmap format 4 subtable found in font");

  const segCount = cmap.readUInt16BE(subOffset + 6) / 2;
  const endCodeOff = subOffset + 14;
  const startCodeOff = endCodeOff + segCount * 2 + 2;
  const idDeltaOff = startCodeOff + segCount * 2;
  const idRangeOff = idDeltaOff + segCount * 2;

  function codepointToGlyphId(cp: number): number {
    if (cp > 0xffff) return 0;
    for (let i = 0; i < segCount; i++) {
      const end = cmap!.readUInt16BE(endCodeOff + i * 2);
      if (cp <= end) {
        const start = cmap!.readUInt16BE(startCodeOff + i * 2);
        if (cp < start) return 0;
        const delta = cmap!.readInt16BE(idDeltaOff + i * 2);
        const rangeOffset = cmap!.readUInt16BE(idRangeOff + i * 2);
        if (rangeOffset === 0) return (cp + delta) & 0xffff;
        const pos = idRangeOff + i * 2 + rangeOffset + (cp - start) * 2;
        if (pos + 2 > cmap!.length) return 0;
        const gid = cmap!.readUInt16BE(pos);
        return gid === 0 ? 0 : (gid + delta) & 0xffff;
      }
    }
    return 0;
  }

  return {
    unitsPerEm,
    ascender,
    descender,
    hasGlyph(cp: number): boolean {
      return codepointToGlyphId(cp) !== 0;
    },
    advanceUnits(cp: number): number {
      const gid = codepointToGlyphId(cp);
      const idx = gid < numberOfHMetrics ? gid : numberOfHMetrics - 1;
      return hmtx.readUInt16BE(idx * 4);
    },
  };
}

// ---------------------------------------------------------------------------
// Adler-32 & Banded Template Builder ("BOGT" v2)
// ---------------------------------------------------------------------------

function adler32Bytes(buf: Buffer): number {
  let s1 = 1;
  let s2 = 0;
  for (let i = 0; i < buf.length; i++) {
    s1 += buf[i]!;
    if (s1 >= ADLER_BASE) s1 -= ADLER_BASE;
    s2 += s1;
    if (s2 >= ADLER_BASE) s2 -= ADLER_BASE;
  }
  return ((s2 << 16) | s1) >>> 0;
}

function buildTemplateBin(
  rgba: Uint8Array,
  width: number,
  height: number,
  bandHeight = 16,
  filterMode = 0,
  bgRgba = 0xffffffff,
): { template: Uint8Array; bandCount: number; deflateBytes: number } {
  const rowBytes = width * 3;
  const rowStride = rowBytes + 1;
  const rawRgb = Buffer.alloc(height * rowBytes);

  const bgr = bgRgba & 0xff;
  const bgg = (bgRgba >>> 8) & 0xff;
  const bgb = (bgRgba >>> 16) & 0xff;

  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    const a = rgba[o + 3]!;
    const d = i * 3;
    if (a === 255) {
      rawRgb[d] = rgba[o]!;
      rawRgb[d + 1] = rgba[o + 1]!;
      rawRgb[d + 2] = rgba[o + 2]!;
    } else if (a === 0) {
      rawRgb[d] = bgr;
      rawRgb[d + 1] = bgg;
      rawRgb[d + 2] = bgb;
    } else {
      const inv = 255 - a;
      rawRgb[d] = Math.round((rgba[o]! * a + bgr * inv) / 255);
      rawRgb[d + 1] = Math.round((rgba[o + 1]! * a + bgg * inv) / 255);
      rawRgb[d + 2] = Math.round((rgba[o + 2]! * a + bgb * inv) / 255);
    }
  }

  const bandCount = Math.ceil(height / bandHeight);
  const bandTable = Buffer.alloc(bandCount * BAND_ENTRY_SIZE);
  const deflateBlocks: Buffer[] = [];
  let deflateCursor = 0;

  for (let b = 0; b < bandCount; b++) {
    const yStart = b * bandHeight;
    const yCount = Math.min(bandHeight, height - yStart);
    const filtered = Buffer.alloc(yCount * rowStride);

    for (let r = 0; r < yCount; r++) {
      const dst = r * rowStride;
      const src = (yStart + r) * rowBytes;
      if (filterMode === 1) {
        filtered[dst] = 1;
        filtered[dst + 1] = rawRgb[src]!;
        filtered[dst + 2] = rawRgb[src + 1]!;
        filtered[dst + 3] = rawRgb[src + 2]!;
        for (let x = 3; x < rowBytes; x++) {
          filtered[dst + 1 + x] = (rawRgb[src + x]! - rawRgb[src + x - 3]!) & 0xff;
        }
      } else {
        filtered[dst] = 0;
        rawRgb.copy(filtered, dst + 1, src, src + rowBytes);
      }
    }

    const adler = adler32Bytes(filtered);
    const comp = zlib.deflateRawSync(filtered, {
      finishFlush: zlib.constants.Z_SYNC_FLUSH,
      level: 9,
    });

    const be = b * BAND_ENTRY_SIZE;
    bandTable.writeUInt32LE(deflateCursor, be);
    bandTable.writeUInt32LE(comp.length, be + 4);
    bandTable.writeUInt32LE(adler, be + 8);
    bandTable.writeUInt16LE(yStart, be + 12);
    bandTable.writeUInt16LE(yCount, be + 14);

    deflateBlocks.push(comp);
    deflateCursor += comp.length;
  }

  const headerSize = 32;
  const rawPixelsOff = headerSize;
  const bandTableOff = rawPixelsOff + rawRgb.length;
  const deflateDataOff = bandTableOff + bandTable.length;

  const header = Buffer.alloc(headerSize);
  header.writeUInt32LE(TPL_MAGIC, 0);
  header.writeUInt16LE(2, 4); // version 2
  header.writeUInt16LE(0, 6); // colorMode 0 = RGB truecolor
  header.writeUInt16LE(width, 8);
  header.writeUInt16LE(height, 10);
  header.writeUInt16LE(bandHeight, 12);
  header.writeUInt16LE(bandCount, 14);
  header.writeUInt32LE(rawPixelsOff, 16);
  header.writeUInt32LE(bandTableOff, 20);
  header.writeUInt32LE(deflateDataOff, 24);
  header.writeUInt8(filterMode, 28);

  return {
    template: new Uint8Array(Buffer.concat([header, rawRgb, bandTable, ...deflateBlocks])),
    bandCount,
    deflateBytes: deflateCursor,
  };
}

// ---------------------------------------------------------------------------
// Atlas v2 Builder ("BOGA") — Sorted codepoints + fallback fonts + RGBA sprites
// ---------------------------------------------------------------------------

function xmlEscape(ch: string): string {
  if (ch === "&") return "&amp;";
  if (ch === "<") return "&lt;";
  if (ch === ">") return "&gt;";
  if (ch === '"') return "&quot;";
  if (ch === "'") return "&apos;";
  return ch;
}

interface FallbackFontEntry {
  sfnt: Buffer;
  metrics: SfntMetrics;
}

interface SpriteEntryData {
  name: string;
  width: number;
  height: number;
  data: Uint8Array;
}

function buildAtlasV2({
  Resvg,
  fontSlots,
  fontSfntByName,
  fontMetricsByName,
  fallbackFonts = [],
  codepoints = DEFAULT_CODEPOINTS,
  alphaBits = 8,
  sprites = [],
}: {
  Resvg: ResvgModule["Resvg"];
  fontSlots: AtlasFontInfo[];
  fontSfntByName: Record<string, Buffer>;
  fontMetricsByName: Record<string, SfntMetrics>;
  fallbackFonts?: FallbackFontEntry[];
  codepoints?: number[];
  alphaBits?: 4 | 8;
  sprites?: SpriteEntryData[];
}): Uint8Array {
  const sortedCps = [...new Set(codepoints)].sort((a, b) => a - b);
  const useAlpha8 = alphaBits === 8;

  const fontTableSize = fontSlots.length * FONT_ENTRY_SIZE;
  const glyphEntries: Array<{
    cp: number;
    chunkIdx: number;
    w: number;
    h: number;
    bx: number;
    by: number;
    advQ4: number;
    flags: number;
  }> = [];
  const pixelChunks: Buffer[] = [];
  const fontTable = Buffer.alloc(fontTableSize);

  const headerSize = 32;
  const fontTableOff = headerSize;
  const glyphTableOff = fontTableOff + fontTableSize;

  const pendingPixelOffsets: number[] = [];
  let glyphCursor = 0;

  for (let fi = 0; fi < fontSlots.length; fi++) {
    const slot = fontSlots[fi]!;
    const primarySfnt = fontSfntByName[slot.font];
    const primaryM = fontMetricsByName[slot.font];
    if (!primarySfnt || !primaryM) {
      throw new Error(`Unknown font reference "${slot.font}" in font slot ${fi}`);
    }

    const scale = slot.size / primaryM.unitsPerEm;
    const ascentPx = Math.round(primaryM.ascender * scale);
    const descentPx = Math.round(primaryM.descender * scale);
    const spaceAdvQ4 = Math.round(primaryM.advanceUnits(0x20) * scale * 16);
    const lsQ8 = Math.round((slot.letterSpacing ?? 0) * slot.size * 256);

    const ftOff = fi * FONT_ENTRY_SIZE;
    fontTable.writeUInt16LE(slot.size, ftOff);
    fontTable.writeUInt16LE(Math.round(slot.lineHeight), ftOff + 2);
    fontTable.writeInt16LE(ascentPx, ftOff + 4);
    fontTable.writeInt16LE(descentPx, ftOff + 6);
    fontTable.writeUInt16LE(spaceAdvQ4, ftOff + 8);
    fontTable.writeInt16LE(lsQ8, ftOff + 10);
    fontTable.writeUInt32LE(glyphCursor, ftOff + 12);

    const cw = Math.ceil(slot.size * 2.2) + 16;
    const ch = Math.ceil(slot.size * 2.0) + 16;
    const originX = Math.floor(slot.size * 0.5) + 4;
    const baselineY = Math.ceil(slot.size * 1.25) + 4;

    let addedForFont = 0;
    for (const cp of sortedCps) {
      let sfnt = primarySfnt;
      let m = primaryM;
      let useScale = scale;
      if (cp !== 0x20 && !primaryM.hasGlyph(cp)) {
        const fb = fallbackFonts.find((f) => f.metrics.hasGlyph(cp));
        if (fb) {
          sfnt = fb.sfnt;
          m = fb.metrics;
          useScale = slot.size / fb.metrics.unitsPerEm;
        }
      }

      const advQ4 = Math.round(m.advanceUnits(cp) * useScale * 16);
      if (cp === 0x20) {
        glyphEntries.push({ cp, chunkIdx: -1, w: 0, h: 0, bx: 0, by: 0, advQ4, flags: 0 });
        addedForFont++;
        continue;
      }

      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${cw}" height="${ch}" viewBox="0 0 ${cw} ${ch}">
  <text x="${originX}" y="${baselineY}" font-size="${slot.size}" font-weight="${slot.weight ?? 400}" fill="#000000">${xmlEscape(String.fromCodePoint(cp))}</text>
</svg>`;
      const rendered = new Resvg(svg, {
        font: { fontBuffers: [sfnt], loadSystemFonts: false },
        fitTo: { mode: "original" },
      }).render();
      const px = rendered.pixels;

      let minX = cw, minY = ch, maxX = -1, maxY = -1;
      for (let y = 0; y < ch; y++) {
        for (let x = 0; x < cw; x++) {
          if (px[(y * cw + x) * 4 + 3]! >= 4) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }

      if (maxX < minX) {
        glyphEntries.push({ cp, chunkIdx: -1, w: 0, h: 0, bx: 0, by: 0, advQ4, flags: 0 });
        addedForFont++;
        continue;
      }

      const w = maxX - minX + 1;
      const h = maxY - minY + 1;
      let packed: Buffer;
      if (useAlpha8) {
        packed = Buffer.alloc(w * h);
        for (let py = 0; py < h; py++) {
          for (let pxi = 0; pxi < w; pxi++) {
            packed[py * w + pxi] = px[((minY + py) * cw + (minX + pxi)) * 4 + 3]!;
          }
        }
      } else {
        packed = Buffer.alloc((w * h + 1) >> 1);
        for (let py = 0; py < h; py++) {
          for (let pxi = 0; pxi < w; pxi++) {
            const a8 = px[((minY + py) * cw + (minX + pxi)) * 4 + 3]!;
            const a4 = Math.min(15, Math.round((a8 * 15) / 255));
            const lin = py * w + pxi;
            if ((lin & 1) === 0) packed[lin >> 1] = (packed[lin >> 1] ?? 0) | (a4 << 4);
            else packed[lin >> 1] = (packed[lin >> 1] ?? 0) | a4;
          }
        }
      }

      const chunkIdx = pixelChunks.length;
      pixelChunks.push(packed);
      glyphEntries.push({
        cp,
        chunkIdx,
        w,
        h,
        bx: minX - originX,
        by: baselineY - minY,
        advQ4,
        flags: useAlpha8 ? GFLAG_ALPHA8 : 0,
      });
      addedForFont++;
    }

    fontTable.writeUInt32LE(addedForFont, ftOff + 16);
    glyphCursor += addedForFont;
  }

  // Sprite entries (straight RGBA8)
  const spriteEntries: Array<{ id: number; chunkIdx: number; w: number; h: number }> = [];
  for (let i = 0; i < sprites.length; i++) {
    const sp = sprites[i]!;
    const chunkIdx = pixelChunks.length;
    pixelChunks.push(Buffer.from(sp.data));
    spriteEntries.push({ id: i, chunkIdx, w: sp.width, h: sp.height });
  }

  const glyphTableSize = glyphEntries.length * GLYPH_ENTRY_SIZE;
  const spriteTableOff = glyphTableOff + glyphTableSize;
  const spriteTableSize = spriteEntries.length * SPRITE_ENTRY_SIZE;
  const pixelDataOff = spriteTableOff + spriteTableSize;

  let pixCursor = pixelDataOff;
  for (const chunk of pixelChunks) {
    pendingPixelOffsets.push(pixCursor);
    pixCursor += chunk.length;
  }

  const glyphTable = Buffer.alloc(glyphTableSize);
  for (let i = 0; i < glyphEntries.length; i++) {
    const g = glyphEntries[i]!;
    const o = i * GLYPH_ENTRY_SIZE;
    glyphTable.writeUInt32LE(g.cp, o);
    glyphTable.writeUInt32LE(g.chunkIdx >= 0 ? pendingPixelOffsets[g.chunkIdx]! : 0, o + 4);
    glyphTable.writeUInt8(g.w, o + 8);
    glyphTable.writeUInt8(g.h, o + 9);
    glyphTable.writeInt8(Math.max(-128, Math.min(127, g.bx)), o + 10);
    glyphTable.writeInt8(Math.max(-128, Math.min(127, g.by)), o + 11);
    glyphTable.writeUInt16LE(g.advQ4, o + 12);
    glyphTable.writeUInt8(g.flags, o + 14);
  }

  const spriteTable = Buffer.alloc(spriteTableSize);
  for (let i = 0; i < spriteEntries.length; i++) {
    const sp = spriteEntries[i]!;
    const o = i * SPRITE_ENTRY_SIZE;
    spriteTable.writeUInt32LE(sp.id, o);
    spriteTable.writeUInt32LE(pendingPixelOffsets[sp.chunkIdx]!, o + 4);
    spriteTable.writeUInt16LE(sp.w, o + 8);
    spriteTable.writeUInt16LE(sp.h, o + 10);
  }

  const header = Buffer.alloc(headerSize);
  header.writeUInt32LE(ATLAS_MAGIC, 0);
  header.writeUInt16LE(2, 4); // version 2
  header.writeUInt16LE(fontSlots.length, 6);
  header.writeUInt32LE(glyphEntries.length, 8);
  header.writeUInt32LE(fontTableOff, 12);
  header.writeUInt32LE(glyphTableOff, 16);
  header.writeUInt16LE(spriteEntries.length, 20);
  header.writeUInt32LE(spriteTableOff, 24);
  header.writeUInt32LE(pixelDataOff, 28);

  return new Uint8Array(
    Buffer.concat([header, fontTable, glyphTable, spriteTable, ...pixelChunks]),
  );
}

// ---------------------------------------------------------------------------
// Public compileTemplate API
// ---------------------------------------------------------------------------

/**
 * Compile a `cf-og` v2 template from either:
 *   - a declarative/JSX element tree (`tree`), OR
 *   - an HTML string with inline CSS (`templateHtml`)
 * combined with optional static SVG chrome (`templateSvg` or inline `<svg>`),
 * fonts, fallback fonts, curated RGBA sprites, and Unicode codepoints.
 */
export async function compileTemplate(spec: TemplateSpec): Promise<CompiledAssets> {
  const Resvg = await ensureResvg();
  const {
    width = 1200,
    height = 630,
    bandHeight = 16,
    filterMode = "none",
    alphaBits = 8,
    backgroundColor = "#ffffff",
    debugColor = "#c8431a",
  } = spec;

  // 1. Parse fonts & fallback fonts
  const fontSfntByName: Record<string, Buffer> = {};
  const fontMetricsByName: Record<string, SfntMetrics> = {};
  const allFontBuffers: Buffer[] = [];
  const fontNames = Object.keys(spec.fonts ?? {});
  if (fontNames.length === 0) {
    throw new Error("compileTemplate requires at least one font in `spec.fonts`");
  }
  for (const [name, data] of Object.entries(spec.fonts)) {
    const sfnt = woffToSfnt(data);
    fontSfntByName[name] = sfnt;
    fontMetricsByName[name] = parseSfntMetrics(sfnt);
    allFontBuffers.push(sfnt);
  }

  const fallbackFonts: FallbackFontEntry[] = [];
  for (const fb of spec.fallbackFonts ?? []) {
    const sfnt = woffToSfnt(fb);
    fallbackFonts.push({ sfnt, metrics: parseSfntMetrics(sfnt) });
    allFontBuffers.push(sfnt);
  }

  // 2. Resolve authoring input (templateHtml vs tree)
  let tree = spec.tree;
  let embeddedSvgs: string[] = [];
  if (!tree && spec.templateHtml) {
    const parsed = parseTemplateHtml(spec.templateHtml);
    tree = parsed.tree;
    embeddedSvgs = parsed.staticSvgs;
  }
  if (!tree) {
    throw new Error("compileTemplate requires either `spec.tree` or `spec.templateHtml`");
  }

  // 3. Rasterize static chrome SVG -> banded template.bin ("BOGT" v2)
  let staticSvg = spec.templateSvg ?? "";
  if (!staticSvg) {
    const inner = embeddedSvgs.join("\n");
    staticSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect width="${width}" height="${height}" fill="${backgroundColor}"/>
  ${inner}
</svg>`;
  } else if (embeddedSvgs.length > 0) {
    staticSvg = staticSvg.replace("</svg>", `${embeddedSvgs.join("\n")}\n</svg>`);
  }

  const chromeRendered = new Resvg(staticSvg, {
    font: { fontBuffers: allFontBuffers, loadSystemFonts: false },
    fitTo: { mode: "width", value: width },
  }).render();
  const fMode = filterMode === "sub" ? 1 : 0;
  const { template, bandCount, deflateBytes } = buildTemplateBin(
    chromeRendered.pixels,
    width,
    height,
    bandHeight,
    fMode,
    parseColorRgba(backgroundColor),
  );

  // 4. Rasterize curated SVG/RGBA sprites for atlas.bin
  const spriteList: SpriteEntryData[] = [];
  const spriteIndexByName = new Map<string, number>();
  for (const [name, entry] of Object.entries(spec.sprites ?? {})) {
    spriteIndexByName.set(name, spriteList.length);
    if (typeof entry === "string" || "svg" in entry) {
      const svg = typeof entry === "string" ? entry : entry.svg;
      const targetW = typeof entry === "object" ? entry.width : undefined;
      const fitTo: { mode: "original" } | { mode: "width"; value: number } = targetW
        ? { mode: "width", value: targetW }
        : { mode: "original" };
      const r = new Resvg(svg, {
        font: { fontBuffers: allFontBuffers, loadSystemFonts: false },
        fitTo,
      }).render();
      spriteList.push({ name, width: r.width, height: r.height, data: r.pixels });
    } else if ("data" in entry && entry.width && entry.height) {
      spriteList.push({
        name,
        width: entry.width,
        height: entry.height,
        data: new Uint8Array(entry.data),
      });
    } else {
      throw new Error(`Invalid sprite "${name}": expected SVG string or { width, height, data }`);
    }
  }

  // 5. Compile tree into BFS flat Mini-Flex IR ("BOGF" v2)
  const {
    manifest,
    fontSlotList,
    slotNames,
    slotKinds,
    nodeIndexByName,
    nodeCount,
  } = compileTreeToIR({
    tree,
    width,
    height,
    bandHeight,
    debugColor,
    fontNames,
    fontSlotsSpec: spec.fontSlots,
    spriteIndexByName,
  });

  // 6. Build sorted-codepoint Atlas v2 ("BOGA" v2)
  const atlas = buildAtlasV2({
    Resvg,
    fontSlots: fontSlotList,
    fontSfntByName,
    fontMetricsByName,
    fallbackFonts,
    codepoints: spec.codepoints ?? DEFAULT_CODEPOINTS,
    alphaBits,
    sprites: spriteList,
  });

  const spritesMeta: Record<string, number> = {};
  for (const [k, v] of spriteIndexByName.entries()) spritesMeta[k] = v;

  const meta: CompiledTemplateMeta = {
    version: 2,
    colorMode: "rgb",
    width,
    height,
    bandHeight,
    bandCount,
    filterMode: fMode === 1 ? "sub" : "none",
    nodeCount,
    slots: slotNames,
    slotKinds,
    nodes: nodeIndexByName,
    sprites: spritesMeta,
    fontSlots: fontSlotList.length,
    fonts: fontSlotList,
    templateDeflateBytes: deflateBytes,
  };

  return {
    template,
    atlas,
    manifest,
    meta,
    writeTo(outDir: string): void {
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(path.join(outDir, "template.bin"), template);
      fs.writeFileSync(path.join(outDir, "atlas.bin"), atlas);
      fs.writeFileSync(path.join(outDir, "manifest.bin"), manifest);
      fs.writeFileSync(path.join(outDir, "meta.json"), JSON.stringify(meta, null, 2));
    },
  };
}

export interface BackgroundTemplateResult {
  template: Uint8Array;
  width: number;
  height: number;
  bandHeight: number;
  bandCount: number;
  filterMode: "none" | "sub";
  templateDeflateBytes: number;
}

/**
 * Pre-rasterize and pre-deflate a static SVG background into a dirty-band
 * `template.bin` ("BOGT" v2) for use with `createHtmlRenderer({ template })`.
 */
export async function buildBackgroundTemplate(spec: {
  svg: string;
  width?: number;
  height?: number;
  bandHeight?: number;
  filterMode?: "none" | "sub";
  backgroundColor?: string;
  fonts?: Record<string, Uint8Array | ArrayBuffer>;
  fallbackFonts?: Array<Uint8Array | ArrayBuffer>;
}): Promise<BackgroundTemplateResult> {
  const Resvg = await ensureResvg();
  const {
    svg,
    width = 1200,
    height = 630,
    bandHeight = 16,
    filterMode = "none",
    backgroundColor = "#ffffff",
  } = spec;

  const fontBuffers: Buffer[] = [];
  for (const data of Object.values(spec.fonts ?? {})) {
    fontBuffers.push(woffToSfnt(data));
  }
  for (const fb of spec.fallbackFonts ?? []) {
    fontBuffers.push(woffToSfnt(fb));
  }

  const rendered = new Resvg(svg, {
    font: { fontBuffers, loadSystemFonts: false },
    fitTo: { mode: "width", value: width },
  }).render();

  let pixels = rendered.pixels;
  if (rendered.width !== width || rendered.height !== height) {
    const bgRgba = parseColorRgba(backgroundColor);
    const bgr = bgRgba & 0xff;
    const bgg = (bgRgba >>> 8) & 0xff;
    const bgb = (bgRgba >>> 16) & 0xff;
    const bga = (bgRgba >>> 24) & 0xff;
    const canvas = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      const o = i * 4;
      canvas[o] = bgr;
      canvas[o + 1] = bgg;
      canvas[o + 2] = bgb;
      canvas[o + 3] = bga;
    }
    const copyW = Math.min(width, rendered.width);
    const copyH = Math.min(height, rendered.height);
    for (let y = 0; y < copyH; y++) {
      const srcOff = y * rendered.width * 4;
      const dstOff = y * width * 4;
      canvas.set(rendered.pixels.subarray(srcOff, srcOff + copyW * 4), dstOff);
    }
    pixels = canvas;
  }

  const fMode = filterMode === "sub" ? 1 : 0;
  const { template, bandCount, deflateBytes } = buildTemplateBin(
    pixels,
    width,
    height,
    bandHeight,
    fMode,
    parseColorRgba(backgroundColor),
  );

  return {
    template,
    width,
    height,
    bandHeight,
    bandCount,
    filterMode: fMode === 1 ? "sub" : "none",
    templateDeflateBytes: deflateBytes,
  };
}

/**
 * Build a standalone reusable font + sprite atlas (`atlas.bin` + `meta`)
 * for dynamic per-request HTML/CSS mode without requiring a static `template.bin`.
 */
export async function buildFontAtlas(spec: {
  fonts: Record<string, Uint8Array | ArrayBuffer>;
  fallbackFonts?: Array<Uint8Array | ArrayBuffer>;
  fontSlots: Record<string, FontSlotSpec>;
  sprites?: Record<string, SpriteInput>;
  codepoints?: number[];
  alphaBits?: 4 | 8;
  bandHeight?: number;
}): Promise<{ atlas: Uint8Array; meta: Partial<CompiledTemplateMeta> }> {
  const Resvg = await ensureResvg();
  const { alphaBits = 8, bandHeight = 16 } = spec;
  const fontSfntByName: Record<string, Buffer> = {};
  const fontMetricsByName: Record<string, SfntMetrics> = {};
  const allFontBuffers: Buffer[] = [];
  for (const [name, data] of Object.entries(spec.fonts ?? {})) {
    const sfnt = woffToSfnt(data);
    fontSfntByName[name] = sfnt;
    fontMetricsByName[name] = parseSfntMetrics(sfnt);
    allFontBuffers.push(sfnt);
  }
  const fallbackFonts: FallbackFontEntry[] = [];
  for (const fb of spec.fallbackFonts ?? []) {
    const sfnt = woffToSfnt(fb);
    fallbackFonts.push({ sfnt, metrics: parseSfntMetrics(sfnt) });
    allFontBuffers.push(sfnt);
  }
  const fontSlotList: AtlasFontInfo[] = Object.values(spec.fontSlots ?? {}).map((cfg) => ({
    font: cfg.font,
    size: Math.round(cfg.size),
    weight: cfg.weight ?? 400,
    lineHeight: cfg.lineHeight != null ? Math.round(cfg.lineHeight) : Math.round(cfg.size * 1.2),
    letterSpacing: cfg.letterSpacing ?? 0,
  }));
  const spriteList: SpriteEntryData[] = [];
  const spritesMeta: Record<string, number> = {};
  for (const [name, entry] of Object.entries(spec.sprites ?? {})) {
    spritesMeta[name] = spriteList.length;
    if (typeof entry === "string" || "svg" in entry) {
      const svg = typeof entry === "string" ? entry : entry.svg;
      const targetW = typeof entry === "object" ? entry.width : undefined;
      const fitTo: { mode: "original" } | { mode: "width"; value: number } = targetW
        ? { mode: "width", value: targetW }
        : { mode: "original" };
      const r = new Resvg(svg, {
        font: { fontBuffers: allFontBuffers, loadSystemFonts: false },
        fitTo,
      }).render();
      spriteList.push({ name, width: r.width, height: r.height, data: r.pixels });
    } else if ("data" in entry && entry.width && entry.height) {
      spriteList.push({
        name,
        width: entry.width,
        height: entry.height,
        data: new Uint8Array(entry.data),
      });
    }
  }
  const atlas = buildAtlasV2({
    Resvg,
    fontSlots: fontSlotList,
    fontSfntByName,
    fontMetricsByName,
    fallbackFonts,
    codepoints: spec.codepoints ?? DEFAULT_CODEPOINTS,
    alphaBits,
    sprites: spriteList,
  });
  const meta: Partial<CompiledTemplateMeta> = {
    version: 2,
    colorMode: "rgb",
    bandHeight,
    fonts: fontSlotList,
    fontSlots: fontSlotList.length,
    sprites: spritesMeta,
  };
  return { atlas, meta };
}
