// blood-og v2 runtime (Cloudflare Workers, Node, Bun compatible — zero Node built-ins)
import { compileHtmlToRuntimeIR } from "./ir-compiler.js";

export { compileHtmlToRuntimeIR };

const DEFAULT_PAYLOAD_CAP = 256 * 1024;
const DEFAULT_MANIFEST_CAP = 16 * 1024;
const OUT_CAP_EXTRA = 64 * 1024;
const CRC_TABLE_U32 = 256;
const HASH_U32 = 8192;
const LIST_SEP = "\x1f";

const PAYLOAD_MAGIC = 0x50474f42; // "BOGP"
const PAYLOAD_HDR_SIZE = 12;
const PAYLOAD_DEBUG = 1;

const PSLOT_TEXT = 0;
const PSLOT_LIST = 1;
const PSLOT_RGBA = 2;
const PSLOT_SPRITE = 3;

const OVR_VISIBLE = 0;
const OVR_FG_RGBA = 1;
const OVR_BG_RGBA = 2;
const OVR_BORDER_RGBA = 3;
const OVR_OPACITY = 4;
const OVR_SPRITE = 5;

const textEncoder = new TextEncoder();

function toUint8Array(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  throw new TypeError("Expected Uint8Array, ArrayBuffer, or TypedArray");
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

function parseRuntimeColor(input) {
  if (typeof input === "number") return input >>> 0;
  if (Array.isArray(input)) {
    const [r, g, b, a = 255] = input;
    return packRgba(r, g, b, a > 1 ? a : Math.round(a * 255));
  }
  const s = String(input).trim().toLowerCase();
  if (s === "transparent" || s === "none") return 0;
  if (s === "white") return 0xffffffff;
  if (s === "black") return 0xff000000;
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
    const a = parts[3] === undefined ? 255 : Math.round(parts[3] * (parts[3] <= 1 ? 255 : 1));
    return packRgba(parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0, a);
  }
  throw new Error(`blood-og: unsupported runtime color "${input}"`);
}

