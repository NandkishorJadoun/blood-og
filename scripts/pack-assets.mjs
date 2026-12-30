import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { Resvg, initWasm } = require("@resvg/resvg-wasm");

const WIDTH = 1200;
const HEIGHT = 630;
const ROW_STRIDE = 1 + WIDTH;
const RAW_LEN = HEIGHT * ROW_STRIDE; // 756,630

const THEME = {
  page: [0xf7, 0xf4, 0xee], // #f7f4ee
  surface: [0xff, 0xfd, 0xf9], // #fffdf9
  ink: [0x18, 0x16, 0x15], // #181615
  muted: [0x64, 0x5e, 0x56], // #645e56
  line: [0xde, 0xd7, 0xca], // #ded7ca
  lineSoft: [0xea, 0xe4, 0xd9], // #eae4d9
  accent: [0xc8, 0x43, 0x1a], // #c8431a
  accentText: [0xa9, 0x35, 0x11], // #a93511
  accentSoft: [0xf5, 0xe6, 0xdc], // #f5e6dc
  onAccent: [0xff, 0xfd, 0xf9], // #fffdf9
};

// ---------------------------------------------------------------------------
// Minimal WOFF -> SFNT (TTF/OTF) decoder
// ---------------------------------------------------------------------------

function woffToSfnt(woffBuf) {
  const buf = Buffer.from(woffBuf);
  const sig = buf.readUInt32BE(0);
  if (sig !== 0x774f4646) {
    throw new Error(`Expected WOFF magic 'wOFF', got 0x${sig.toString(16)}`);
  }
  const flavor = buf.readUInt32BE(4);
  const numTables = buf.readUInt16BE(12);

  const tables = [];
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

  // Sort tables by tag (SFNT spec requirement)
  tables.sort((a, b) => a.tag - b.tag);

  // Compute SFNT header fields
  let maxPower2 = 1;
  let entrySelector = 0;
  while (maxPower2 * 2 <= numTables) {
    maxPower2 *= 2;
    entrySelector++;
  }
  const searchRange = maxPower2 * 16;
  const rangeShift = numTables * 16 - searchRange;

  const headerSize = 12 + numTables * 16;
  let dataOffset = headerSize;
  const offsets = [];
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
    const t = tables[i];
    const rec = 12 + i * 16;
    out.writeUInt32BE(t.tag, rec);
    out.writeUInt32BE(t.origChecksum, rec + 4);
    out.writeUInt32BE(offsets[i], rec + 8);
    out.writeUInt32BE(t.origLength, rec + 12);
    t.raw.copy(out, offsets[i]);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Minimal SFNT metrics parser (head, hhea, hmtx, cmap format 4)
// ---------------------------------------------------------------------------

function parseSfntMetrics(sfnt) {
  const numTables = sfnt.readUInt16BE(4);
  const tables = new Map();
  for (let i = 0; i < numTables; i++) {
    const rec = 12 + i * 16;
    const tag = sfnt.toString("ascii", rec, rec + 4);
    const offset = sfnt.readUInt32BE(rec + 8);
    const length = sfnt.readUInt32BE(rec + 12);
    tables.set(tag, sfnt.subarray(offset, offset + length));
  }

  const head = tables.get("head");
  const hhea = tables.get("hhea");
  const hmtx = tables.get("hmtx");
  const cmap = tables.get("cmap");

  const unitsPerEm = head.readUInt16BE(18);
  const ascender = hhea.readInt16BE(4);
  const descender = hhea.readInt16BE(6);
  const numberOfHMetrics = hhea.readUInt16BE(34);

  // Parse cmap format 4 subtable (prefer platform 3 encoding 1, or platform 0)
  const numSub = cmap.readUInt16BE(2);
  let subOffset = -1;
  for (let i = 0; i < numSub; i++) {
    const r = 4 + i * 8;
    const platformId = cmap.readUInt16BE(r);
    const encodingId = cmap.readUInt16BE(r + 2);
    const off = cmap.readUInt32BE(r + 4);
    const fmt = cmap.readUInt16BE(off);
    if (fmt === 4 && ((platformId === 3 && encodingId === 1) || platformId === 0)) {
      subOffset = off;
      if (platformId === 3) break;
    }
  }
  if (subOffset < 0) throw new Error("No cmap format 4 subtable found");

  const segCount = cmap.readUInt16BE(subOffset + 6) / 2;
  const endCodeOff = subOffset + 14;
  const startCodeOff = endCodeOff + segCount * 2 + 2;
  const idDeltaOff = startCodeOff + segCount * 2;
  const idRangeOff = idDeltaOff + segCount * 2;

  function codepointToGlyphId(cp) {
    for (let i = 0; i < segCount; i++) {
      const end = cmap.readUInt16BE(endCodeOff + i * 2);
      if (cp <= end) {
        const start = cmap.readUInt16BE(startCodeOff + i * 2);
        if (cp < start) return 0;
        const delta = cmap.readInt16BE(idDeltaOff + i * 2);
        const rangeOffset = cmap.readUInt16BE(idRangeOff + i * 2);
        if (rangeOffset === 0) {
          return (cp + delta) & 0xffff;
        }
        const glyphIdxAddr = idRangeOff + i * 2 + rangeOffset + (cp - start) * 2;
        const gid = cmap.readUInt16BE(glyphIdxAddr);
        return gid === 0 ? 0 : (gid + delta) & 0xffff;
      }
    }
    return 0;
  }

  function advanceUnits(cp) {
    const gid = codepointToGlyphId(cp);
    const idx = gid < numberOfHMetrics ? gid : numberOfHMetrics - 1;
    return hmtx.readUInt16BE(idx * 4);
  }

  return { unitsPerEm, ascender, descender, advanceUnits };
}

// ---------------------------------------------------------------------------
// Palette builder (256 RGB entries)
// ---------------------------------------------------------------------------

function blendRgb(fg, bg, alpha) {
  return [
    Math.round(fg[0] * alpha + bg[0] * (1 - alpha)),
    Math.round(fg[1] * alpha + bg[1] * (1 - alpha)),
    Math.round(fg[2] * alpha + bg[2] * (1 - alpha)),
  ];
}

function addRamp(palette, fg, bg) {
  for (let i = 0; i < 16; i++) {
    palette.push(blendRgb(fg, bg, i / 15));
  }
}

function buildBasePalette() {
  const pal = [];
  // 0..15: ink on surface (title, header)
  addRamp(pal, THEME.ink, THEME.surface);
  // 16..31: muted on surface (description, host)
  addRamp(pal, THEME.muted, THEME.surface);
  // 32..47: accentText on surface (subtitle)
  addRamp(pal, THEME.accentText, THEME.surface);
  // 48..63: accentText on accentSoft (eyebrow text)
  addRamp(pal, THEME.accentText, THEME.accentSoft);
  // 64..79: ink on page (pill text)
  addRamp(pal, THEME.ink, THEME.page);
  // 80..95: line on surface (pill border AA)
  addRamp(pal, THEME.line, THEME.surface);
  // 96..111: accentSoft on surface (eyebrow rounded corners AA)
  addRamp(pal, THEME.accentSoft, THEME.surface);
  // 112..127: page on surface (pill outer corners AA)
  addRamp(pal, THEME.page, THEME.surface);

  // 128..134: exact solid tokens
  pal.push(THEME.page); // 128
  pal.push(THEME.surface); // 129
  pal.push(THEME.line); // 130
  pal.push(THEME.lineSoft); // 131
  pal.push(THEME.accent); // 132
  pal.push(THEME.accentSoft); // 133
  pal.push(THEME.onAccent); // 134

  return pal; // 135 entries so far, leaving 121 for template chrome
}

function rgbDist2(a, b) {
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  return dr * dr + dg * dg + db * db;
}

function nearestPaletteIndex(pal, rgb) {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < pal.length; i++) {
    const d = rgbDist2(pal[i], rgb);
    if (d < bestD) {
      bestD = d;
      best = i;
      if (d === 0) break;
    }
  }
  return best;
}

