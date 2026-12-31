// cf-og v2 runtime (Cloudflare Workers, Node, Bun compatible — zero Node built-ins)
import {
  compileHtmlToRuntimeIR,
  type AtlasFontInfo,
  type CompileHtmlRuntimeOptions,
  type CompileHtmlRuntimeResult,
  type RgbaImageInput,
  type RuntimeIRMeta,
  type SlotKind,
  type SlotValue,
} from "./ir-compiler.js";

export { compileHtmlToRuntimeIR };
export type {
  AtlasFontInfo,
  CompileHtmlRuntimeOptions,
  CompileHtmlRuntimeResult,
  RgbaImageInput,
  RuntimeIRMeta,
  SlotKind,
  SlotValue,
};

export interface CompiledTemplateMeta {
  version: number;
  colorMode: "rgb";
  width: number;
  height: number;
  bandHeight: number;
  bandCount: number;
  filterMode: "none" | "sub";
  nodeCount: number;
  slots: string[];
  slotKinds: SlotKind[];
  nodes: Record<string, number>;
  sprites: Record<string, number>;
  fontSlots: number;
  fonts?: AtlasFontInfo[];
  templateDeflateBytes: number;
}

export interface CompiledTemplate {
  wasm: WebAssembly.Module;
  template: Uint8Array | ArrayBuffer;
  atlas: Uint8Array | ArrayBuffer;
  manifest: Uint8Array | ArrayBuffer;
  meta: CompiledTemplateMeta;
}

export interface NodeStyleOverride {
  visible?: boolean;
  color?: string | number | [number, number, number, number?];
  backgroundColor?: string | number | [number, number, number, number?];
  borderColor?: string | number | [number, number, number, number?];
  opacity?: number;
  sprite?: string | number;
}

export type CardStylesMap = Record<string, NodeStyleOverride>;

export interface RenderResult {
  png: Uint8Array<ArrayBuffer>;
  cold: boolean;
}

export interface HtmlRenderResult extends RenderResult {
  nodeCount: number;
  irBytes: number;
}

export interface RendererOptions {
  maxPayloadBytes?: number;
}

export interface HtmlRendererConfig {
  wasm: WebAssembly.Module;
  atlas: Uint8Array | ArrayBuffer;
  template?: Uint8Array | ArrayBuffer | null;
  meta: Partial<CompiledTemplateMeta> & {
    fonts?: AtlasFontInfo[];
    sprites?: Record<string, number>;
  };
  maxWidth?: number;
  maxHeight?: number;
  bandHeight?: number;
  maxNodes?: number;
  maxSlots?: number;
  maxManifestBytes?: number;
  maxPayloadBytes?: number;
}

export interface RenderOptions {
  debug?: boolean;
  styles?: CardStylesMap;
}

export interface HtmlRenderOptions {
  width?: number;
  height?: number;
  debug?: boolean;
  debugColor?: string;
  values?: Record<string, SlotValue>;
  useTemplate?: boolean;
}

export interface OgRenderer {
  memoryBytes(): number;
  render(
    values?: Record<string, SlotValue> & { styles?: CardStylesMap },
    options?: RenderOptions,
  ): RenderResult;
}

export interface HtmlOgRenderer {
  memoryBytes(): number;
  render(html: string, options?: HtmlRenderOptions): HtmlRenderResult;
}

export interface ImageResponseOptions {
  status?: number;
  statusText?: string;
  headers?: HeadersInit;
  debug?: boolean;
  styles?: CardStylesMap;
  renderer?: OgRenderer;
  timingHeaders?: boolean;
}

export interface HtmlImageResponseOptions {
  status?: number;
  statusText?: string;
  headers?: HeadersInit;
  width?: number;
  height?: number;
  debug?: boolean;
  debugColor?: string;
  values?: Record<string, SlotValue>;
  useTemplate?: boolean;
  renderer?: HtmlOgRenderer;
  compiled?: CompiledTemplate;
  wasm?: WebAssembly.Module;
  atlas?: Uint8Array | ArrayBuffer;
  meta?: HtmlRendererConfig["meta"];
  maxWidth?: number;
  maxHeight?: number;
  timingHeaders?: boolean;
}