function encodePayload(meta, values, styles, debug, payloadCap) {
  const slotNames = meta.slots ?? [];
  const slotKinds = meta.slotKinds ?? [];
  const nodeMap = meta.nodes ?? {};
  const spriteMap = meta.sprites ?? {};

  const encodedSlots = [];
  let total = PAYLOAD_HDR_SIZE;

  for (let i = 0; i < slotNames.length; i++) {
    const raw = values?.[slotNames[i]];
    const kindHint = slotKinds[i];
    if (raw == null) {
      encodedSlots.push({ kind: PSLOT_TEXT, bytes: null });
      total += 5;
    } else if (kindHint === "image" && typeof raw === "object" && raw.data) {
      const px = toUint8Array(raw.data);
      const buf = new Uint8Array(4 + px.length);
      const dv = new DataView(buf.buffer);
      dv.setUint16(0, raw.width, true);
      dv.setUint16(2, raw.height, true);
      buf.set(px, 4);
      encodedSlots.push({ kind: PSLOT_RGBA, bytes: buf });
      total += 5 + buf.length;
    } else if (kindHint === "image") {
      const idx = typeof raw === "number" ? raw : (spriteMap[String(raw)] ?? 0xffff);
      const buf = new Uint8Array(2);
      new DataView(buf.buffer).setUint16(0, idx, true);
      encodedSlots.push({ kind: PSLOT_SPRITE, bytes: buf });
      total += 5 + 2;
    } else if (Array.isArray(raw)) {
      const str = raw
        .filter((v) => v != null && String(v).length > 0)
        .map(String)
        .join(LIST_SEP);
      const bytes = textEncoder.encode(str);
      encodedSlots.push({ kind: PSLOT_LIST, bytes });
      total += 5 + bytes.length;
    } else {
      const bytes = textEncoder.encode(String(raw));
      encodedSlots.push({
        kind: kindHint === "list" ? PSLOT_LIST : PSLOT_TEXT,
        bytes,
      });
      total += 5 + bytes.length;
    }
  }

  const overrides = [];
  if (styles && typeof styles === "object") {
    for (const [nodeName, ov] of Object.entries(styles)) {
      const ni = nodeMap[nodeName];
      if (ni === undefined || !ov || typeof ov !== "object") continue;
      if (ov.visible !== undefined) {
        overrides.push({ ni, prop: OVR_VISIBLE, val: ov.visible ? 1 : 0, isByte: true });
      }
      if (ov.color !== undefined) {
        overrides.push({ ni, prop: OVR_FG_RGBA, val: parseRuntimeColor(ov.color) });
      }
      if (ov.backgroundColor !== undefined) {
        overrides.push({ ni, prop: OVR_BG_RGBA, val: parseRuntimeColor(ov.backgroundColor) });
      }
      if (ov.borderColor !== undefined) {
        overrides.push({ ni, prop: OVR_BORDER_RGBA, val: parseRuntimeColor(ov.borderColor) });
      }
      if (ov.opacity !== undefined) {
        const op = Math.max(0, Math.min(255, Math.round(Number(ov.opacity) * (ov.opacity <= 1 ? 255 : 1))));
        overrides.push({ ni, prop: OVR_OPACITY, val: op, isByte: true });
      }
      if (ov.sprite !== undefined) {
        const idx = typeof ov.sprite === "number" ? ov.sprite : (spriteMap[String(ov.sprite)] ?? 0xffff);
        overrides.push({ ni, prop: OVR_SPRITE, val: idx, isU16: true });
      }
    }
  }
  total += overrides.length * 8;

  if (total > payloadCap) {
    throw new Error(
      `blood-og: payload (${total} B) exceeds maxPayloadBytes (${payloadCap} B)`,
    );
  }

  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, PAYLOAD_MAGIC, true);
  out[4] = debug ? PAYLOAD_DEBUG : 0;
  out[5] = 0;
  dv.setUint16(6, encodedSlots.length, true);
  dv.setUint16(8, overrides.length, true);
  dv.setUint16(10, 0, true);

  let pos = PAYLOAD_HDR_SIZE;
  for (let i = 0; i < encodedSlots.length; i++) {
    const s = encodedSlots[i];
    out[pos] = s.kind;
    const len = s.bytes ? s.bytes.length : 0;
    dv.setUint32(pos + 1, len, true);
    if (len > 0) out.set(s.bytes, pos + 5);
    pos += 5 + len;
  }

  for (let i = 0; i < overrides.length; i++) {
    const ov = overrides[i];
    dv.setUint16(pos, ov.ni, true);
    out[pos + 2] = ov.prop;
    if (ov.isByte) out[pos + 3] = ov.val & 0xff;
    else if (ov.isU16) dv.setUint16(pos + 3, ov.val & 0xffff, true);
    else dv.setUint32(pos + 3, ov.val >>> 0, true);
    pos += 8;
  }

  return out;
}

const rendererCache = new WeakMap();
const htmlRendererCache = new WeakMap();

/**
 * Create a reusable Blood Wasm v2 OG renderer bound to a compiled template.
 * Allocates all linear-memory buffers once per isolate so renders perform
 * zero Wasm heap allocations after init.
 */
