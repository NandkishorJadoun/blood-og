import fs from "node:fs";
import zlib from "node:zlib";
import { performance } from "node:perf_hooks";

const WASM_PATH = "dist/blood_og.wasm";
const TEMPLATE_PATH = "assets/out/template.bin";
const PALETTE_PATH = "assets/out/palette.bin";
const ATLAS_PATH = "assets/out/atlas.bin";

const WIDTH = 1200;
const HEIGHT = 630;
const ROW_STRIDE = 1 + WIDTH;
const RAW_LEN = HEIGHT * ROW_STRIDE; // 756,630
const PALETTE_LEN = 768;
const OUT_CAP = 800 * 1024;
const PAYLOAD_CAP = 2048;
const CRC_TABLE_U32 = 256;
const HASH_U32 = 8192;

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[i] = c >>> 0;
}

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function verifyPng(png, label) {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < 8; i++) {
    if (png[i] !== sig[i]) throw new Error(`${label}: bad PNG signature at byte ${i}`);
  }
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let pos = 8;
  const idatParts = [];
  let ihdr = null;
  let plteLen = 0;
  let sawIend = false;

  while (pos < png.length) {
    const len = view.getUint32(pos, false);
    const type = String.fromCharCode(...png.subarray(pos + 4, pos + 8));
    const dataStart = pos + 8;
    const dataEnd = dataStart + len;
    const storedCrc = view.getUint32(dataEnd, false);
    const calcCrc = crc32(png.subarray(pos + 4, dataEnd));
    if (storedCrc !== calcCrc) throw new Error(`${label}: CRC mismatch in ${type}`);
    if (type === "IHDR") {
      ihdr = {
        width: view.getUint32(dataStart, false),
        height: view.getUint32(dataStart + 4, false),
        bitDepth: png[dataStart + 8],
        colorType: png[dataStart + 9],
      };
    } else if (type === "PLTE") {
      plteLen = len;
    } else if (type === "IDAT") {
      idatParts.push(png.subarray(dataStart, dataEnd));
    } else if (type === "IEND") {
      sawIend = true;
      pos = dataEnd + 4;
      break;
    }
    pos = dataEnd + 4;
  }

  if (!ihdr || ihdr.width !== WIDTH || ihdr.height !== HEIGHT || ihdr.bitDepth !== 8 || ihdr.colorType !== 3) {
    throw new Error(`${label}: invalid IHDR ${JSON.stringify(ihdr)}`);
  }
  if (plteLen !== 768) throw new Error(`${label}: expected 256-entry PLTE (768 B), got ${plteLen}`);
  if (!sawIend || pos !== png.length) throw new Error(`${label}: missing IEND or trailing bytes`);

  const inflated = zlib.inflateSync(Buffer.concat(idatParts.map((p) => Buffer.from(p))));
  if (inflated.length !== RAW_LEN) throw new Error(`${label}: inflated len ${inflated.length} != ${RAW_LEN}`);
  for (let y = 0; y < HEIGHT; y++) {
    if (inflated[y * ROW_STRIDE] !== 0) throw new Error(`${label}: non-zero filter byte at row ${y}`);
  }
}

const enc = new TextEncoder();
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
  const buf = new Uint8Array(total);
  const view = new DataView(buf.buffer);
  let pos = 0;
  for (const f of fields) {
    view.setUint16(pos, f.length, true);
    buf.set(f, pos + 2);
    pos += 2 + f.length;
  }
  return buf;
}

const SAMPLES = [
  {
    name: "bangalore",
    eyebrow: "COMMUNITY DOSSIER",
    subtitle: "Bangalore",
    title: "r/bangalore",
    description:
      "News, city questions, local recommendations, and daily discussion from Bengaluru residents across tech, traffic, food, and events.",
    pills: ["Karnataka", "City", "English"],
    statLabel: "820K members",
    host: "indiansubreddits.com",
  },
  {
    name: "long",
    eyebrow: "REVIEWED DIRECTORY",
    subtitle: "",
    title: "Find active Indian communities on Reddit.",
    description:
      "A curated, searchable index of India-focused subreddits across cities, states, languages, study, and careers.",
    pills: ["Regions", "Languages", "Study & Work"],
    statLabel: "Verified index",
    host: "indiansubreddits.com",
  },
  {
    name: "nsfw",
    eyebrow: "18+ · COMMUNITY",
    subtitle: "Late-night discussion",
    title: "r/indiagamingafterdark",
    description:
      "Mature discussions, game nights, hardware troubleshooting, and candid reviews for adult Indian gamers.",
    pills: ["Gaming", "18+", "Community"],
    statLabel: "48.2K members",
    host: "indiansubreddits.com",
  },
];

