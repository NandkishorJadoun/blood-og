import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import crypto from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { Resvg, initWasm } = require("@resvg/resvg-wasm");

let resvgReady = false;
async function ensureResvg() {
  if (resvgReady) return;
  const wasmPath = path.join(
    path.dirname(require.resolve("@resvg/resvg-wasm")),
    "index_bg.wasm",
  );
  await initWasm(fs.readFileSync(wasmPath));
  resvgReady = true;
}

// ---------------------------------------------------------------------------
// Google Fonts build-time fetcher (cached on disk, workers-og compatible)
// ---------------------------------------------------------------------------

/**
 * Fetch a Google Font at build time using a legacy User-Agent so Google returns
 * `.ttf`/`.woff` instead of `.woff2`. Results are cached on disk.
 */
export async function loadGoogleFont({
  family,
  weight = 400,
  text,
  cacheDir = ".cache/blood-og/fonts",
}) {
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
      // Legacy UA causes Google Fonts to serve .ttf instead of .woff2
      "User-Agent": "Mozilla/5.0 (Macintosh; U; Intel Mac OS X 10_6_8; de-at) AppleWebKit/533.21.1 (KHTML, like Gecko) Version/5.0.5 Safari/533.21.1",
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
  const fontUrl = match[1].replace(/['"]/g, "");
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
// WOFF -> SFNT (TTF/OTF) decoder & metrics parser
// ---------------------------------------------------------------------------

export function woffToSfnt(input) {
  const buf = Buffer.from(input);
  const sig = buf.readUInt32BE(0);
  // Already raw TTF/OTF
  if (sig === 0x00010000 || sig === 0x4f54544f) return buf;
  if (sig !== 0x774f4646) {
    throw new Error(`Unsupported font format magic 0x${sig.toString(16)} (expected WOFF, TTF, or OTF)`);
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

export function parseSfntMetrics(sfnt) {
  const numTables = sfnt.readUInt16BE(4);
  const tables = new Map();
  for (let i = 0; i < numTables; i++) {
    const rec = 12 + i * 16;
    tables.set(
      sfnt.toString("ascii", rec, rec + 4),
      sfnt.subarray(sfnt.readUInt32BE(rec + 8), sfnt.readUInt32BE(rec + 8) + sfnt.readUInt32BE(rec + 12)),
    );
  }

  const head = tables.get("head");
  const hhea = tables.get("hhea");
  const hmtx = tables.get("hmtx");
  const cmap = tables.get("cmap");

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
    if (cmap.readUInt16BE(off) === 4 && ((platformId === 3 && encodingId === 1) || platformId === 0)) {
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

  function codepointToGlyphId(cp) {
    for (let i = 0; i < segCount; i++) {
      const end = cmap.readUInt16BE(endCodeOff + i * 2);
      if (cp <= end) {
        const start = cmap.readUInt16BE(startCodeOff + i * 2);
        if (cp < start) return 0;
        const delta = cmap.readInt16BE(idDeltaOff + i * 2);
        const rangeOffset = cmap.readUInt16BE(idRangeOff + i * 2);
        if (rangeOffset === 0) return (cp + delta) & 0xffff;
        const gid = cmap.readUInt16BE(idRangeOff + i * 2 + rangeOffset + (cp - start) * 2);
        return gid === 0 ? 0 : (gid + delta) & 0xffff;
      }
    }
    return 0;
  }

  return {
    unitsPerEm,
    ascender,
    descender,
    advanceUnits(cp) {
      const gid = codepointToGlyphId(cp);
      const idx = gid < numberOfHMetrics ? gid : numberOfHMetrics - 1;
      return hmtx.readUInt16BE(idx * 4);
    },
  };
}

// ---------------------------------------------------------------------------
// Palette & quantization
// ---------------------------------------------------------------------------

function parseHexRgb(hex) {
  if (Array.isArray(hex)) return hex;
  const s = String(hex).replace(/^#/, "");
  return [
    parseInt(s.slice(0, 2), 16),
    parseInt(s.slice(2, 4), 16),
    parseInt(s.slice(4, 6), 16),
  ];
}

function blendRgb(fg, bg, alpha) {
  return [
    Math.round(fg[0] * alpha + bg[0] * (1 - alpha)),
    Math.round(fg[1] * alpha + bg[1] * (1 - alpha)),
    Math.round(fg[2] * alpha + bg[2] * (1 - alpha)),
  ];
}

function rgbDist2(a, b) {
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  return dr * dr + dg * dg + db * db;
}

function nearestIndex(pal, rgb) {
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

function buildPalette(ramps, solids) {
  const pal = [];
  const rampMap = {};
  for (const [name, pair] of Object.entries(ramps)) {
    rampMap[name] = pal.length;
    const fg = parseHexRgb(pair.fg);
    const bg = parseHexRgb(pair.bg);
    for (let i = 0; i < 16; i++) pal.push(blendRgb(fg, bg, i / 15));
  }
  const solidMap = {};
  for (const [name, color] of Object.entries(solids)) {
    solidMap[name] = pal.length;
    pal.push(parseHexRgb(color));
  }
  return { pal, rampMap, solidMap };
}

function quantizeTemplate(rgba, width, height, basePal) {
  const rowStride = width + 1;
  const pal = basePal.map((c) => [...c]);
  const counts = new Map();

  for (let i = 0; i < width * height; i++) {
    const off = i * 4;
    const r = rgba[off];
    const g = rgba[off + 1];
    const b = rgba[off + 2];
    const idx = nearestIndex(basePal, [r, g, b]);
    if (rgbDist2(basePal[idx], [r, g, b]) <= 4) continue;
    const key = ((r & 0xfe) << 16) | ((g & 0xfe) << 8) | (b & 0xfe);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  for (const [key] of sorted) {
    if (pal.length >= 256) break;
    const rgb = [(key >> 16) & 0xff, (key >> 8) & 0xff, key & 0xff];
    const existing = nearestIndex(pal, rgb);
    if (rgbDist2(pal[existing], rgb) > 6) pal.push(rgb);
  }
  while (pal.length < 256) pal.push([...basePal[0]]);

  const raw = new Uint8Array(height * rowStride);
  const cache = new Map();
  for (let y = 0; y < height; y++) {
    const rowOut = y * rowStride;
    raw[rowOut] = 0; // PNG filter byte 0 (None)
    for (let x = 0; x < width; x++) {
      const off = (y * width + x) * 4;
      const r = rgba[off];
      const g = rgba[off + 1];
      const b = rgba[off + 2];
      const key = (r << 16) | (g << 8) | b;
      let idx = cache.get(key);
      if (idx === undefined) {
        idx = nearestIndex(pal, [r, g, b]);
        cache.set(key, idx);
      }
      raw[rowOut + 1 + x] = idx;
    }
  }

  const palBytes = new Uint8Array(768);
  for (let i = 0; i < 256; i++) {
    palBytes[i * 3] = pal[i][0];
    palBytes[i * 3 + 1] = pal[i][1];
    palBytes[i * 3 + 2] = pal[i][2];
  }
  return { raw, palBytes };
}

// ---------------------------------------------------------------------------
// Atlas builder (4-bit alpha, tight bounding boxes)
// ---------------------------------------------------------------------------

function xmlEscape(ch) {
  if (ch === "&") return "&amp;";
  if (ch === "<") return "&lt;";
  if (ch === ">") return "&gt;";
  if (ch === '"') return "&quot;";
  if (ch === "'") return "&apos;";
  return ch;
}

const DEFAULT_CODEPOINTS = [];
for (let cp = 0x20; cp <= 0x7e; cp++) DEFAULT_CODEPOINTS.push(cp);
DEFAULT_CODEPOINTS.push(0x00b7); // ·
DEFAULT_CODEPOINTS.push(0x2026); // …

function buildAtlas(fontSlots, fontSfntByName, fontMetricsByName, codepoints = DEFAULT_CODEPOINTS) {
  const fontTableSize = fontSlots.length * 16;
  const totalGlyphs = fontSlots.length * codepoints.length;
  const glyphTableSize = totalGlyphs * 12;
  const headerSize = 16;
  const pixelStart = headerSize + fontTableSize + glyphTableSize;

  const fontTable = Buffer.alloc(fontTableSize);
  const glyphTable = Buffer.alloc(glyphTableSize);
  const pixelChunks = [];
  let pixelCursor = pixelStart;
  let glyphIdx = 0;

  for (let fi = 0; fi < fontSlots.length; fi++) {
    const slot = fontSlots[fi];
    const sfnt = fontSfntByName[slot.font];
    const m = fontMetricsByName[slot.font];
    if (!sfnt || !m) throw new Error(`Unknown font reference "${slot.font}" in font slot ${fi}`);

    const scale = slot.size / m.unitsPerEm;
    const ascentPx = Math.round(m.ascender * scale);
    const descentPx = Math.round(m.descender * scale);
    const spaceAdvQ4 = Math.round(m.advanceUnits(0x20) * scale * 16);
    const lsQ8 = Math.round((slot.letterSpacing ?? 0) * slot.size * 256);

    const ftOff = fi * 16;
    fontTable.writeUInt16LE(slot.size, ftOff);
    fontTable.writeUInt16LE(slot.lineHeight, ftOff + 2);
    fontTable.writeInt16LE(ascentPx, ftOff + 4);
    fontTable.writeInt16LE(descentPx, ftOff + 6);
    fontTable.writeUInt16LE(spaceAdvQ4, ftOff + 8);
    fontTable.writeInt16LE(lsQ8, ftOff + 10);
    fontTable.writeUInt16LE(glyphIdx, ftOff + 12);
    fontTable.writeUInt16LE(codepoints.length, ftOff + 14);

    const cw = Math.ceil(slot.size * 2.2) + 16;
    const ch = Math.ceil(slot.size * 2.0) + 16;
    const originX = Math.floor(slot.size * 0.5) + 4;
    const baselineY = Math.ceil(slot.size * 1.25) + 4;

    for (let gi = 0; gi < codepoints.length; gi++) {
      const cp = codepoints[gi];
      const advQ4 = Math.round(m.advanceUnits(cp) * scale * 16);
      const gOff = (glyphIdx + gi) * 12;

      if (cp === 0x20) {
        glyphTable.writeUInt16LE(advQ4, gOff + 8);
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
          if (px[(y * cw + x) * 4 + 3] >= 8) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }

      if (maxX < minX) {
        glyphTable.writeUInt16LE(advQ4, gOff + 8);
        continue;
      }

      const w = maxX - minX + 1;
      const h = maxY - minY + 1;
      const packed = Buffer.alloc((w * h + 1) >> 1);
      for (let py = 0; py < h; py++) {
        for (let pxi = 0; pxi < w; pxi++) {
          const a8 = px[((minY + py) * cw + (minX + pxi)) * 4 + 3];
          const a4 = Math.min(15, Math.round((a8 * 15) / 255));
          const lin = py * w + pxi;
          if ((lin & 1) === 0) packed[lin >> 1] |= a4 << 4;
          else packed[lin >> 1] |= a4;
        }
      }

      glyphTable.writeUInt32LE(pixelCursor, gOff);
      glyphTable.writeUInt8(w, gOff + 4);
      glyphTable.writeUInt8(h, gOff + 5);
      glyphTable.writeInt8(minX - originX, gOff + 6);
      glyphTable.writeInt8(baselineY - minY, gOff + 7);
      glyphTable.writeUInt16LE(advQ4, gOff + 8);
      pixelChunks.push(packed);
      pixelCursor += packed.length;
    }

    glyphIdx += codepoints.length;
  }

  const header = Buffer.alloc(headerSize);
  header.writeUInt32LE(0x41474f42, 0); // "BOGA"
  header.writeUInt32LE(fontSlots.length, 4);
  header.writeUInt32LE(totalGlyphs, 8);
  header.writeUInt32LE(pixelStart, 12);
  return new Uint8Array(Buffer.concat([header, fontTable, glyphTable, ...pixelChunks]));
}

// ---------------------------------------------------------------------------
// Binary manifest encoder ("BOGM")
// ---------------------------------------------------------------------------

const KIND_MAP = { text: 0, pill: 1, "pill-list": 2, rect: 3 };
const ALIGN_MAP = { left: 0, center: 1, right: 2 };

function encodeManifest(spec, fontSlotMap, rampMap, solidMap) {
  const groups = spec.groups ?? [];
  const slots = spec.slots ?? [];
  const groupIndexById = new Map(groups.map((g, i) => [g.id, i]));

  const header = Buffer.alloc(24);
  header.writeUInt32LE(0x4d474f42, 0); // "BOGM"
  header.writeUInt32LE(1, 4); // version
  header.writeUInt16LE(spec.width, 8);
  header.writeUInt16LE(spec.height, 10);
  header.writeUInt16LE(slots.length, 12);
  header.writeUInt16LE(groups.length, 14);
  header.writeUInt8(rampMap[spec.debugRamp] ?? 0, 16);
  header.writeUInt8(solidMap[spec.debugColor] ?? 132, 17);

  const groupBuf = Buffer.alloc(groups.length * 12);
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    const o = i * 12;
    groupBuf.writeInt16LE(g.x, o);
    groupBuf.writeInt16LE(g.yMin, o + 2);
    groupBuf.writeInt16LE(g.yMax, o + 4);
    groupBuf.writeUInt8(g.align === "center" ? 1 : 0, o + 6);
  }

  const slotBuf = Buffer.alloc(slots.length * 40);
  for (let i = 0; i < slots.length; i++) {
    const s = slots[i];
    const o = i * 40;
    const kind = KIND_MAP[s.kind];
    if (kind === undefined) throw new Error(`Unknown slot kind "${s.kind}" for slot "${s.name}"`);

    let flags = 0;
    if (s.uppercase) flags |= 1;
    if (s.borderColor) flags |= 2;
    if (s.hideIfEmpty !== false) flags |= 4;
    if (s.group) flags |= 8;

    const gid = s.group ? (groupIndexById.get(s.group) ?? 0xff) : 0xff;
    const fslot = s.font ? (fontSlotMap[s.font] ?? 0) : 0;
    const ramp = s.ramp ? (rampMap[s.ramp] ?? 0) : 0;
    const bgIdx = s.bg ? (solidMap[s.bg] ?? 0) : 0;
    const bgAa = s.bgAaRamp ? (rampMap[s.bgAaRamp] ?? 0) : 0;
    const borderIdx = s.borderColor ? (solidMap[s.borderColor] ?? 0) : 0;
    const borderAa = s.borderAaRamp ? (rampMap[s.borderAaRamp] ?? 0) : 0;
    const lsQ8 = Math.round((s.letterSpacingPx ?? 0) * 256);

    slotBuf.writeUInt8(kind, o);
    slotBuf.writeUInt8(flags, o + 1);
    slotBuf.writeUInt8(ALIGN_MAP[s.align ?? "left"] ?? 0, o + 2);
    slotBuf.writeUInt8(s.maxLines ?? 1, o + 3);
    slotBuf.writeUInt8(gid, o + 4);
    slotBuf.writeUInt8(fslot, o + 5);
    slotBuf.writeUInt8(ramp, o + 6);
    slotBuf.writeUInt8(bgIdx, o + 7);
    slotBuf.writeUInt8(bgAa, o + 8);
    slotBuf.writeUInt8(borderIdx, o + 9);
    slotBuf.writeUInt8(borderAa, o + 10);
    slotBuf.writeUInt8(s.radius ?? 0, o + 11);
    slotBuf.writeInt16LE(s.x ?? 0, o + 12);
    slotBuf.writeInt16LE(s.y ?? 0, o + 14);
    slotBuf.writeInt16LE(s.maxWidth ?? s.width ?? 0, o + 16);
    slotBuf.writeInt16LE(s.height ?? 0, o + 18);
    slotBuf.writeInt16LE(s.padX ?? 0, o + 20);
    slotBuf.writeInt16LE(s.gap ?? 0, o + 22);
    slotBuf.writeInt16LE(lsQ8, o + 24);
    slotBuf.writeInt16LE(s.baselineOffset ?? 0, o + 26);

    const step1 = s.sizeSteps?.[0];
    const step2 = s.sizeSteps?.[1];
    slotBuf.writeUInt8(step1 ? fontSlotMap[step1.font] : 0xff, o + 28);
    slotBuf.writeUInt8(step2 ? fontSlotMap[step2.font] : 0xff, o + 29);
    slotBuf.writeUInt8(step1 ? step1.minLength : 0, o + 30);
    slotBuf.writeUInt8(step2 ? step2.minLength : 0, o + 31);
  }

  return new Uint8Array(Buffer.concat([header, groupBuf, slotBuf]));
}

// ---------------------------------------------------------------------------
// Public compileTemplate API
// ---------------------------------------------------------------------------

/**
 * Compile a template spec (static SVG chrome, fonts, palette ramps, groups,
 * and named dynamic slots) into binary assets ready for `blood-og`'s runtime.
 */
export async function compileTemplate(spec) {
  await ensureResvg();
  const { width, height } = spec;

  const fontSfntByName = {};
  const fontMetricsByName = {};
  const allFontBuffers = [];
  for (const [name, data] of Object.entries(spec.fonts)) {
    const sfnt = woffToSfnt(data);
    fontSfntByName[name] = sfnt;
    fontMetricsByName[name] = parseSfntMetrics(sfnt);
    allFontBuffers.push(sfnt);
  }

  const fontSlotList = [];
  const fontSlotMap = {};
  for (const [slotName, cfg] of Object.entries(spec.fontSlots)) {
    fontSlotMap[slotName] = fontSlotList.length;
    fontSlotList.push(cfg);
  }

  const { pal, rampMap, solidMap } = buildPalette(spec.ramps, spec.solids);

  const rendered = new Resvg(spec.templateSvg, {
    font: { fontBuffers: allFontBuffers, loadSystemFonts: false },
    fitTo: { mode: "width", value: width },
  }).render();
  const { raw: template, palBytes: palette } = quantizeTemplate(rendered.pixels, width, height, pal);

  const atlas = buildAtlas(fontSlotList, fontSfntByName, fontMetricsByName, spec.codepoints);
  const manifest = encodeManifest(spec, fontSlotMap, rampMap, solidMap);

  const meta = {
    width,
    height,
    slots: spec.slots.map((s) => s.name),
  };

  return {
    template,
    palette,
    atlas,
    manifest,
    meta,
    writeTo(outDir) {
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(path.join(outDir, "template.bin"), template);
      fs.writeFileSync(path.join(outDir, "palette.bin"), palette);
      fs.writeFileSync(path.join(outDir, "atlas.bin"), atlas);
      fs.writeFileSync(path.join(outDir, "manifest.bin"), manifest);
      fs.writeFileSync(path.join(outDir, "meta.json"), JSON.stringify(meta, null, 2));

      // Generate ready-to-import Workers/ES wrapper
      const slotType = meta.slots.map((s) => `  ${JSON.stringify(s)}?: string | string[] | null;`).join("\n");
      fs.writeFileSync(
        path.join(outDir, "index.js"),
        `import template from "./template.bin";\nimport palette from "./palette.bin";\nimport atlas from "./atlas.bin";\nimport manifest from "./manifest.bin";\nimport meta from "./meta.json";\n\nexport function bindWasm(wasm) {\n  return { wasm, template, palette, atlas, manifest, meta };\n}\n`,
      );
      fs.writeFileSync(
        path.join(outDir, "index.d.ts"),
        `import type { CompiledTemplate } from "blood-og";\nexport interface CardValues {\n${slotType}\n}\nexport function bindWasm(wasm: WebAssembly.Module): CompiledTemplate;\n`,
      );
    },
  };
}