export function createRenderer(compiled, options = {}) {
  const wasmModule = compiled.wasm;
  const templateBytes = toUint8Array(compiled.template);
  const atlasBytes = toUint8Array(compiled.atlas);
  const manifestBytes = toUint8Array(compiled.manifest);
  const meta = compiled.meta;

  const width = meta.width;
  const height = meta.height;
  const bandHeight = meta.bandHeight ?? 16;
  const bandCount = meta.bandCount ?? Math.ceil(height / bandHeight);
  const nodeCount = meta.nodeCount ?? 0;
  const slotCount = meta.slots?.length ?? 0;

  const rowBytes = width * 3;
  const rowStride = rowBytes + 1;
  const rawLen = height * rowBytes;
  const bandBufLen = bandHeight * rowStride;
  const outCap = Math.ceil(rawLen * 1.16) + OUT_CAP_EXTRA;
  const payloadCap = options.maxPayloadBytes ?? DEFAULT_PAYLOAD_CAP;
  const scratchU32 = Math.max(64, nodeCount * 13 + bandCount + slotCount * 3);

  const instance = new WebAssembly.Instance(wasmModule, {});
  const e = instance.exports;
  if (typeof e.__wasm_call_ctors === "function") e.__wasm_call_ctors();

  const alloc = (bytes) => {
    const ptr = e.blood_alloc(bytes, 16) >>> 0;
    if (ptr === 0) throw new Error(`blood_alloc(${bytes}) failed`);
    return ptr;
  };

  const rawPtr = alloc(rawLen);
  const tplPtr = alloc(templateBytes.length);
  const atlasPtr = alloc(atlasBytes.length);
  const manifestPtr = alloc(manifestBytes.length);
  const payloadPtr = alloc(payloadCap);
  const outPtr = alloc(outCap);
  const crcPtr = alloc(CRC_TABLE_U32 * 4);
  const hashPtr = alloc(HASH_U32 * 4);
  const scratchPtr = alloc(scratchU32 * 4);
  const bandBufPtr = alloc(bandBufLen);

  new Uint8Array(e.memory.buffer, tplPtr, templateBytes.length).set(templateBytes);
  new Uint8Array(e.memory.buffer, atlasPtr, atlasBytes.length).set(atlasBytes);
  new Uint8Array(e.memory.buffer, manifestPtr, manifestBytes.length).set(manifestBytes);
  e.og_init_crc_table(crcPtr, CRC_TABLE_U32);

  let coldFlag = true;

  return {
    memoryBytes() {
      return e.memory.buffer.byteLength;
    },
    render(values = {}, renderOpts = {}) {
      const wasCold = coldFlag;
      coldFlag = false;

      const styles = renderOpts.styles ?? values?.styles;
      const payload = encodePayload(
        meta,
        values,
        styles,
        Boolean(renderOpts.debug),
        payloadCap,
      );
      new Uint8Array(e.memory.buffer, payloadPtr, payload.length).set(payload);

      const len =
        e.og_render(
          rawPtr,
          rawLen,
          tplPtr,
          templateBytes.length,
          atlasPtr,
          atlasBytes.length,
          manifestPtr,
          manifestBytes.length,
          payloadPtr,
          payload.length,
          outPtr,
          outCap,
          crcPtr,
          CRC_TABLE_U32,
          hashPtr,
          HASH_U32,
          scratchPtr,
          scratchU32,
          bandBufPtr,
          bandBufLen,
        ) >>> 0;

      if (len === 0) {
        throw new Error(
          "blood-og: og_render returned 0 (invalid manifest, template, atlas, or buffer size)",
        );
      }

      const png = new Uint8Array(e.memory.buffer, outPtr, len).slice();
      return { png, cold: wasCold };
    },
  };
}

/**
 * Create a reusable dynamic HTML/CSS -> Mini-Flex IR renderer.
 * Accepts arbitrary per-request HTML strings and dynamic `width`/`height`
 * (up to `maxWidth x maxHeight`) with zero Wasm linear-memory growth after init.
 *
 * Works with a pre-baked `atlas.bin` + `meta` (with `meta.fonts`), and an
 * optional static `template.bin` chrome (when omitted, Blood renders solid or
 * 2-stop CSS `linear-gradient` backgrounds directly with zero Resvg).
 */