interface BloodOgWasmExports {
  memory: WebAssembly.Memory;
  __wasm_call_ctors?: () => void;
  blood_alloc(bytes: number, align: number): number;
  og_init_crc_table(crcPtr: number, crcLen: number): void;
  og_render(
    rawPtr: number,
    rawLen: number,
    tplPtr: number,
    tplLen: number,
    atlasPtr: number,
    atlasLen: number,
    manifestPtr: number,
    manifestLen: number,
    payloadPtr: number,
    payloadLen: number,
    outPtr: number,
    outCap: number,
    crcPtr: number,
    crcLen: number,
    hashPtr: number,
    hashLen: number,
    scratchPtr: number,
    scratchLen: number,
    bandBufPtr: number,
    bandBufLen: number,
  ): number;
}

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

function toUint8Array(input: Uint8Array | ArrayBuffer | ArrayBufferView): Uint8Array {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  throw new TypeError("Expected Uint8Array, ArrayBuffer, or TypedArray");
}

function packRgba(r: number, g: number, b: number, a: number): number {
  return (
    ((Math.max(0, Math.min(255, Math.round(r))) | 0) |
      ((Math.max(0, Math.min(255, Math.round(g))) | 0) << 8) |
      ((Math.max(0, Math.min(255, Math.round(b))) | 0) << 16) |
      ((Math.max(0, Math.min(255, Math.round(a))) | 0) << 24)) >>>
    0
  );
}

function parseRuntimeColor(input: string | number | [number, number, number, number?]): number {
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
        parseInt(h[0]! + h[0]!, 16),
        parseInt(h[1]! + h[1]!, 16),
        parseInt(h[2]! + h[2]!, 16),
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
    const parts = m[1]!.split(/[,\s/]+/).filter(Boolean).map(Number);
    const a = parts[3] === undefined ? 255 : Math.round(parts[3] * (parts[3] <= 1 ? 255 : 1));
    return packRgba(parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0, a);
  }
  throw new Error(`cf-og: unsupported runtime color "${input}"`);
}

