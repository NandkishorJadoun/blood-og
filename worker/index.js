import wasmModule from "../dist/blood_og.wasm";

const WIDTH = 1200;
const HEIGHT = 630;
const ROW_STRIDE = 1 + WIDTH;
const RAW_LEN = HEIGHT * ROW_STRIDE; // 756,630
const OUT_CAP = 800 * 1024; // 819,200
const CRC_TABLE_U32 = 256;
const HASH_U32 = 8192;

let runtime = null;

function getRuntime() {
  if (runtime !== null) return { rt: runtime, cold: false };

  const instance = new WebAssembly.Instance(wasmModule, {});
  const e = instance.exports;
  if (typeof e.__wasm_call_ctors === "function") e.__wasm_call_ctors();

  const alloc = (bytes) => {
    const ptr = e.blood_alloc(bytes, 16) >>> 0;
    if (ptr === 0) throw new Error(`blood_alloc(${bytes}) failed`);
    return ptr;
  };

  const rawPtr = alloc(RAW_LEN);
  const outPtr = alloc(OUT_CAP);
  const crcPtr = alloc(CRC_TABLE_U32 * 4);
  const hashPtr = alloc(HASH_U32 * 4);

  e.og_init_crc_table(crcPtr, CRC_TABLE_U32);

  runtime = {
    exports: e,
    rawPtr,
    outPtr,
    crcPtr,
    hashPtr,
  };
  return { rt: runtime, cold: true };
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const mode = url.searchParams.get("mode") === "stored" ? "stored" : "deflate";

    const t0 = performance.now();
    const { rt, cold } = getRuntime();
    const e = rt.exports;

    const len =
      mode === "stored"
        ? e.og_render_stored(rt.rawPtr, RAW_LEN, rt.outPtr, OUT_CAP, rt.crcPtr, CRC_TABLE_U32) >>> 0
        : e.og_render_deflate(
            rt.rawPtr,
            RAW_LEN,
            rt.outPtr,
            OUT_CAP,
            rt.crcPtr,
            CRC_TABLE_U32,
            rt.hashPtr,
            HASH_U32,
          ) >>> 0;

    if (len === 0) {
      return new Response("render failed", { status: 500 });
    }

    // Copy the encoded PNG slice out of reusable linear memory before returning.
    const png = new Uint8Array(e.memory.buffer, rt.outPtr, len).slice();
    const elapsedMs = performance.now() - t0;

    return new Response(png, {
      headers: {
        "content-type": "image/png",
        "cache-control": "no-store",
        "x-blood-og-mode": mode,
        "x-blood-og-cold": cold ? "1" : "0",
        "x-blood-og-bytes": String(len),
        "x-blood-og-ms": elapsedMs.toFixed(3),
      },
    });
  },
};