export function createHtmlRenderer(config) {
  const wasmModule = config.wasm;
  const atlasBytes = toUint8Array(config.atlas);
  const templateBytes = config.template ? toUint8Array(config.template) : null;
  const meta = config.meta;

  const maxWidth = config.maxWidth ?? meta?.width ?? 1200;
  const maxHeight = config.maxHeight ?? meta?.height ?? 630;
  const bandHeight = config.bandHeight ?? meta?.bandHeight ?? 16;
  const maxBandCount = Math.ceil(maxHeight / bandHeight);
  const maxNodes = config.maxNodes ?? 128;
  const maxSlots = config.maxSlots ?? 64;
  const maxManifestBytes = config.maxManifestBytes ?? DEFAULT_MANIFEST_CAP;
  const maxPayloadBytes = config.maxPayloadBytes ?? DEFAULT_PAYLOAD_CAP;

  const maxRowBytes = maxWidth * 3;
  const maxRowStride = maxRowBytes + 1;
  const rawLen = maxHeight * maxRowBytes;
  const bandBufLen = bandHeight * maxRowStride;
  const outCap = Math.ceil(rawLen * 1.16) + OUT_CAP_EXTRA;
  const scratchU32 = Math.max(128, maxNodes * 13 + maxBandCount + maxSlots * 3);

  const instance = new WebAssembly.Instance(wasmModule, {});
  const e = instance.exports;
  if (typeof e.__wasm_call_ctors === "function") e.__wasm_call_ctors();

  const alloc = (bytes) => {
    const ptr = e.blood_alloc(Math.max(16, bytes), 16) >>> 0;
    if (ptr === 0) throw new Error(`blood_alloc(${bytes}) failed`);
    return ptr;
  };

  const rawPtr = alloc(rawLen);
  const tplLen = templateBytes ? templateBytes.length : 0;
  const tplPtr = alloc(tplLen);
  const atlasPtr = alloc(atlasBytes.length);
  const manifestPtr = alloc(maxManifestBytes);
  const payloadPtr = alloc(maxPayloadBytes);
  const outPtr = alloc(outCap);
  const crcPtr = alloc(CRC_TABLE_U32 * 4);
  const hashPtr = alloc(HASH_U32 * 4);
  const scratchPtr = alloc(scratchU32 * 4);
  const bandBufPtr = alloc(bandBufLen);

  if (templateBytes) {
    new Uint8Array(e.memory.buffer, tplPtr, templateBytes.length).set(templateBytes);
  }
  new Uint8Array(e.memory.buffer, atlasPtr, atlasBytes.length).set(atlasBytes);
  e.og_init_crc_table(crcPtr, CRC_TABLE_U32);

  let coldFlag = true;

  return {
    memoryBytes() {
      return e.memory.buffer.byteLength;
    },
    render(html, renderOpts = {}) {
      const wasCold = coldFlag;
      coldFlag = false;

      const width = renderOpts.width ?? meta?.width ?? maxWidth;
      const height = renderOpts.height ?? meta?.height ?? maxHeight;
      if (width <= 0 || height <= 0 || width > maxWidth || height > maxHeight) {
        throw new Error(
          `blood-og: dimensions ${width}x${height} exceed renderer max ${maxWidth}x${maxHeight}`,
        );
      }

      const useTemplate = Boolean(
        templateBytes &&
          renderOpts.useTemplate !== false &&
          width === meta?.width &&
          height === meta?.height,
      );

      const compiled = compileHtmlToRuntimeIR(html, {
        meta,
        width,
        height,
        bandHeight,
        debugColor: renderOpts.debugColor ?? "#38bdf8",
        solidBg: !useTemplate,
        debug: Boolean(renderOpts.debug),
        values: renderOpts.values ?? {},
      });

      if (compiled.nodeCount > maxNodes) {
        throw new Error(
          `blood-og: HTML node count (${compiled.nodeCount}) exceeds maxNodes (${maxNodes})`,
        );
      }
      if (compiled.slotCount > maxSlots) {
        throw new Error(
          `blood-og: HTML slot count (${compiled.slotCount}) exceeds maxSlots (${maxSlots})`,
        );
      }
      if (compiled.manifest.length > maxManifestBytes) {
        throw new Error(
          `blood-og: IR manifest (${compiled.manifest.length} B) exceeds maxManifestBytes (${maxManifestBytes} B)`,
        );
      }
      if (compiled.payload.length > maxPayloadBytes) {
        throw new Error(
          `blood-og: payload (${compiled.payload.length} B) exceeds maxPayloadBytes (${maxPayloadBytes} B)`,
        );
      }

      new Uint8Array(e.memory.buffer, manifestPtr, compiled.manifest.length).set(compiled.manifest);
      new Uint8Array(e.memory.buffer, payloadPtr, compiled.payload.length).set(compiled.payload);

      const len =
        e.og_render(
          rawPtr,
          rawLen,
          tplPtr,
          useTemplate ? tplLen : 0,
          atlasPtr,
          atlasBytes.length,
          manifestPtr,
          compiled.manifest.length,
          payloadPtr,
          compiled.payload.length,
          outPtr,
          outCap,
          crcPtr,
          CRC_TABLE_U32,
          hashPtr,
          HASH_U32,
          scratchPtr,
          scratchU32,
          bandBufPtr,
          bandBufLen,
        ) >>> 0;

      if (len === 0) {
        throw new Error("blood-og: dynamic HTML og_render returned 0");
      }

      const png = new Uint8Array(e.memory.buffer, outPtr, len).slice();
      return { png, cold: wasCold, nodeCount: compiled.nodeCount, irBytes: compiled.manifest.length };
    },
  };
}