function encodePayload(
  meta: CompiledTemplateMeta,
  values: Record<string, unknown>,
  styles: CardStylesMap | undefined,
  debug: boolean,
  payloadCap: number,
): Uint8Array {
  const slotNames = meta.slots ?? [];
  const slotKinds = meta.slotKinds ?? [];
  const nodeMap = meta.nodes ?? {};
  const spriteMap = meta.sprites ?? {};

  const encodedSlots: Array<{ kind: number; bytes: Uint8Array | null }> = [];
  let total = PAYLOAD_HDR_SIZE;

  for (let i = 0; i < slotNames.length; i++) {
    const raw = values?.[slotNames[i]!];
    const kindHint = slotKinds[i];
    if (raw == null) {
      encodedSlots.push({ kind: PSLOT_TEXT, bytes: null });
      total += 5;
    } else if (
      kindHint === "image" &&
      typeof raw === "object" &&
      "data" in raw &&
      raw.data
    ) {
      const img = raw as RgbaImageInput;
      const px = toUint8Array(img.data);
      const buf = new Uint8Array(4 + px.length);
      const dv = new DataView(buf.buffer);
      dv.setUint16(0, img.width, true);
      dv.setUint16(2, img.height, true);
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

  const overrides: Array<{ ni: number; prop: number; val: number; isByte?: boolean; isU16?: boolean }> = [];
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
        const op = Math.max(
          0,
          Math.min(255, Math.round(Number(ov.opacity) * (ov.opacity <= 1 ? 255 : 1))),
        );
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
      `cf-og: payload (${total} B) exceeds maxPayloadBytes (${payloadCap} B)`,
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
    const s = encodedSlots[i]!;
    out[pos] = s.kind;
    const len = s.bytes ? s.bytes.length : 0;
    dv.setUint32(pos + 1, len, true);
    if (len > 0 && s.bytes) out.set(s.bytes, pos + 5);
    pos += 5 + len;
  }

  for (let i = 0; i < overrides.length; i++) {
    const ov = overrides[i]!;
    dv.setUint16(pos, ov.ni, true);
    out[pos + 2] = ov.prop;
    if (ov.isByte) out[pos + 3] = ov.val & 0xff;
    else if (ov.isU16) dv.setUint16(pos + 3, ov.val & 0xffff, true);
    else dv.setUint32(pos + 3, ov.val >>> 0, true);
    pos += 8;
  }

  return out;
}

const rendererCache = new WeakMap<CompiledTemplate, OgRenderer>();
const htmlRendererCache = new WeakMap<object, HtmlOgRenderer>();

/**
 * Create a reusable Blood Wasm v2 OG renderer bound to a compiled template.
 * Allocates all linear-memory buffers once per isolate so renders perform
 * zero Wasm heap allocations after init.
 */
export function createRenderer(
  compiled: CompiledTemplate,
  options: RendererOptions = {},
): OgRenderer {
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
  const e = instance.exports as unknown as BloodOgWasmExports;
  if (typeof e.__wasm_call_ctors === "function") e.__wasm_call_ctors();

  const alloc = (bytes: number): number => {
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
    memoryBytes(): number {
      return e.memory.buffer.byteLength;
    },
    render(
      values: Record<string, SlotValue> & { styles?: CardStylesMap } = {},
      renderOpts: RenderOptions = {},
    ): RenderResult {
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
          "cf-og: og_render returned 0 (invalid manifest, template, atlas, or buffer size)",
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
 */
export function createHtmlRenderer(config: HtmlRendererConfig): HtmlOgRenderer {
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
  const e = instance.exports as unknown as BloodOgWasmExports;
  if (typeof e.__wasm_call_ctors === "function") e.__wasm_call_ctors();

  const alloc = (bytes: number): number => {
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
    memoryBytes(): number {
      return e.memory.buffer.byteLength;
    },
    render(html: string, renderOpts: HtmlRenderOptions = {}): HtmlRenderResult {
      const wasCold = coldFlag;
      coldFlag = false;

      const width = renderOpts.width ?? meta?.width ?? maxWidth;
      const height = renderOpts.height ?? meta?.height ?? maxHeight;
      if (width <= 0 || height <= 0 || width > maxWidth || height > maxHeight) {
        throw new Error(
          `cf-og: dimensions ${width}x${height} exceed renderer max ${maxWidth}x${maxHeight}`,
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
          `cf-og: HTML node count (${compiled.nodeCount}) exceeds maxNodes (${maxNodes})`,
        );
      }
      if (compiled.slotCount > maxSlots) {
        throw new Error(
          `cf-og: HTML slot count (${compiled.slotCount}) exceeds maxSlots (${maxSlots})`,
        );
      }
      if (compiled.manifest.length > maxManifestBytes) {
        throw new Error(
          `cf-og: IR manifest (${compiled.manifest.length} B) exceeds maxManifestBytes (${maxManifestBytes} B)`,
        );
      }
      if (compiled.payload.length > maxPayloadBytes) {
        throw new Error(
          `cf-og: payload (${compiled.payload.length} B) exceeds maxPayloadBytes (${maxPayloadBytes} B)`,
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
        throw new Error("cf-og: dynamic HTML og_render returned 0");
      }

      const png = new Uint8Array(e.memory.buffer, outPtr, len).slice();
      return {
        png,
        cold: wasCold,
        nodeCount: compiled.nodeCount,
        irBytes: compiled.manifest.length,
      };
    },
  };
}

function getCachedRenderer(compiled: CompiledTemplate): OgRenderer {
  let cached = rendererCache.get(compiled);
  if (!cached) {
    cached = createRenderer(compiled);
    rendererCache.set(compiled, cached);
  }
  return cached;
}

function getCachedHtmlRenderer(options: HtmlImageResponseOptions): HtmlOgRenderer {
  const key = (options.atlas ?? options.compiled) as object | undefined;
  if (!key) {
    throw new Error("cf-og: HTML ImageResponse requires `renderer`, `compiled`, or `atlas`/`wasm`/`meta`");
  }
  let cached = htmlRendererCache.get(key);
  if (!cached) {
    if (options.compiled) {
      cached = createHtmlRenderer({
        wasm: options.compiled.wasm,
        atlas: options.compiled.atlas,
        template: options.useTemplate ? options.compiled.template : null,
        meta: options.compiled.meta,
        maxWidth: options.maxWidth,
        maxHeight: options.maxHeight,
      });
    } else if (options.wasm && options.atlas && options.meta) {
      cached = createHtmlRenderer({
        wasm: options.wasm,
        atlas: options.atlas,
        meta: options.meta,
        maxWidth: options.maxWidth,
        maxHeight: options.maxHeight,
      });
    } else {
      throw new Error("cf-og: HTML ImageResponse requires `wasm`, `atlas`, and `meta` when `renderer`/`compiled` is omitted");
    }
    htmlRendererCache.set(key, cached);
  }
  return cached;
}

/**
 * Drop-in Response subclass with `workers-og`-inspired ergonomics and defaults.
 *
 * Primary API — dynamic HTML/CSS mode (like `workers-og`):
 *   `new ImageResponse(htmlString, options)`
 *
 * Optional fast path — pre-compiled template mode (`template.bin` dirty-band DEFLATE):
 *   `new ImageResponse(compiled, values, options)`
 */
export class ImageResponse extends Response {
  constructor(html: string, options?: HtmlImageResponseOptions);
  constructor(
    compiled: CompiledTemplate,
    values?: Record<string, SlotValue> & { styles?: CardStylesMap },
    options?: ImageResponseOptions,
  );
  constructor(
    input: CompiledTemplate | string,
    valuesOrOptions: (Record<string, SlotValue> & { styles?: CardStylesMap }) | HtmlImageResponseOptions = {},
    maybeOptions?: ImageResponseOptions,
  ) {
    let png: Uint8Array<ArrayBuffer>;
    let cold: boolean;
    let status: number | undefined;
    let statusText: string | undefined;
    let initHeaders: HeadersInit | undefined;
    let debug: boolean | undefined;
    let timingHeaders: boolean | undefined;
    let extraMeta: { irBytes: number; nodeCount: number } | null = null;

    if (typeof input === "string") {
      const options = (valuesOrOptions ?? {}) as HtmlImageResponseOptions;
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
      status = options.status;
      statusText = options.statusText;
      initHeaders = options.headers;
      debug = options.debug;
      timingHeaders = options.timingHeaders;
      extraMeta = { irBytes: res.irBytes, nodeCount: res.nodeCount };
    } else {
      const options = maybeOptions ?? {};
      const values = (valuesOrOptions ?? {}) as Record<string, SlotValue> & { styles?: CardStylesMap };
      const renderer = options.renderer ?? getCachedRenderer(input);
      const res = renderer.render(values, {
        debug: options.debug,
        styles: options.styles,
      });
      png = res.png;
      cold = res.cold;
      status = options.status;
      statusText = options.statusText;
      initHeaders = options.headers;
      debug = options.debug;
      timingHeaders = options.timingHeaders;
    }

    const headers = new Headers(initHeaders);
    if (!headers.has("content-type")) {
      headers.set("content-type", "image/png");
    }
    if (!headers.has("cache-control")) {
      headers.set(
        "cache-control",
        debug
          ? "no-cache, no-store"
          : "public, immutable, no-transform, max-age=31536000",
      );
    }
    if (timingHeaders) {
      headers.set("x-cf-og-cold", cold ? "1" : "0");
      headers.set("x-cf-og-bytes", String(png.length));
      if (extraMeta) {
        headers.set("x-cf-og-nodes", String(extraMeta.nodeCount));
        headers.set("x-cf-og-ir-bytes", String(extraMeta.irBytes));
      }
    }

    super(png, {
      status: status ?? 200,
      statusText,
      headers,
    });
  }
}