// Quantize RGBA template image to the 256-entry palette using reserved ramps
// plus up to 121 median-cut-like (frequency + RGB-bucket) entries for the
// radial gradient and drop shadow.
function quantizeTemplate(rgba, basePal) {
  const maxExtra = 256 - basePal.length;
  const pal = basePal.map((c) => [...c]);

  // Count colors after snapping close-to-base colors directly to basePal,
  // and gently quantizing background gradient colors to 2-bit steps per channel
  // so LZ77 compresses smooth gradients much better with no visible banding.
  const counts = new Map();
  for (let i = 0; i < WIDTH * HEIGHT; i++) {
    const off = i * 4;
    const r = rgba[off];
    const g = rgba[off + 1];
    const b = rgba[off + 2];
    // Snap near-exact base tokens first
    if (nearestPaletteIndex(basePal, [r, g, b]) >= 0) {
      const idx = nearestPaletteIndex(basePal, [r, g, b]);
      if (rgbDist2(basePal[idx], [r, g, b]) <= 4) continue;
    }
    // Quantize remaining chrome colors to step 2 (reduces 1-LSB noise)
    const qr = r & 0xfe;
    const qg = g & 0xfe;
    const qb = b & 0xfe;
    const key = (qr << 16) | (qg << 8) | qb;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  // Pick top frequent unique colors until palette is full.
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  for (const [key] of sorted) {
    if (pal.length >= 256) break;
    const rgb = [(key >> 16) & 0xff, (key >> 8) & 0xff, key & 0xff];
    const existing = nearestPaletteIndex(pal, rgb);
    if (rgbDist2(pal[existing], rgb) > 6) {
      pal.push(rgb);
    }
  }
  while (pal.length < 256) {
    pal.push(THEME.page);
  }

  // Map every pixel to nearest palette index (with memo cache for speed)
  const raw = new Uint8Array(RAW_LEN);
  const cache = new Map();
  for (let y = 0; y < HEIGHT; y++) {
    const rowOut = y * ROW_STRIDE;
    raw[rowOut] = 0; // PNG filter byte 0 (None)
    for (let x = 0; x < WIDTH; x++) {
      const off = (y * WIDTH + x) * 4;
      const r = rgba[off];
      const g = rgba[off + 1];
      const b = rgba[off + 2];
      const key = (r << 16) | (g << 8) | b;
      let idx = cache.get(key);
      if (idx === undefined) {
        idx = nearestPaletteIndex(pal, [r, g, b]);
        cache.set(key, idx);
      }
      raw[rowOut + 1 + x] = idx;
    }
  }

  const palBytes = new Uint8Array(256 * 3);
  for (let i = 0; i < 256; i++) {
    palBytes[i * 3] = pal[i][0];
    palBytes[i * 3 + 1] = pal[i][1];
    palBytes[i * 3 + 2] = pal[i][2];
  }

  return { raw, palBytes, extraColorsUsed: Math.min(sorted.length, maxExtra) };
}

// ---------------------------------------------------------------------------
// Static card template SVG (matches src/lib/og-template.ts pixel-for-pixel)
// ---------------------------------------------------------------------------

function buildTemplateSvg() {
  // Card: 1080x538 centered in 1200x630 -> x=60, y=46
  // Card padding: 40px top/bottom, 48px left/right -> inner x=108..1092, y=86..544
  // Badge: 44x44 at (108, 86), rx=10, fill=#c8431a, text="r/" Newsreader 600 24px
  // Brand: "Indian Subreddits" at x=166, baseline ~116, Newsreader 600 26px
  // Footer divider: y=491 (paddingTop=22 above footer row ~31px tall), x=108..1092
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <defs>
    <radialGradient id="glow" cx="50%" cy="-10%" r="65%" gradientUnits="objectBoundingBox">
      <stop offset="0%" stop-color="#c8431a" stop-opacity="0.14"/>
      <stop offset="100%" stop-color="#f7f4ee" stop-opacity="0"/>
    </radialGradient>
    <filter id="cardShadow" x="-10%" y="-10%" width="120%" height="125%">
      <feDropShadow dx="0" dy="12" stdDeviation="16" flood-color="#181615" flood-opacity="0.06"/>
    </filter>
  </defs>
  <rect width="1200" height="630" fill="#f7f4ee"/>
  <rect width="1200" height="630" fill="url(#glow)"/>
  <rect x="60" y="46" width="1080" height="538" rx="16" ry="16"
        fill="#fffdf9" stroke="#ded7ca" stroke-width="1.5" filter="url(#cardShadow)"/>
  <!-- r/ badge -->
  <rect x="108" y="86" width="44" height="44" rx="10" ry="10" fill="#c8431a"/>
  <text x="130" y="117" text-anchor="middle"
        font-family="Newsreader" font-size="24" font-weight="600" fill="#fffdf9">r/</text>
  <!-- Brand title -->
  <text x="166" y="117"
        font-family="Newsreader" font-size="26" font-weight="600" letter-spacing="-0.26" fill="#181615">Indian Subreddits</text>
  <!-- Footer divider -->
  <line x1="108" y1="491" x2="1092" y2="491" stroke="#eae4d9" stroke-width="1.5"/>
</svg>`;
}

// ---------------------------------------------------------------------------
// Glyph atlas rasterizer (4-bit alpha, tight bounding boxes)
// ---------------------------------------------------------------------------

function xmlEscape(ch) {
  if (ch === "&") return "&amp;";
  if (ch === "<") return "&lt;";
  if (ch === ">") return "&gt;";
  if (ch === '"') return "&quot;";
  if (ch === "'") return "&apos;";
  return ch;
}

const CODEPOINTS = [];
for (let cp = 0x20; cp <= 0x7e; cp++) CODEPOINTS.push(cp);
CODEPOINTS.push(0x00b7); // · (index 95)
CODEPOINTS.push(0x2026); // … (index 96)

const FONT_SLOTS = [
  { key: "newsreader", family: "Newsreader", weight: 600, size: 60, lineHeight: 65, letterSpacing: -0.02 },
  { key: "newsreader", family: "Newsreader", weight: 600, size: 52, lineHeight: 56, letterSpacing: -0.02 },
  { key: "newsreader", family: "Newsreader", weight: 600, size: 44, lineHeight: 48, letterSpacing: -0.02 },
  { key: "jakarta", family: "Plus Jakarta Sans", weight: 400, size: 25, lineHeight: 36, letterSpacing: 0.0 },
  { key: "mono", family: "IBM Plex Mono", weight: 500, size: 15, lineHeight: 20, letterSpacing: 0.0 },
  { key: "mono", family: "IBM Plex Mono", weight: 500, size: 16, lineHeight: 22, letterSpacing: 0.0 },
  { key: "mono", family: "IBM Plex Mono", weight: 500, size: 17, lineHeight: 22, letterSpacing: 0.02 },
];

function buildAtlas(fontBuffersByKey, fontMetrics) {
  const fontTableSize = FONT_SLOTS.length * 16;
  const totalGlyphs = FONT_SLOTS.length * CODEPOINTS.length;
  const glyphTableSize = totalGlyphs * 12;
  const headerSize = 16;
  const pixelStart = headerSize + fontTableSize + glyphTableSize;

  const fontTable = Buffer.alloc(fontTableSize);
  const glyphTable = Buffer.alloc(glyphTableSize);
  const pixelChunks = [];
  let pixelCursor = pixelStart;
  let glyphIdx = 0;

  for (let fi = 0; fi < FONT_SLOTS.length; fi++) {
    const slot = FONT_SLOTS[fi];
    const m = fontMetrics[slot.key];
    const scale = slot.size / m.unitsPerEm;
    const ascentPx = Math.round(m.ascender * scale);
    const descentPx = Math.round(m.descender * scale);
    const spaceAdvQ4 = Math.round(m.advanceUnits(0x20) * scale * 16);
    const lsQ8 = Math.round(slot.letterSpacing * slot.size * 256);

    const ftOff = fi * 16;
    fontTable.writeUInt16LE(slot.size, ftOff);
    fontTable.writeUInt16LE(slot.lineHeight, ftOff + 2);
    fontTable.writeInt16LE(ascentPx, ftOff + 4);
    fontTable.writeInt16LE(descentPx, ftOff + 6);
    fontTable.writeUInt16LE(spaceAdvQ4, ftOff + 8);
    fontTable.writeInt16LE(lsQ8, ftOff + 10);
    fontTable.writeUInt16LE(glyphIdx, ftOff + 12);
    fontTable.writeUInt16LE(CODEPOINTS.length, ftOff + 14);

    // Scratch canvas wide/tall enough for largest glyph (60px Newsreader)
    const cw = Math.ceil(slot.size * 2.2) + 16;
    const ch = Math.ceil(slot.size * 2.0) + 16;
    const originX = Math.floor(slot.size * 0.5) + 4;
    const baselineY = Math.ceil(slot.size * 1.25) + 4;

    for (let gi = 0; gi < CODEPOINTS.length; gi++) {
      const cp = CODEPOINTS[gi];
      const chStr = String.fromCodePoint(cp);
      const advQ4 = Math.round(m.advanceUnits(cp) * scale * 16);

      const gOff = (glyphIdx + gi) * 12;
      if (cp === 0x20) {
        glyphTable.writeUInt32LE(0, gOff);
        glyphTable.writeUInt8(0, gOff + 4);
        glyphTable.writeUInt8(0, gOff + 5);
        glyphTable.writeInt8(0, gOff + 6);
        glyphTable.writeInt8(0, gOff + 7);
        glyphTable.writeUInt16LE(advQ4, gOff + 8);
        glyphTable.writeUInt16LE(0, gOff + 10);
        continue;
      }

      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${cw}" height="${ch}" viewBox="0 0 ${cw} ${ch}">
  <text x="${originX}" y="${baselineY}" font-size="${slot.size}" font-weight="${slot.weight}" fill="#000000">${xmlEscape(chStr)}</text>
</svg>`;
      const resvg = new Resvg(svg, {
        font: {
          fontBuffers: [fontBuffersByKey[slot.key]],
          loadSystemFonts: false,
        },
        fitTo: { mode: "original" },
      });
      const rendered = resvg.render();
      const px = rendered.pixels;

      // Find tight non-zero alpha bounding box
      let minX = cw;
      let minY = ch;
      let maxX = -1;
      let maxY = -1;
      for (let y = 0; y < ch; y++) {
        for (let x = 0; x < cw; x++) {
          const a = px[(y * cw + x) * 4 + 3];
          if (a >= 8) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }

      if (maxX < minX) {
        glyphTable.writeUInt32LE(0, gOff);
        glyphTable.writeUInt8(0, gOff + 4);
        glyphTable.writeUInt8(0, gOff + 5);
        glyphTable.writeInt8(0, gOff + 6);
        glyphTable.writeInt8(0, gOff + 7);
        glyphTable.writeUInt16LE(advQ4, gOff + 8);
        glyphTable.writeUInt16LE(0, gOff + 10);
        continue;
      }

      const w = maxX - minX + 1;
      const h = maxY - minY + 1;
      const bearingX = minX - originX;
      const bearingY = baselineY - minY; // distance UP from baseline to top edge
      const numPx = w * h;
      const packedLen = (numPx + 1) >> 1;
      const packed = Buffer.alloc(packedLen);

      for (let py = 0; py < h; py++) {
        for (let px_i = 0; px_i < w; px_i++) {
          const a8 = px[((minY + py) * cw + (minX + px_i)) * 4 + 3];
          const a4 = Math.min(15, Math.round((a8 * 15) / 255));
          const lin = py * w + px_i;
          const byteIdx = lin >> 1;
          if ((lin & 1) === 0) {
            packed[byteIdx] |= a4 << 4;
          } else {
            packed[byteIdx] |= a4;
          }
        }
      }

      glyphTable.writeUInt32LE(pixelCursor, gOff);
      glyphTable.writeUInt8(w, gOff + 4);
      glyphTable.writeUInt8(h, gOff + 5);
      glyphTable.writeInt8(bearingX, gOff + 6);
      glyphTable.writeInt8(bearingY, gOff + 7);
      glyphTable.writeUInt16LE(advQ4, gOff + 8);
      glyphTable.writeUInt16LE(0, gOff + 10);

      pixelChunks.push(packed);
      pixelCursor += packedLen;
    }

    glyphIdx += CODEPOINTS.length;
  }

  const header = Buffer.alloc(headerSize);
  header.writeUInt32LE(0x41474f42, 0); // "BOGA"
  header.writeUInt32LE(FONT_SLOTS.length, 4);
  header.writeUInt32LE(totalGlyphs, 8);
  header.writeUInt32LE(pixelStart, 12);

  return Buffer.concat([header, fontTable, glyphTable, ...pixelChunks]);
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  const resvgWasmPath = path.join(
    path.dirname(require.resolve("@resvg/resvg-wasm")),
    "index_bg.wasm",
  );
  await initWasm(fs.readFileSync(resvgWasmPath));

  const fontsDir = "assets/fonts";
  const newsreaderSfnt = woffToSfnt(fs.readFileSync(path.join(fontsDir, "newsreader-latin-600-normal.woff")));
  const jakartaSfnt = woffToSfnt(fs.readFileSync(path.join(fontsDir, "plus-jakarta-sans-latin-400-normal.woff")));
  const monoSfnt = woffToSfnt(fs.readFileSync(path.join(fontsDir, "ibm-plex-mono-latin-500-normal.woff")));

  const fontBuffers = [newsreaderSfnt, jakartaSfnt, monoSfnt];
  const fontMetrics = {
    newsreader: parseSfntMetrics(newsreaderSfnt),
    jakarta: parseSfntMetrics(jakartaSfnt),
    mono: parseSfntMetrics(monoSfnt),
  };

  // 1. Render static template SVG -> RGBA -> quantized 8-bit indexed template.bin + palette.bin
  const svg = buildTemplateSvg();
  const resvg = new Resvg(svg, {
    font: { fontBuffers, loadSystemFonts: false },
    fitTo: { mode: "width", value: WIDTH },
  });
  const rendered = resvg.render();
  const basePal = buildBasePalette();
  const { raw, palBytes, extraColorsUsed } = quantizeTemplate(rendered.pixels, basePal);

  // 2. Rasterize glyph atlas (pass each slot's exact single font buffer so resvg never falls back)
  const atlas = buildAtlas(
    { newsreader: newsreaderSfnt, jakarta: jakartaSfnt, mono: monoSfnt },
    fontMetrics,
  );

  // 3. Write outputs
  const outDir = "assets/out";
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, "template.bin"), raw);
  fs.writeFileSync(path.join(outDir, "palette.bin"), palBytes);
  fs.writeFileSync(path.join(outDir, "atlas.bin"), atlas);

  console.log(`Packed assets into ${outDir}/:`);
  console.log(`  template.bin : ${raw.length.toLocaleString()} B (${WIDTH}x${HEIGHT} + filter byte, ${extraColorsUsed} chrome colors)`);
  console.log(`  palette.bin  : ${palBytes.length.toLocaleString()} B (256 RGB entries, 8 x 16-step AA ramps)`);
  console.log(
    `  atlas.bin    : ${atlas.length.toLocaleString()} B (${zlib.gzipSync(atlas).length.toLocaleString()} B gzip, ${FONT_SLOTS.length} font slots x ${CODEPOINTS.length} glyphs)`,
  );
  console.log(
    `  template.bin gzip: ${zlib.gzipSync(raw).length.toLocaleString()} B`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