function getCachedRenderer(compiled) {
  let cached = rendererCache.get(compiled);
  if (!cached) {
    cached = createRenderer(compiled);
    rendererCache.set(compiled, cached);
  }
  return cached;
}

function getCachedHtmlRenderer(options) {
  const key = options.atlas ?? options.compiled;
  let cached = htmlRendererCache.get(key);
  if (!cached) {
    cached = createHtmlRenderer(
      options.compiled
        ? {
            wasm: options.compiled.wasm,
            atlas: options.compiled.atlas,
            template: options.useTemplate ? options.compiled.template : null,
            meta: options.compiled.meta,
            maxWidth: options.maxWidth,
            maxHeight: options.maxHeight,
          }
        : options,
    );
    htmlRendererCache.set(key, cached);
  }
  return cached;
}

/**
 * Drop-in Response subclass with `workers-og`-inspired ergonomics and defaults.
 *
 * Supports two modes sharing the same Blood `wasm32` engine:
 *   1. Compiled template mode: `new ImageResponse(compiled, values, options)`
 *   2. Dynamic HTML/CSS mode:  `new ImageResponse(htmlString, options)`
 */
export class ImageResponse extends Response {
  constructor(input, valuesOrOptions = {}, maybeOptions = undefined) {
    let png;
    let cold;
    let options;
    let extraMeta = null;

    if (typeof input === "string") {
      // Dynamic per-request HTML/CSS -> Mini-Flex IR mode
      options = valuesOrOptions ?? {};
      const renderer = options.renderer ?? getCachedHtmlRenderer(options);
      const res = renderer.render(input, {
        width: options.width,
        height: options.height,
        debug: options.debug,
        debugColor: options.debugColor,
        values: options.values,
        useTemplate: options.useTemplate,
      });
      png = res.png;
      cold = res.cold;
      extraMeta = { irBytes: res.irBytes, nodeCount: res.nodeCount };
    } else {
      // Compiled template mode
      options = maybeOptions ?? {};
      const renderer = options.renderer ?? getCachedRenderer(input);
      const res = renderer.render(valuesOrOptions ?? {}, {
        debug: options.debug,
        styles: options.styles,
      });
      png = res.png;
      cold = res.cold;
    }

    const headers = new Headers(options.headers);
    if (!headers.has("content-type")) {
      headers.set("content-type", "image/png");
    }
    if (!headers.has("cache-control")) {
      headers.set(
        "cache-control",
        options.debug
          ? "no-cache, no-store"
          : "public, immutable, no-transform, max-age=31536000",
      );
    }
    if (options.timingHeaders) {
      headers.set("x-blood-og-cold", cold ? "1" : "0");
      headers.set("x-blood-og-bytes", String(png.length));
      if (extraMeta) {
        headers.set("x-blood-og-nodes", String(extraMeta.nodeCount));
        headers.set("x-blood-og-ir-bytes", String(extraMeta.irBytes));
      }
    }

    super(png, {
      status: options.status ?? 200,
      statusText: options.statusText,
      headers,
    });
  }
}
