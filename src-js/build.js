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
// Constants matching src/og.blood
// ---------------------------------------------------------------------------

const TPL_MAGIC = 0x54474f42;      // "BOGT"
const ATLAS_MAGIC = 0x41474f42;    // "BOGA"
const MANIFEST_MAGIC = 0x46474f42; // "BOGF"

const NODE_BOX = 0;
const NODE_TEXT = 1;
const NODE_PILL_LIST = 2;
const NODE_IMAGE = 3;

const FLAG_UPPERCASE = 1;
const FLAG_HAS_BORDER = 2;
const FLAG_HIDE_IF_EMPTY = 4;
const FLAG_FLEX_ROW = 8;
const FLAG_FLEX_WRAP = 16;
const FLAG_POS_ABS = 32;
const FLAG_HAS_BG = 64;
const FLAG_STATIC_TEXT = 128;

const XFLAG_WIDTH_STEP = 1;
const XFLAG_ELLIPSIS = 4;
const XFLAG_FLEX_SHRINK = 8;
const XFLAG_HIDE_FALSY = 16;

const GFLAG_ALPHA8 = 1;

const NONE_U16 = 0xffff;
const NONE_U8 = 0xff;
const ADLER_BASE = 65521;

const NODE_STRIDE = 64;
const BAND_ENTRY_SIZE = 16;
const FONT_ENTRY_SIZE = 20;
const GLYPH_ENTRY_SIZE = 16;
const SPRITE_ENTRY_SIZE = 16;

