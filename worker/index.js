import wasmModule from "../dist/blood_og.wasm";
import templateBuf from "../assets/out/template.bin";
import paletteBuf from "../assets/out/palette.bin";
import atlasBuf from "../assets/out/atlas.bin";

const WIDTH = 1200;
const HEIGHT = 630;
const ROW_STRIDE = 1 + WIDTH;
const RAW_LEN = HEIGHT * ROW_STRIDE; // 756,630
const OUT_CAP = 800 * 1024;
const PAYLOAD_CAP = 2048;
const CRC_TABLE_U32 = 256;
const HASH_U32 = 8192;

const enc = new TextEncoder();
let runtime = null;

function encodePayload(card) {
  const fields = [
    card.eyebrow ?? "",
    card.subtitle ?? "",
    card.title ?? "",
    card.description ?? "",
    card.pills?.[0] ?? "",
    card.pills?.[1] ?? "",
    card.pills?.[2] ?? "",
    card.statLabel ?? "",
    card.host ?? "",
  ].map((s) => enc.encode(s));

  let total = 0;
  for (const f of fields) total += 2 + f.length;
  const buf = new Uint8Array(Math.min(total, PAYLOAD_CAP));
  const view = new DataView(buf.buffer);
  let pos = 0;
  for (const f of fields) {
    if (pos + 2 + f.length > PAYLOAD_CAP) break;
    view.setUint16(pos, f.length, true);
    buf.set(f, pos + 2);
    pos += 2 + f.length;
  }
  return buf.subarray(0, pos);
}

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

  const templateBytes = new Uint8Array(templateBuf);
  const paletteBytes = new Uint8Array(paletteBuf);
  const atlasBytes = new Uint8Array(atlasBuf);

  const rawPtr = alloc(RAW_LEN);
  const tplPtr = alloc(templateBytes.length);
  const palPtr = alloc(paletteBytes.length);
  const atlasPtr = alloc(atlasBytes.length);
  const payloadPtr = alloc(PAYLOAD_CAP);
  const outPtr = alloc(OUT_CAP);
  const crcPtr = alloc(CRC_TABLE_U32 * 4);
  const hashPtr = alloc(HASH_U32 * 4);

  new Uint8Array(e.memory.buffer, tplPtr, templateBytes.length).set(templateBytes);
  new Uint8Array(e.memory.buffer, palPtr, paletteBytes.length).set(paletteBytes);
  new Uint8Array(e.memory.buffer, atlasPtr, atlasBytes.length).set(atlasBytes);
  e.og_init_crc_table(crcPtr, CRC_TABLE_U32);

  runtime = {
    exports: e,
    rawPtr,
    tplPtr,
    tplLen: templateBytes.length,
    palPtr,
    palLen: paletteBytes.length,
    atlasPtr,
    atlasLen: atlasBytes.length,
    payloadPtr,
    outPtr,
    crcPtr,
    hashPtr,
  };
  return { rt: runtime, cold: true };
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const sp = url.searchParams;

    const card = {
      eyebrow: sp.get("eyebrow") ?? "COMMUNITY DOSSIER",
      subtitle: sp.get("subtitle") ?? "Bangalore",
      title: sp.get("title") ?? "r/bangalore",
      description:
        sp.get("desc") ??
        "News, city questions, local recommendations, and daily discussion from Bengaluru residents across tech, traffic, food, and events.",
      pills: [
        sp.get("p0") ?? "Karnataka",
        sp.get("p1") ?? "City",
        sp.get("p2") ?? "English",
      ],
      statLabel: sp.get("stat") ?? "820K members",
      host: sp.get("host") ?? "indiansubreddits.com",
    };

    const payload = encodePayload(card);
    const { rt, cold } = getRuntime();
    const e = rt.exports;

    new Uint8Array(e.memory.buffer, rt.payloadPtr, payload.length).set(payload);

    const len =
      e.og_render_card(
        rt.rawPtr,
        RAW_LEN,
        rt.tplPtr,
        rt.tplLen,
        rt.palPtr,
        rt.palLen,
        rt.atlasPtr,
        rt.atlasLen,
        rt.payloadPtr,
        payload.length,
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

    const png = new Uint8Array(e.memory.buffer, rt.outPtr, len).slice();
    return new Response(png, {
      headers: {
        "content-type": "image/png",
        "cache-control": "no-store",
        "x-blood-og-cold": cold ? "1" : "0",
        "x-blood-og-bytes": String(len),
      },
    });
  },
};