function createRuntime(wasmModule, templateBytes, paletteBytes, atlasBytes) {
  const instance = new WebAssembly.Instance(wasmModule, {});
  const e = instance.exports;
  if (typeof e.__wasm_call_ctors === "function") e.__wasm_call_ctors();

  const alloc = (bytes) => {
    const ptr = e.blood_alloc(bytes, 16) >>> 0;
    if (ptr === 0) throw new Error(`blood_alloc(${bytes}) failed`);
    return ptr;
  };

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

  return {
    memBytes: () => e.memory.buffer.byteLength,
    render(payload) {
      new Uint8Array(e.memory.buffer, payloadPtr, payload.length).set(payload);
      const len =
        e.og_render_card(
          rawPtr,
          RAW_LEN,
          tplPtr,
          templateBytes.length,
          palPtr,
          paletteBytes.length,
          atlasPtr,
          atlasBytes.length,
          payloadPtr,
          payload.length,
          outPtr,
          OUT_CAP,
          crcPtr,
          CRC_TABLE_U32,
          hashPtr,
          HASH_U32,
        ) >>> 0;
      if (len === 0) throw new Error("og_render_card returned 0");
      return new Uint8Array(e.memory.buffer, outPtr, len).slice();
    },
  };
}

function stats(samples) {
  const s = [...samples].sort((a, b) => a - b);
  const pct = (p) => s[Math.min(s.length - 1, Math.floor(s.length * p))];
  return { min: s[0], median: pct(0.5), p95: pct(0.95), max: s[s.length - 1] };
}

const wasmBytes = fs.readFileSync(WASM_PATH);
const templateBytes = fs.readFileSync(TEMPLATE_PATH);
const paletteBytes = fs.readFileSync(PALETTE_PATH);
const atlasBytes = fs.readFileSync(ATLAS_PATH);
const wasmModule = new WebAssembly.Module(wasmBytes);

console.log(`=== blood-og Step 2 Benchmark ===`);
console.log(`Wasm binary  : ${wasmBytes.length.toLocaleString()} B raw / ${zlib.gzipSync(wasmBytes).length.toLocaleString()} B gzip`);
console.log(`template.bin : ${templateBytes.length.toLocaleString()} B raw / ${zlib.gzipSync(templateBytes).length.toLocaleString()} B gzip`);
console.log(`palette.bin  : ${paletteBytes.length.toLocaleString()} B raw`);
console.log(`atlas.bin    : ${atlasBytes.length.toLocaleString()} B raw / ${zlib.gzipSync(atlasBytes).length.toLocaleString()} B gzip`);
const totalGz =
  zlib.gzipSync(wasmBytes).length +
  zlib.gzipSync(templateBytes).length +
  zlib.gzipSync(paletteBytes).length +
  zlib.gzipSync(atlasBytes).length;
console.log(`Total gzip   : ${totalGz.toLocaleString()} B\n`);

fs.mkdirSync("dist", { recursive: true });
const encodedSamples = SAMPLES.map((s) => ({ ...s, payload: encodePayload(s) }));

// Cold render (fresh instance + asset copy + CRC init + first card)
const tCold0 = performance.now();
const coldRt = createRuntime(wasmModule, templateBytes, paletteBytes, atlasBytes);
const coldPng = coldRt.render(encodedSamples[0].payload);
const tCold = performance.now() - tCold0;
verifyPng(coldPng, "cold-bangalore");

// Verify & save all 3 sample cards
const rt = createRuntime(wasmModule, templateBytes, paletteBytes, atlasBytes);
const memBefore = rt.memBytes();

console.log(`Sample cards:`);
for (const s of encodedSamples) {
  const png = rt.render(s.payload);
  verifyPng(png, s.name);
  const outPath = `dist/card-${s.name}.png`;
  fs.writeFileSync(outPath, png);
  console.log(`  ${s.name.padEnd(10)}: ${png.length.toLocaleString().padStart(6)} B  (PASS -> ${outPath})`);
}

// Warm benchmark across alternating realistic cards
const WARMUP = 20;
const ITERS = 200;
for (let i = 0; i < WARMUP; i++) rt.render(encodedSamples[i % encodedSamples.length].payload);
const times = [];
for (let i = 0; i < ITERS; i++) {
  const t0 = performance.now();
  rt.render(encodedSamples[i % encodedSamples.length].payload);
  times.push(performance.now() - t0);
}
const memAfter = rt.memBytes();
const st = stats(times);

console.log(`\nLinear memory: ${(memBefore / 1024).toFixed(0)} KB -> ${(memAfter / 1024).toFixed(0)} KB (growth: ${memAfter - memBefore} B)`);
console.log(
  `Timing (cold=${tCold.toFixed(3)} ms, warm ${ITERS} iters): median=${st.median.toFixed(3)} ms  p95=${st.p95.toFixed(3)} ms  min=${st.min.toFixed(3)} ms  max=${st.max.toFixed(3)} ms`,
);