// Rich default Unicode coverage: printable ASCII + currency + smart punctuation + Latin-1 accents
export const DEFAULT_CODEPOINTS = (() => {
  const set = new Set();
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
// WOFF -> SFNT decoder & metrics parser (with glyph presence check)
// ---------------------------------------------------------------------------

export function woffToSfnt(input) {
  const buf = Buffer.from(input);
  const sig = buf.readUInt32BE(0);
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

  function codepointToGlyphId(cp) {
    if (cp > 0xffff) return 0;
    for (let i = 0; i < segCount; i++) {
      const end = cmap.readUInt16BE(endCodeOff + i * 2);
      if (cp <= end) {
        const start = cmap.readUInt16BE(startCodeOff + i * 2);
        if (cp < start) return 0;
        const delta = cmap.readInt16BE(idDeltaOff + i * 2);
        const rangeOffset = cmap.readUInt16BE(idRangeOff + i * 2);
        if (rangeOffset === 0) return (cp + delta) & 0xffff;
        const pos = idRangeOff + i * 2 + rangeOffset + (cp - start) * 2;
        if (pos + 2 > cmap.length) return 0;
        const gid = cmap.readUInt16BE(pos);
        return gid === 0 ? 0 : (gid + delta) & 0xffff;
      }
    }
    return 0;
  }

  return {
    unitsPerEm,
    ascender,
    descender,
    hasGlyph(cp) {
      return codepointToGlyphId(cp) !== 0;
    },
    advanceUnits(cp) {
      const gid = codepointToGlyphId(cp);
      const idx = gid < numberOfHMetrics ? gid : numberOfHMetrics - 1;
      return hmtx.readUInt16BE(idx * 4);
    },
  };
}

// ---------------------------------------------------------------------------
// Color & Style Parsing
// ---------------------------------------------------------------------------

const NAMED_COLORS = {
  transparent: [0, 0, 0, 0],
  black: [0, 0, 0, 255],
  white: [255, 255, 255, 255],
};

export function parseColorRgba(input) {
  if (input == null) return 0;
  if (Array.isArray(input)) {
    const [r, g, b, a = 255] = input;
    return packRgba(r, g, b, a > 1 ? a : Math.round(a * 255));
  }
  const s = String(input).trim().toLowerCase();
  if (!s || s === "none") return 0;
  if (NAMED_COLORS[s]) {
    const [r, g, b, a] = NAMED_COLORS[s];
    return packRgba(r, g, b, a);
  }
  if (s.startsWith("#")) {
    const h = s.slice(1);
    if (h.length === 3) {
      return packRgba(
        parseInt(h[0] + h[0], 16),
        parseInt(h[1] + h[1], 16),
        parseInt(h[2] + h[2], 16),
        255,
      );
    }
    if (h.length === 6) {
      return packRgba(
        parseInt(h.slice(0, 2), 16),
        parseInt(h.slice(2, 4), 16),
        parseInt(h.slice(4, 6), 16),
        255,
      );
    }
    if (h.length === 8) {
      return packRgba(
        parseInt(h.slice(0, 2), 16),
        parseInt(h.slice(2, 4), 16),
        parseInt(h.slice(4, 6), 16),
        parseInt(h.slice(6, 8), 16),
      );
    }
  }
  const m = s.match(/^rgba?\(([^)]+)\)$/);
  if (m) {
    const parts = m[1].split(/[,\s/]+/).filter(Boolean).map(Number);
    const r = parts[0] ?? 0;
    const g = parts[1] ?? 0;
    const b = parts[2] ?? 0;
    const a = parts[3] === undefined ? 255 : Math.round(parts[3] * (parts[3] <= 1 ? 255 : 1));
    return packRgba(r, g, b, a);
  }
  throw new Error(`Unsupported color value: "${input}"`);
}

function packRgba(r, g, b, a) {
  return (
    ((Math.max(0, Math.min(255, Math.round(r))) | 0) |
      ((Math.max(0, Math.min(255, Math.round(g))) | 0) << 8) |
      ((Math.max(0, Math.min(255, Math.round(b))) | 0) << 16) |
      ((Math.max(0, Math.min(255, Math.round(a))) | 0) << 24)) >>>
    0
  );
}

function parsePx(val, fallback = 0) {
  if (val == null) return fallback;
  if (typeof val === "number") return val;
  const s = String(val).trim();
  if (!s) return fallback;
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : fallback;
}

function parsePadding(style = {}) {
  let top = 0, right = 0, bottom = 0, left = 0;
  if (style.padding != null) {
    const parts =
      typeof style.padding === "number"
        ? [style.padding]
        : String(style.padding).trim().split(/\s+/).map((p) => parsePx(p, 0));
    if (parts.length === 1) top = right = bottom = left = parts[0];
    else if (parts.length === 2) {
      top = bottom = parts[0];
      right = left = parts[1];
    } else if (parts.length === 3) {
      top = parts[0];
      right = left = parts[1];
      bottom = parts[2];
    } else if (parts.length >= 4) {
      [top, right, bottom, left] = parts;
    }
  }
  if (style.paddingX != null || style.paddingHorizontal != null) {
    const px = parsePx(style.paddingX ?? style.paddingHorizontal, 0);
    left = right = px;
  }
  if (style.paddingY != null || style.paddingVertical != null) {
    const py = parsePx(style.paddingY ?? style.paddingVertical, 0);
    top = bottom = py;
  }
  if (style.paddingTop != null) top = parsePx(style.paddingTop, top);
  if (style.paddingRight != null) right = parsePx(style.paddingRight, right);
  if (style.paddingBottom != null) bottom = parsePx(style.paddingBottom, bottom);
  if (style.paddingLeft != null) left = parsePx(style.paddingLeft, left);
  return {
    top: Math.max(0, Math.min(255, Math.round(top))),
    right: Math.max(0, Math.min(255, Math.round(right))),
    bottom: Math.max(0, Math.min(255, Math.round(bottom))),
    left: Math.max(0, Math.min(255, Math.round(left))),
  };
}

function parseBorder(style = {}) {
  let width = 0;
  let color = style.borderColor ?? null;
  if (style.border != null) {
    const s = String(style.border).trim();
    const wm = s.match(/([0-9.]+)px/);
    if (wm) width = parseFloat(wm[1]);
    const cm = s.match(/(#[0-9a-fA-F]{3,8}|rgba?\([^)]+\))/);
    if (cm && !color) color = cm[1];
  }
  if (style.borderWidth != null) width = parsePx(style.borderWidth, width);
  return {
    width: Math.max(0, Math.min(255, Math.round(width))),
    rgba: color ? parseColorRgba(color) : 0,
  };
}

function parseAlign(val) {
  switch (String(val ?? "start").toLowerCase()) {
    case "center":
      return 1;
    case "end":
    case "flex-end":
    case "right":
      return 2;
    case "stretch":
      return 3;
    default:
      return 0;
  }
}

function parseJustify(val) {
  switch (String(val ?? "start").toLowerCase()) {
    case "center":
      return 1;
    case "end":
    case "flex-end":
      return 2;
    case "space-between":
      return 3;
    default:
      return 0;
  }
}

// ---------------------------------------------------------------------------
// Declarative / JSX-compatible Element Helpers
// ---------------------------------------------------------------------------

/**
 * Hyperscript / JSX factory compatible with `workers-og`-style authoring.
 */
export function h(type, props = {}, ...children) {
  const flat = children.flat(Infinity).filter((c) => c != null && c !== false);
  return { type, props: props ?? {}, children: flat };
}

export const Box = (props = {}, ...children) => h("box", props, ...children);
export const Text = (props = {}, ...children) => h("text", props, ...children);
export const PillList = (props = {}) => h("pill-list", props);
export const Image = (props = {}) => h("image", props);
export const Slot = (props = {}) => h("slot", props);

// ---------------------------------------------------------------------------
// Lightweight HTML + Inline CSS Parser (workers-og ergonomics)
// ---------------------------------------------------------------------------

function camelCaseCss(prop) {
  return prop
    .trim()
    .toLowerCase()
    .replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
}

export function parseInlineStyle(styleStr) {
  const style = {};
  if (!styleStr) return style;
  for (const decl of String(styleStr).split(";")) {
    const idx = decl.indexOf(":");
    if (idx < 0) continue;
    const key = camelCaseCss(decl.slice(0, idx));
    const val = decl.slice(idx + 1).trim();
    if (key) style[key] = val;
  }
  return style;
}

function decodeHtmlEntities(str) {
  return str
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, n) => String.fromCodePoint(parseInt(n, 16)));
}

const VOID_TAGS = new Set(["img", "slot", "br", "hr", "input", "meta", "link"]);

/**
 * Parse a template HTML string with inline CSS flexbox styles, `<svg>` static
 * chrome blocks, and `<slot name="..." />` / `data-slot="..."` markers into
 * `{ tree, staticSvgs }`.
 */
export function parseTemplateHtml(html) {
  const src = String(html).replace(/<!--[\s\S]*?-->/g, "");
  const root = { type: "root", props: {}, children: [] };
  const stack = [root];
  const staticSvgs = [];

  let i = 0;
  while (i < src.length) {
    const lt = src.indexOf("<", i);
    if (lt < 0) {
      const text = decodeHtmlEntities(src.slice(i));
      if (text.trim()) stack[stack.length - 1].children.push(text.trim());
      break;
    }
    if (lt > i) {
      const raw = src.slice(i, lt);
      const text = decodeHtmlEntities(raw);
      if (text.trim()) stack[stack.length - 1].children.push(text.trim());
    }

    // Raw <svg ...>...</svg> block captured verbatim for static chrome rasterization
    if (src.slice(lt, lt + 4).toLowerCase() === "<svg" && /[\s>]/.test(src[lt + 4] ?? "")) {
      const closeIdx = src.toLowerCase().indexOf("</svg>", lt);
      if (closeIdx < 0) throw new Error("Unclosed <svg> tag in templateHtml");
      const svgMarkup = src.slice(lt, closeIdx + 6);
      staticSvgs.push(svgMarkup);
      i = closeIdx + 6;
      continue;
    }

    if (src[lt + 1] === "/") {
      const gt = src.indexOf(">", lt);
      if (gt < 0) throw new Error("Unclosed closing tag in templateHtml");
      if (stack.length > 1) stack.pop();
      i = gt + 1;
      continue;
    }

    const gt = src.indexOf(">", lt);
    if (gt < 0) throw new Error("Unclosed opening tag in templateHtml");
    let tagBody = src.slice(lt + 1, gt).trim();
    const selfClose = tagBody.endsWith("/");
    if (selfClose) tagBody = tagBody.slice(0, -1).trim();

    const spMatch = tagBody.match(/^([a-zA-Z0-9_-]+)/);
    if (!spMatch) {
      i = gt + 1;
      continue;
    }
    const tag = spMatch[1].toLowerCase();
    const attrStr = tagBody.slice(tag.length);
    const props = {};
    const attrRe = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
    let m;
    while ((m = attrRe.exec(attrStr))) {
      const k = m[1];
      const v = m[2] ?? m[3] ?? m[4] ?? true;
      if (k === "style" && typeof v === "string") props.style = parseInlineStyle(v);
      else if (k === "data-slot") props.slot = v;
      else if (k === "data-name" || k === "name") props.name = v;
      else if (k === "data-kind") props.kind = v;
      else if (k === "data-sprite") props.sprite = v;
      else if (k === "data-static") props.static = true;
      else if (k === "data-max-lines") props.maxLines = Number(v);
      else if (k === "data-size-steps" && typeof v === "string") {
        props.sizeSteps = v.split(",").map((s) => Number(s.trim())).filter(Number.isFinite);
      } else if (k === "data-hide-if-empty") {
        props.hideIfEmpty = v !== "false" && v !== "0";
      } else if (k === "data-ellipsis") {
        props.ellipsis = v !== "false" && v !== "0";
      } else if (k === "data-pill-style" && typeof v === "string") {
        props.pillStyle = parseInlineStyle(v);
      } else if (k === "data-baseline-offset") {
        props.baselineOffset = Number(v);
      } else if (k === "data-uppercase") {
        props.uppercase = v !== "false" && v !== "0";
      } else {
        props[k] = v;
      }
    }

    const nodeType =
      props.kind === "pill-list" || tag === "pill-list"
        ? "pill-list"
        : tag === "img" || tag === "image"
          ? "image"
          : tag === "slot"
            ? props.kind ?? "text"
            : tag === "span" || tag === "p" || tag === "h1" || tag === "h2" || tag === "h3" || tag === "text"
              ? "text"
              : "box";

    const node = { type: nodeType, props, children: [] };
    stack[stack.length - 1].children.push(node);
    if (!selfClose && !VOID_TAGS.has(tag)) {
      stack.push(node);
    }
    i = gt + 1;
  }

  return {
    tree: root.children.length === 1 ? root.children[0] : h("box", {}, ...root.children),
    staticSvgs,
  };
}

// ---------------------------------------------------------------------------
// Adler-32 & Banded Template Builder ("BOGT" v2)
// ---------------------------------------------------------------------------

function adler32Bytes(buf) {
  let s1 = 1;
  let s2 = 0;
  for (let i = 0; i < buf.length; i++) {
    s1 += buf[i];
    if (s1 >= ADLER_BASE) s1 -= ADLER_BASE;
    s2 += s1;
    if (s2 >= ADLER_BASE) s2 -= ADLER_BASE;
  }
  return (((s2 << 16) | s1) >>> 0);
}

function buildTemplateBin(rgba, width, height, bandHeight = 16, filterMode = 0, bgRgba = 0xffffffff) {
  const rowBytes = width * 3;
  const rowStride = rowBytes + 1;
  const rawRgb = Buffer.alloc(height * rowBytes);

  const bgr = bgRgba & 0xff;
  const bgg = (bgRgba >>> 8) & 0xff;
  const bgb = (bgRgba >>> 16) & 0xff;

  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    const a = rgba[o + 3];
    const d = i * 3;
    if (a === 255) {
      rawRgb[d] = rgba[o];
      rawRgb[d + 1] = rgba[o + 1];
      rawRgb[d + 2] = rgba[o + 2];
    } else if (a === 0) {
      rawRgb[d] = bgr;
      rawRgb[d + 1] = bgg;
      rawRgb[d + 2] = bgb;
    } else {
      const inv = 255 - a;
      rawRgb[d] = Math.round((rgba[o] * a + bgr * inv) / 255);
      rawRgb[d + 1] = Math.round((rgba[o + 1] * a + bgg * inv) / 255);
      rawRgb[d + 2] = Math.round((rgba[o + 2] * a + bgb * inv) / 255);
    }
  }

  const bandCount = Math.ceil(height / bandHeight);
  const bandTable = Buffer.alloc(bandCount * BAND_ENTRY_SIZE);
  const deflateBlocks = [];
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
        filtered[dst + 1] = rawRgb[src];
        filtered[dst + 2] = rawRgb[src + 1];
        filtered[dst + 3] = rawRgb[src + 2];
        for (let x = 3; x < rowBytes; x++) {
          filtered[dst + 1 + x] = (rawRgb[src + x] - rawRgb[src + x - 3]) & 0xff;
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

function xmlEscape(ch) {
  if (ch === "&") return "&amp;";
  if (ch === "<") return "&lt;";
  if (ch === ">") return "&gt;";
  if (ch === '"') return "&quot;";
  if (ch === "'") return "&apos;";
  return ch;
}

function buildAtlasV2({
  fontSlots,
  fontSfntByName,
  fontMetricsByName,
  fallbackFonts = [],
  codepoints = DEFAULT_CODEPOINTS,
  alphaBits = 8,
  sprites = [],
}) {
  const sortedCps = [...new Set(codepoints)].sort((a, b) => a - b);
  const useAlpha8 = alphaBits === 8;

  const fontTableSize = fontSlots.length * FONT_ENTRY_SIZE;
  const glyphEntries = [];
  const pixelChunks = [];
  const fontTable = Buffer.alloc(fontTableSize);

  const headerSize = 32;
  const fontTableOff = headerSize;
  const glyphTableOff = fontTableOff + fontTableSize;

  // First pass: collect glyph bitmaps so we know exact table sizes before writing offsets
  const pendingPixelOffsets = [];
  let glyphCursor = 0;

  for (let fi = 0; fi < fontSlots.length; fi++) {
    const slot = fontSlots[fi];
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
      // Pick primary font if it has the glyph, else first fallback font that has it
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
          if (px[(y * cw + x) * 4 + 3] >= 4) {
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
      let packed;
      if (useAlpha8) {
        packed = Buffer.alloc(w * h);
        for (let py = 0; py < h; py++) {
          for (let pxi = 0; pxi < w; pxi++) {
            packed[py * w + pxi] = px[((minY + py) * cw + (minX + pxi)) * 4 + 3];
          }
        }
      } else {
        packed = Buffer.alloc((w * h + 1) >> 1);
        for (let py = 0; py < h; py++) {
          for (let pxi = 0; pxi < w; pxi++) {
            const a8 = px[((minY + py) * cw + (minX + pxi)) * 4 + 3];
            const a4 = Math.min(15, Math.round((a8 * 15) / 255));
            const lin = py * w + pxi;
            if ((lin & 1) === 0) packed[lin >> 1] |= a4 << 4;
            else packed[lin >> 1] |= a4;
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
  const spriteEntries = [];
  for (let i = 0; i < sprites.length; i++) {
    const sp = sprites[i];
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
    const g = glyphEntries[i];
    const o = i * GLYPH_ENTRY_SIZE;
    glyphTable.writeUInt32LE(g.cp, o);
    glyphTable.writeUInt32LE(g.chunkIdx >= 0 ? pendingPixelOffsets[g.chunkIdx] : 0, o + 4);
    glyphTable.writeUInt8(g.w, o + 8);
    glyphTable.writeUInt8(g.h, o + 9);
    glyphTable.writeInt8(Math.max(-128, Math.min(127, g.bx)), o + 10);
    glyphTable.writeInt8(Math.max(-128, Math.min(127, g.by)), o + 11);
    glyphTable.writeUInt16LE(g.advQ4, o + 12);
    glyphTable.writeUInt8(g.flags, o + 14);
  }

  const spriteTable = Buffer.alloc(spriteTableSize);
  for (let i = 0; i < spriteEntries.length; i++) {
    const sp = spriteEntries[i];
    const o = i * SPRITE_ENTRY_SIZE;
    spriteTable.writeUInt32LE(sp.id, o);
    spriteTable.writeUInt32LE(pendingPixelOffsets[sp.chunkIdx], o + 4);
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
// Tree -> Flat BFS Mini-Flex Binary IR ("BOGF" v2)
// ---------------------------------------------------------------------------

function normalizeFontKey(font, size, weight, lineHeight, letterSpacing) {
  return `${font}|${Math.round(size)}|${Math.round(weight ?? 400)}|${Math.round(lineHeight)}|${(letterSpacing ?? 0).toFixed(4)}`;
}

function compileTreeToIR({
  tree,
  width,
  height,
  bandHeight,
  debugColor = "#c8431a",
  fontNames,
  fontSlotsSpec = {},
  spriteIndexByName,
}) {
  const fontSlotList = [];
  const fontSlotIndexByKey = new Map();
  const fontSlotIndexByName = {};

  const registerFontSlot = (cfg, explicitName) => {
    const lineH =
      cfg.lineHeight != null
        ? cfg.lineHeight <= 3
          ? Math.round(cfg.size * cfg.lineHeight)
          : Math.round(cfg.lineHeight)
        : Math.round(cfg.size * 1.2);
    const key = normalizeFontKey(cfg.font, cfg.size, cfg.weight, lineH, cfg.letterSpacing);
    let idx = fontSlotIndexByKey.get(key);
    if (idx === undefined) {
      idx = fontSlotList.length;
      fontSlotIndexByKey.set(key, idx);
      fontSlotList.push({
        font: cfg.font,
        size: Math.round(cfg.size),
        weight: cfg.weight ?? 400,
        lineHeight: lineH,
        letterSpacing: cfg.letterSpacing ?? 0,
      });
    }
    if (explicitName) fontSlotIndexByName[explicitName] = idx;
    return idx;
  };

  for (const [name, cfg] of Object.entries(fontSlotsSpec)) {
    registerFontSlot(cfg, name);
  }

  const slotNames = [];
  const slotKinds = [];
  const slotIndexByName = new Map();
  const nodeIndexByName = {};
  const staticStrings = [];
  let staticStrLen = 0;

  const ensureSlot = (name, kind) => {
    if (slotIndexByName.has(name)) return slotIndexByName.get(name);
    const idx = slotNames.length;
    slotNames.push(name);
    slotKinds.push(kind);
    slotIndexByName.set(name, idx);
    return idx;
  };

  const addStaticString = (str) => {
    const bytes = Buffer.from(String(str), "utf8");
    const off = staticStrLen;
    staticStrings.push(bytes);
    staticStrLen += bytes.length;
    return { off, len: bytes.length };
  };

  const resolveNodeFont = (el, style, inheritedFont) => {
    const explicitSlot = el.props?.fontSlot ?? el.props?.font;
    if (explicitSlot && fontSlotIndexByName[explicitSlot] !== undefined) {
      return fontSlotIndexByName[explicitSlot];
    }
    const fontName =
      style.fontFamily && fontNames.includes(style.fontFamily)
        ? style.fontFamily
        : inheritedFont;
    const size = parsePx(style.fontSize, 20);
    const weight = style.fontWeight != null ? Number(style.fontWeight) : undefined;
    const lhRaw = style.lineHeight;
    const lineHeight =
      lhRaw != null
        ? parsePx(lhRaw, 1.25) <= 3 && !String(lhRaw).endsWith("px")
          ? Math.round(size * parsePx(lhRaw, 1.25))
          : Math.round(parsePx(lhRaw, size * 1.25))
        : Math.round(size * 1.25);
    let ls = 0;
    if (style.letterSpacing != null) {
      const s = String(style.letterSpacing).trim();
      if (s.endsWith("em")) ls = parseFloat(s);
      else if (s.endsWith("px")) ls = parseFloat(s) / size;
      else if (Number.isFinite(Number(s))) ls = Number(s);
    }
    return registerFontSlot({ font: fontName, size, weight, lineHeight, letterSpacing: ls });
  };

  const defaultFont = fontNames[0];

  // BFS flatten so:
  //   (1) parent index < child index for all nodes (valid reverse-order Pass 1 & forward Pass 2)
  //   (2) direct children of every BOX are strictly contiguous [first_child .. first_child + child_count)
  const nodes = [];
  const queue = [{ el: tree, inheritedColor: "#181615", inheritedFont: defaultFont }];
  nodes.push(null); // placeholder for root index 0

  let head = 0;
  while (head < queue.length) {
    const item = queue[head];
    const ni = head++;
    const el = item.el;
    const props = el.props ?? {};
    const style = props.style ?? {};

    const nodeName = props.name ?? props.id ?? null;
    if (nodeName && !props.slot) nodeIndexByName[nodeName] = ni;
    if (props.slot && !nodeIndexByName[props.slot]) nodeIndexByName[props.slot] = ni;

    const kindStr = el.type;
    let kind = NODE_BOX;
    if (kindStr === "text") kind = NODE_TEXT;
    else if (kindStr === "pill-list") kind = NODE_PILL_LIST;
    else if (kindStr === "image") kind = NODE_IMAGE;

    let flags = 0;
    let xflags = 0;

    const isRow =
      kind === NODE_PILL_LIST ||
      String(style.flexDirection ?? (kind === NODE_BOX ? "row" : "column")).toLowerCase() === "row";
    if (isRow) flags |= FLAG_FLEX_ROW;
    if (String(style.flexWrap ?? "").toLowerCase() === "wrap") flags |= FLAG_FLEX_WRAP;
    if (String(style.position ?? "").toLowerCase() === "absolute") flags |= FLAG_POS_ABS;
    if (props.uppercase || String(style.textTransform ?? "").toLowerCase() === "uppercase") {
      flags |= FLAG_UPPERCASE;
    }
    if (props.hideIfEmpty !== false) flags |= FLAG_HIDE_IF_EMPTY;
    if (props.ellipsis || String(style.textOverflow ?? "").toLowerCase() === "ellipsis") {
      xflags |= XFLAG_ELLIPSIS;
    }
    if (Number(style.flexShrink ?? 0) > 0) xflags |= XFLAG_FLEX_SHRINK;

    const fgColor = style.color ?? item.inheritedColor;
    const bgColor = style.backgroundColor ?? style.background ?? null;
    const bgRgba = bgColor && !String(bgColor).includes("gradient") ? parseColorRgba(bgColor) : 0;
    if ((bgRgba >>> 24) > 0) flags |= FLAG_HAS_BG;

    const border = parseBorder(style);
    if (border.width > 0 && (border.rgba >>> 24) > 0) flags |= FLAG_HAS_BORDER;

    const pad = parsePadding(style);
    const gapVal = parsePx(style.gap, 0);
    const rowGap = parsePx(style.rowGap, gapVal);
    const colGap = parsePx(style.columnGap, gapVal);
    const gapMain = Math.max(0, Math.min(255, Math.round(isRow ? colGap : rowGap)));
    const gapCross = Math.max(0, Math.min(255, Math.round(isRow ? rowGap : colGap)));

    const opacity =
      style.opacity != null
        ? Math.max(0, Math.min(255, Math.round(Number(style.opacity) * 255)))
        : 255;

    let slotIdx = NONE_U16;
    let staticStr = { off: 0, len: 0 };
    let fontSlot = 0;
    let altFont1 = NONE_U8;
    let altFont2 = NONE_U8;
    let spriteIdx = NONE_U8;
    let lsQ8 = 0;
    let baseOff = Math.round(parsePx(props.baselineOffset, 0));

    if (props.letterSpacingPx != null) {
      lsQ8 = Math.round(Number(props.letterSpacingPx) * 256);
    }

    if (kind === NODE_TEXT) {
      fontSlot = resolveNodeFont(el, style, item.inheritedFont);
      const slotName = props.slot ?? (props.name && el.children.length === 0 ? props.name : null);
      if (slotName) {
        slotIdx = ensureSlot(slotName, "text");
      } else {
        const txt = el.children.map((c) => (typeof c === "string" ? c : "")).join("");
        if (txt.length > 0) {
          flags |= FLAG_STATIC_TEXT;
          staticStr = addStaticString(txt);
        }
      }
      if (Array.isArray(props.sizeSteps) && props.sizeSteps.length > 0) {
        xflags |= XFLAG_WIDTH_STEP;
        const baseCfg = fontSlotList[fontSlot];
        const resolveStep = (step) => {
          if (typeof step === "string" && fontSlotIndexByName[step] !== undefined) {
            return fontSlotIndexByName[step];
          }
          if (typeof step === "number") {
            const ratio = step / baseCfg.size;
            return registerFontSlot({
              font: baseCfg.font,
              size: step,
              weight: baseCfg.weight,
              lineHeight: Math.round(baseCfg.lineHeight * ratio),
              letterSpacing: baseCfg.letterSpacing,
            });
          }
          if (step && typeof step === "object") {
            if (step.font && fontSlotIndexByName[step.font] !== undefined) {
              return fontSlotIndexByName[step.font];
            }
            return registerFontSlot({ ...baseCfg, ...step });
          }
          return NONE_U8;
        };
        altFont1 = resolveStep(props.sizeSteps[0]);
        if (props.sizeSteps[1] != null) altFont2 = resolveStep(props.sizeSteps[1]);
      }
    } else if (kind === NODE_PILL_LIST) {
      const ps = props.pillStyle ?? style;
      fontSlot = resolveNodeFont(el, ps, item.inheritedFont);
      const slotName = props.slot ?? props.name;
      if (slotName) slotIdx = ensureSlot(slotName, "list");
      // Override pill bg/border/padding/radius from pillStyle if provided
      if (props.pillStyle) {
        const pbg = ps.backgroundColor ? parseColorRgba(ps.backgroundColor) : 0;
        const pbd = parseBorder(ps);
        const ppad = parsePadding(ps);
        const pfg = ps.color ? parseColorRgba(ps.color) : parseColorRgba(fgColor);
        const pRadius = Math.max(0, Math.min(255, Math.round(parsePx(ps.borderRadius, parsePx(style.borderRadius, 0)))));
        let pFlags = flags;
        if ((pbg >>> 24) > 0) pFlags |= FLAG_HAS_BG;
        if (pbd.width > 0 && (pbd.rgba >>> 24) > 0) pFlags |= FLAG_HAS_BORDER;
        flags = pFlags;
        // store pill-specific overrides cleanly below
        Object.assign(pad, ppad);
        props._pillBgRgba = pbg;
        props._pillFgRgba = pfg;
        props._pillBorder = pbd;
        props._pillRadius = pRadius;
      }
    } else if (kind === NODE_IMAGE) {
      const slotName = props.slot ?? props.name;
      if (slotName) slotIdx = ensureSlot(slotName, "image");
      if (props.sprite != null && spriteIndexByName.has(props.sprite)) {
        spriteIdx = spriteIndexByName.get(props.sprite);
      }
    }

    let firstChild = NONE_U16;
    let childCount = 0;
    if (kind === NODE_BOX) {
      const elemKids = (el.children ?? []).filter((c) => c && typeof c === "object");
      if (elemKids.length > 0) {
        firstChild = queue.length;
        childCount = elemKids.length;
        for (const kid of elemKids) {
          queue.push({
            el: kid,
            inheritedColor: fgColor,
            inheritedFont:
              style.fontFamily && fontNames.includes(style.fontFamily)
                ? style.fontFamily
                : item.inheritedFont,
          });
          nodes.push(null);
        }
      }
    }

    const effFgRgba = props._pillFgRgba ?? parseColorRgba(fgColor);
    const effBgRgba = props._pillBgRgba ?? bgRgba;
    const effBorder = props._pillBorder ?? border;
    const effRadius =
      props._pillRadius ?? Math.max(0, Math.min(255, Math.round(parsePx(style.borderRadius, 0))));

    nodes[ni] = {
      kind,
      flags,
      xflags,
      maxLines: Math.max(0, Math.min(255, Number(props.maxLines ?? style.WebkitLineClamp ?? 0))),
      alignItems: parseAlign(style.alignItems),
      justifyContent: parseJustify(style.justifyContent),
      textAlign: parseAlign(style.textAlign ?? "left"),
      flexGrow: Math.max(0, Math.min(255, Math.round(Number(style.flexGrow ?? 0)))),
      slotIdx,
      firstChild,
      childCount,
      fontSlot,
      x: Math.round(parsePx(style.left ?? style.x ?? props.x, 0)),
      y: Math.round(parsePx(style.top ?? style.y ?? props.y, 0)),
      width: Math.round(parsePx(style.width ?? props.width, 0)),
      height: Math.round(parsePx(style.height ?? props.height, 0)),
      maxWidth: Math.round(parsePx(style.maxWidth ?? props.maxWidth, 0)),
      maxHeight: Math.round(parsePx(style.maxHeight ?? props.maxHeight, 0)),
      padTop: pad.top,
      padRight: pad.right,
      padBottom: pad.bottom,
      padLeft: pad.left,
      gapMain,
      gapCross,
      borderWidth: effBorder.width,
      borderRadius: effRadius,
      fgRgba: effFgRgba,
      bgRgba: effBgRgba,
      borderRgba: effBorder.rgba,
      opacity,
      altFont1,
      altFont2,
      spriteIdx,
      lsQ8,
      baseOff,
      staticStrOff: staticStr.off,
      staticStrLen: staticStr.len,
    };
  }

  const header = Buffer.alloc(32);
  header.writeUInt32LE(MANIFEST_MAGIC, 0);
  header.writeUInt16LE(2, 4); // version 2
  header.writeUInt16LE(0, 6); // colorMode 0 = RGB truecolor
  header.writeUInt16LE(width, 8);
  header.writeUInt16LE(height, 10);
  header.writeUInt16LE(nodes.length, 12);
  header.writeUInt16LE(slotNames.length, 14);
  header.writeUInt16LE(1, 16); // root_count = 1
  header.writeUInt16LE(bandHeight, 18);
  header.writeUInt32LE(parseColorRgba(debugColor), 20);
  header.writeUInt32LE(32, 24); // nodes_off

  const nodeBuf = Buffer.alloc(nodes.length * NODE_STRIDE);
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    const o = i * NODE_STRIDE;
    nodeBuf.writeUInt8(n.kind, o);
    nodeBuf.writeUInt8(n.flags, o + 1);
    nodeBuf.writeUInt8(0, o + 2);
    nodeBuf.writeUInt8(n.maxLines, o + 3);
    nodeBuf.writeUInt8(n.alignItems, o + 4);
    nodeBuf.writeUInt8(n.justifyContent, o + 5);
    nodeBuf.writeUInt8(n.textAlign, o + 6);
    nodeBuf.writeUInt8(n.flexGrow, o + 7);
    nodeBuf.writeUInt16LE(n.slotIdx, o + 8);
    nodeBuf.writeUInt16LE(n.firstChild, o + 10);
    nodeBuf.writeUInt16LE(n.childCount, o + 12);
    nodeBuf.writeUInt16LE(n.fontSlot, o + 14);
    nodeBuf.writeInt16LE(n.x, o + 16);
    nodeBuf.writeInt16LE(n.y, o + 18);
    nodeBuf.writeInt16LE(n.width, o + 20);
    nodeBuf.writeInt16LE(n.height, o + 22);
    nodeBuf.writeInt16LE(n.maxWidth, o + 24);
    nodeBuf.writeInt16LE(n.maxHeight, o + 26);
    nodeBuf.writeUInt8(n.padTop, o + 28);
    nodeBuf.writeUInt8(n.padRight, o + 29);
    nodeBuf.writeUInt8(n.padBottom, o + 30);
    nodeBuf.writeUInt8(n.padLeft, o + 31);
    nodeBuf.writeUInt8(n.gapMain, o + 32);
    nodeBuf.writeUInt8(n.gapCross, o + 33);
    nodeBuf.writeUInt8(n.borderWidth, o + 34);
    nodeBuf.writeUInt8(n.borderRadius, o + 35);
    nodeBuf.writeUInt32LE(n.fgRgba >>> 0, o + 36);
    nodeBuf.writeUInt32LE(n.bgRgba >>> 0, o + 40);
    nodeBuf.writeUInt32LE(n.borderRgba >>> 0, o + 44);
    nodeBuf.writeUInt8(n.opacity, o + 48);
    nodeBuf.writeUInt8(n.altFont1, o + 49);
    nodeBuf.writeUInt8(n.altFont2, o + 50);
    nodeBuf.writeUInt8(n.spriteIdx, o + 51);
    nodeBuf.writeInt16LE(n.lsQ8, o + 52);
    nodeBuf.writeInt16LE(n.baseOff, o + 54);
    nodeBuf.writeUInt16LE(n.staticStrOff, o + 56);
    nodeBuf.writeUInt16LE(n.staticStrLen, o + 58);
    nodeBuf.writeUInt16LE(NONE_U16, o + 60);
    nodeBuf.writeUInt16LE(n.xflags, o + 62);
  }

  return {
    manifest: new Uint8Array(Buffer.concat([header, nodeBuf, ...staticStrings])),
    fontSlotList,
    slotNames,
    slotKinds,
    nodeIndexByName,
    nodeCount: nodes.length,
  };
}

// ---------------------------------------------------------------------------
// Public compileTemplate API
// ---------------------------------------------------------------------------

/**
 * Compile a `blood-og` v2 template from either:
 *   - a declarative/JSX element tree (`tree`), OR
 *   - an HTML string with inline CSS (`templateHtml`)
 * combined with optional static SVG chrome (`templateSvg` or inline `<svg>`),
 * fonts, fallback fonts, curated RGBA sprites, and Unicode codepoints.
 */
export async function compileTemplate(spec) {
  await ensureResvg();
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
  const fontSfntByName = {};
  const fontMetricsByName = {};
  const allFontBuffers = [];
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

  const fallbackFonts = [];
  for (const fb of spec.fallbackFonts ?? []) {
    const sfnt = woffToSfnt(fb);
    fallbackFonts.push({ sfnt, metrics: parseSfntMetrics(sfnt) });
    allFontBuffers.push(sfnt);
  }

  // 2. Resolve authoring input (templateHtml vs tree)
  let tree = spec.tree;
  let embeddedSvgs = [];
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
  const spriteList = [];
  const spriteIndexByName = new Map();
  for (const [name, entry] of Object.entries(spec.sprites ?? {})) {
    spriteIndexByName.set(name, spriteList.length);
    if (typeof entry === "string" || entry?.svg) {
      const svg = typeof entry === "string" ? entry : entry.svg;
      const targetW = typeof entry === "object" ? entry.width : undefined;
      const fitTo = targetW ? { mode: "width", value: targetW } : { mode: "original" };
      const r = new Resvg(svg, {
        font: { fontBuffers: allFontBuffers, loadSystemFonts: false },
        fitTo,
      }).render();
      spriteList.push({ name, width: r.width, height: r.height, data: r.pixels });
    } else if (entry?.data && entry?.width && entry?.height) {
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
    fontSlots: fontSlotList,
    fontSfntByName,
    fontMetricsByName,
    fallbackFonts,
    codepoints: spec.codepoints ?? DEFAULT_CODEPOINTS,
    alphaBits,
    sprites: spriteList,
  });

  const spritesMeta = {};
  for (const [k, v] of spriteIndexByName.entries()) spritesMeta[k] = v;

  const meta = {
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
    templateDeflateBytes: deflateBytes,
  };

  return {
    template,
    atlas,
    manifest,
    meta,
    writeTo(outDir) {
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(path.join(outDir, "template.bin"), template);
      fs.writeFileSync(path.join(outDir, "atlas.bin"), atlas);
      fs.writeFileSync(path.join(outDir, "manifest.bin"), manifest);
      fs.writeFileSync(path.join(outDir, "meta.json"), JSON.stringify(meta, null, 2));

      const slotTypeLines = slotNames.map((name, i) => {
        const k = slotKinds[i];
        if (k === "list") return `  ${JSON.stringify(name)}?: string[] | string | null;`;
        if (k === "image") {
          return `  ${JSON.stringify(name)}?: string | { width: number; height: number; data: Uint8Array } | null;`;
        }
        return `  ${JSON.stringify(name)}?: string | null;`;
      });
      const nodeNamesUnion = Object.keys(nodeIndexByName).map((n) => JSON.stringify(n)).join(" | ") || "string";

      fs.writeFileSync(
        path.join(outDir, "index.js"),
        `import template from "./template.bin";\nimport atlas from "./atlas.bin";\nimport manifest from "./manifest.bin";\nimport meta from "./meta.json";\n\nexport function bindWasm(wasm) {\n  return { wasm, template, atlas, manifest, meta };\n}\n`,
      );
      fs.writeFileSync(
        path.join(outDir, "index.d.ts"),
        `import type { CompiledTemplate, NodeStyleOverride } from "blood-og";\nexport interface CardValues {\n${slotTypeLines.join("\n")}\n}\nexport type CardNodeName = ${nodeNamesUnion};\nexport type CardStyles = Partial<Record<CardNodeName, NodeStyleOverride>>;\nexport function bindWasm(wasm: WebAssembly.Module): CompiledTemplate;\n`,
      );
    },
  };
}
