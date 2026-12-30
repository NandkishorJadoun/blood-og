import fs from "node:fs";
import zlib from "node:zlib";
import { performance } from "node:perf_hooks";
import { ImageResponse, createRenderer } from "./src-js/index.js";

const WASM_PATH = "dist/blood_og.wasm";
const OUT_DIR = "assets/out";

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

function verifyPng(png, width, height, label) {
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

  if (!ihdr || ihdr.width !== width || ihdr.height !== height || ihdr.bitDepth !== 8 || ihdr.colorType !== 3) {
    throw new Error(`${label}: invalid IHDR ${JSON.stringify(ihdr)}`);
  }
  if (plteLen !== 768) throw new Error(`${label}: expected 768-byte PLTE, got ${plteLen}`);
  if (!sawIend || pos !== png.length) throw new Error(`${label}: missing IEND or trailing bytes`);

  const rowStride = width + 1;
  const expectedLen = height * rowStride;
  const inflated = zlib.inflateSync(Buffer.concat(idatParts.map((p) => Buffer.from(p))));
  if (inflated.length !== expectedLen) throw new Error(`${label}: inflated len ${inflated.length} != ${expectedLen}`);
  for (let y = 0; y < height; y++) {
    if (inflated[y * rowStride] !== 0) throw new Error(`${label}: non-zero filter byte at row ${y}`);
  }
}

const SAMPLES = [
  {
    name: "bangalore",
    values: {
      eyebrow: "COMMUNITY DOSSIER",
      subtitle: "Bangalore",
      title: "r/bangalore",
      description:
        "News, city questions, local recommendations, and daily discussion from Bengaluru residents across tech, traffic, food, and events.",
      pills: ["Karnataka", "City", "English"],
      statLabel: "820K members",
      host: "indiansubreddits.com",
    },
  },
  {
    name: "long",
    values: {
      eyebrow: "REVIEWED DIRECTORY",
      subtitle: "",
      title: "Find active Indian communities on Reddit.",
      description:
        "A curated, searchable index of India-focused subreddits across cities, states, languages, study, and careers.",
      pills: ["Regions", "Languages", "Study & Work"],
      statLabel: "Verified index",
      host: "indiansubreddits.com",
    },
  },
  {
    name: "nsfw",
    values: {
      eyebrow: "18+ · COMMUNITY",
      subtitle: "Late-night discussion",
      title: "r/indiagamingafterdark",
      description:
        "Mature discussions, game nights, hardware troubleshooting, and candid reviews for adult Indian gamers.",
      pills: ["Gaming", "18+", "Community"],
      statLabel: "48.2K members",
      host: "indiansubreddits.com",
    },
  },
];

function stats(samples) {
  const s = [...samples].sort((a, b) => a - b);
  const pct = (p) => s[Math.min(s.length - 1, Math.floor(s.length * p))];
  return { min: s[0], median: pct(0.5), p95: pct(0.95), max: s[s.length - 1] };
}

const wasmBytes = fs.readFileSync(WASM_PATH);
const template = fs.readFileSync(`${OUT_DIR}/template.bin`);
const palette = fs.readFileSync(`${OUT_DIR}/palette.bin`);
const atlas = fs.readFileSync(`${OUT_DIR}/atlas.bin`);
const manifest = fs.readFileSync(`${OUT_DIR}/manifest.bin`);
const meta = JSON.parse(fs.readFileSync(`${OUT_DIR}/meta.json`, "utf8"));
const wasm = new WebAssembly.Module(wasmBytes);

const compiled = { wasm, template, palette, atlas, manifest, meta };

console.log(`=== blood-og Generic Library Benchmark ===`);
console.log(`Wasm binary  : ${wasmBytes.length.toLocaleString()} B raw / ${zlib.gzipSync(wasmBytes).length.toLocaleString()} B gzip`);
console.log(`template.bin : ${template.length.toLocaleString()} B raw / ${zlib.gzipSync(template).length.toLocaleString()} B gzip`);
console.log(`palette.bin  : ${palette.length.toLocaleString()} B raw`);
console.log(`atlas.bin    : ${atlas.length.toLocaleString()} B raw / ${zlib.gzipSync(atlas).length.toLocaleString()} B gzip`);
console.log(`manifest.bin : ${manifest.length.toLocaleString()} B raw (${meta.slots.length} slots)\n`);

fs.mkdirSync("dist", { recursive: true });

// Cold render via ImageResponse
const coldCompiled = { ...compiled };
const tCold0 = performance.now();
const coldRes = new ImageResponse(coldCompiled, SAMPLES[0].values, { timingHeaders: true });
const coldPng = new Uint8Array(await coldRes.arrayBuffer());
const tCold = performance.now() - tCold0;
verifyPng(coldPng, meta.width, meta.height, "cold-bangalore");
if (coldRes.headers.get("content-type") !== "image/png") {
  throw new Error(`Expected image/png content-type, got ${coldRes.headers.get("content-type")}`);
}

// Verify & save all 3 sample cards + 1 debug card
const renderer = createRenderer(compiled);
const memBefore = renderer.memoryBytes();

console.log(`Sample cards (via ImageResponse):`);
for (const s of SAMPLES) {
  const res = new ImageResponse(compiled, s.values, { renderer, timingHeaders: true });
  const png = new Uint8Array(await res.arrayBuffer());
  verifyPng(png, meta.width, meta.height, s.name);
  const outPath = `dist/lib-${s.name}.png`;
  fs.writeFileSync(outPath, png);
  console.log(`  ${s.name.padEnd(10)}: ${png.length.toLocaleString().padStart(6)} B  (PASS -> ${outPath})`);
}

const dbgRes = new ImageResponse(compiled, SAMPLES[0].values, { renderer, debug: true });
const dbgPng = new Uint8Array(await dbgRes.arrayBuffer());
verifyPng(dbgPng, meta.width, meta.height, "debug-bangalore");
fs.writeFileSync("dist/lib-bangalore-debug.png", dbgPng);
console.log(`  debug     : ${dbgPng.length.toLocaleString().padStart(6)} B  (PASS -> dist/lib-bangalore-debug.png)`);

// Warm benchmark across alternating cards
const WARMUP = 20;
const ITERS = 200;
for (let i = 0; i < WARMUP; i++) renderer.render(SAMPLES[i % SAMPLES.length].values);
const times = [];
for (let i = 0; i < ITERS; i++) {
  const t0 = performance.now();
  renderer.render(SAMPLES[i % SAMPLES.length].values);
  times.push(performance.now() - t0);
}
const memAfter = renderer.memoryBytes();
const st = stats(times);

console.log(`\nLinear memory: ${(memBefore / 1024).toFixed(0)} KB -> ${(memAfter / 1024).toFixed(0)} KB (growth: ${memAfter - memBefore} B)`);
console.log(
  `Timing (cold=${tCold.toFixed(3)} ms, warm ${ITERS} iters): median=${st.median.toFixed(3)} ms  p95=${st.p95.toFixed(3)} ms  min=${st.min.toFixed(3)} ms  max=${st.max.toFixed(3)} ms`,
);
