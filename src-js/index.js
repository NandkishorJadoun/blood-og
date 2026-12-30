// blood-og runtime (Cloudflare Workers, Node, Bun compatible — zero Node built-ins)

const PAYLOAD_CAP = 4096;
const OUT_CAP_EXTRA = 64 * 1024;
const CRC_TABLE_U32 = 256;
const HASH_U32 = 8192;
const LIST_SEP = "\x1f";
const PAYLOAD_DEBUG = 1;

const textEncoder = new TextEncoder();

function toUint8Array(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  throw new TypeError("Expected Uint8Array, ArrayBuffer, or TypedArray");
}

function encodePayload(slotNames, values, debug) {
  const parts = [];
  let total = 2; // flags (1) + slot_count (1)
  for (let i = 0; i < slotNames.length; i++) {
    const raw = values?.[slotNames[i]];
    let str = "";
    if (Array.isArray(raw)) {
      str = raw.filter((v) => v != null && String(v).length > 0).map(String).join(LIST_SEP);
    } else if (raw != null) {
      str = String(raw);
    }
    const bytes = textEncoder.encode(str);
    parts.push(bytes);
    total += 2 + bytes.length;
  }

  const outLen = Math.min(total, PAYLOAD_CAP);
  const buf = new Uint8Array(outLen);
  const view = new DataView(buf.buffer);
  buf[0] = debug ? PAYLOAD_DEBUG : 0;
  buf[1] = slotNames.length;

  let pos = 2;
  for (let i = 0; i < parts.length; i++) {
    const bytes = parts[i];
    if (pos + 2 > outLen) break;
    const writable = Math.min(bytes.length, outLen - pos - 2);
    view.setUint16(pos, writable, true);
    buf.set(bytes.subarray(0, writable), pos + 2);
    pos += 2 + writable;
  }
  return buf.subarray(0, pos);
}

const rendererCache = new WeakMap();

/**
 * Create a reusable Blood Wasm OG renderer bound to a compiled template.
 * Allocates all linear-memory buffers once per isolate so renders perform
 * zero per-request heap allocations.
 */
export function createRenderer(compiled) {
  const wasmModule = compiled.wasm;
  const templateBytes = toUint8Array(compiled.template);
  const paletteBytes = toUint8Array(compiled.palette);
  const atlasBytes = toUint8Array(compiled.atlas);
  const manifestBytes = toUint8Array(compiled.manifest);
  const slotNames = compiled.meta.slots;

  const width = compiled.meta.width;
  const height = compiled.meta.height;
  const rawLen = height * (width + 1);
  const outCap = rawLen + OUT_CAP_EXTRA;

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
  const palPtr = alloc(paletteBytes.length);
  const atlasPtr = alloc(atlasBytes.length);
  const manifestPtr = alloc(manifestBytes.length);
  const payloadPtr = alloc(PAYLOAD_CAP);
  const outPtr = alloc(outCap);
  const crcPtr = alloc(CRC_TABLE_U32 * 4);
  const hashPtr = alloc(HASH_U32 * 4);

  new Uint8Array(e.memory.buffer, tplPtr, templateBytes.length).set(templateBytes);
  new Uint8Array(e.memory.buffer, palPtr, paletteBytes.length).set(paletteBytes);
  new Uint8Array(e.memory.buffer, atlasPtr, atlasBytes.length).set(atlasBytes);
  new Uint8Array(e.memory.buffer, manifestPtr, manifestBytes.length).set(manifestBytes);
  e.og_init_crc_table(crcPtr, CRC_TABLE_U32);

  let coldFlag = true;

  const renderer = {
    memoryBytes() {
      return e.memory.buffer.byteLength;
    },
    render(values, options = {}) {
      const wasCold = coldFlag;
      coldFlag = false;

      const payload = encodePayload(slotNames, values, Boolean(options.debug));
      new Uint8Array(e.memory.buffer, payloadPtr, payload.length).set(payload);

      const len =
        e.og_render(
          rawPtr,
          rawLen,
          tplPtr,
          templateBytes.length,
          palPtr,
          paletteBytes.length,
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
        ) >>> 0;

      if (len === 0) {
        throw new Error("blood-og: og_render returned 0 (invalid manifest, assets, or buffer size)");
      }

      const png = new Uint8Array(e.memory.buffer, outPtr, len).slice();
      return { png, cold: wasCold };
    },
  };

  return renderer;
}

function getCachedRenderer(compiled) {
  let cached = rendererCache.get(compiled);
  if (!cached) {
    cached = createRenderer(compiled);
    rendererCache.set(compiled, cached);
  }
  return cached;
}

/**
 * Drop-in Response subclass inspired by `workers-og`'s `ImageResponse`.
 * Renders a pre-compiled `blood-og` template into an 8-bit indexed PNG.
 */
export class ImageResponse extends Response {
  constructor(compiled, values = {}, options = {}) {
    const renderer = options.renderer ?? getCachedRenderer(compiled);
    const { png, cold } = renderer.render(values, { debug: options.debug });

    const headers = new Headers(options.headers);
    if (!headers.has("content-type")) {
      headers.set("content-type", "image/png");
    }
    if (options.timingHeaders) {
      headers.set("x-blood-og-cold", cold ? "1" : "0");
      headers.set("x-blood-og-bytes", String(png.length));
    }

    super(png, {
      status: options.status ?? 200,
      statusText: options.statusText,
      headers,
    });
  }
}
