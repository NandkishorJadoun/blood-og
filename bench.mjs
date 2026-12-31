import fs from "node:fs";
import zlib from "node:zlib";
import { performance } from "node:perf_hooks";
import { ImageResponse, createRenderer } from "./src-js/index.js";
import { compileTemplate } from "./src-js/build.js";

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

function adler32(bytes) {
  const BASE = 65521;
  let s1 = 1, s2 = 0;
  for (let i = 0; i < bytes.length; i++) {
    s1 = (s1 + bytes[i]) % BASE;
    s2 = (s2 + s1) % BASE;
  }
  return (((s2 << 16) | s1) >>> 0);
}

function verifyPngRgb(png, width, height, label) {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < 8; i++) {
    if (png[i] !== sig[i]) throw new Error(`${label}: bad PNG signature at byte ${i}`);
  }
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let pos = 8;
  const idatParts = [];
  let ihdr = null;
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
    } else if (type === "IDAT") {
      idatParts.push(png.subarray(dataStart, dataEnd));
    } else if (type === "IEND") {
      sawIend = true;
      pos = dataEnd + 4;
      break;
    }
    pos = dataEnd + 4;
  }

  if (!ihdr || ihdr.width !== width || ihdr.height !== height || ihdr.bitDepth !== 8 || ihdr.colorType !== 2) {
    throw new Error(`${label}: invalid IHDR ${JSON.stringify(ihdr)}`);
  }
  if (!sawIend || pos !== png.length) throw new Error(`${label}: missing IEND or trailing bytes`);

  const zBytes = Buffer.concat(idatParts.map((p) => Buffer.from(p)));
  const inflated = zlib.inflateSync(zBytes);
  const expectedLen = height * (1 + width * 3);
  if (inflated.length !== expectedLen) {
    throw new Error(`${label}: inflated len ${inflated.length} != ${expectedLen}`);
  }
  // Exact Adler-32 check against zlib trailer
  const storedAdler = zBytes.readUInt32BE(zBytes.length - 4);
  const calcAdler = adler32(inflated);
  if (storedAdler !== calcAdler) {
    throw new Error(`${label}: Adler-32 mismatch stored=0x${storedAdler.toString(16)} calc=0x${calcAdler.toString(16)}`);
  }
}

// Create a small synthetic RGBA gradient avatar (32x32) to verify inline RGBA image blits + circle SDF clipping
function makeAvatarRgba(w = 32, h = 32) {
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      data[i] = Math.round((x / (w - 1)) * 220 + 35);
      data[i + 1] = Math.round((y / (h - 1)) * 140 + 60);
      data[i + 2] = 210;
      data[i + 3] = 255;
    }
  }
  return { width: w, height: h, data };
}

const AVATAR = makeAvatarRgba(32, 32);

const SAMPLES = [
  {
    name: "bangalore",
    values: {
      eyebrow: "COMMUNITY DOSSIER",
      badge: "verified",
      avatar: AVATAR,
      subtitle: "Bangalore · Karnataka",
      title: "r/bangalore",
      description:
        "News, city questions, local recommendations, café guides, and daily discussion — from ₹120 filter coffee to tech & transit.",
      pills: ["Karnataka", "City", "English", "Bengaluru"],
      statLabel: "820K members",
      host: "indiansubreddits.com",
    },
  },
  {
    name: "long",
    values: {
      eyebrow: "REVIEWED DIRECTORY",
      badge: "spark",
      subtitle: "", // hidden cleanly via hideIfEmpty -> re-centers middle column!
      title: "Find active Indian communities on Reddit across every state.",
      description:
        "A curated, searchable index of India-focused subreddits across cities, languages, €uro/£/₹ finance, study, and careers.\nUpdated weekly with moderator checks.",
      pills: ["Regions", "Languages", "Study & Work", "Finance", "Food & Travel", "Technology"],
      statLabel: "Verified index",
      host: "indiansubreddits.com",
    },
    styles: {
      eyebrowBox: { backgroundColor: "#dbeafe", borderColor: "#93c5fd" },
      eyebrow: { color: "#1d4ed8" },
    },
  },
  {
    name: "worstcase",
    values: {
      eyebrow: "STRESS TEST · FULL HEIGHT",
      badge: "verified",
      avatar: AVATAR,
      subtitle: "Café · München · São Paulo · ₹1,250 · €99 · £45",
      title: "Very long community headline exercising width-stepped font sizing and ellipsis truncation across two dense lines",
      description:
        "Line one with accented Latin characters: Éclair, naïve, résumé, jalapeño, über, façade.\nLine two with smart punctuation: “hello” — ‘world’… ±5°C · © 2026.\nLine three filling maximum height to push dirty-band coverage close to worst-case CPU load.",
      pills: ["Karnataka", "Maharashtra", "Tamil Nadu", "Delhi NCR", "Kerala", "Gujarat", "West Bengal", "Telangana"],
      statLabel: "1.42M members",
      host: "indiansubreddits.com",
    },
  },
];

function stats(arr) {
  const s = [...arr].sort((a, b) => a - b);
  const pct = (p) => s[Math.min(s.length - 1, Math.floor(s.length * p))];
  return { min: s[0], median: pct(0.5), p95: pct(0.95), max: s[s.length - 1] };
}

const wasmBytes = fs.readFileSync(WASM_PATH);
const template = fs.readFileSync(`${OUT_DIR}/template.bin`);
const atlas = fs.readFileSync(`${OUT_DIR}/atlas.bin`);
const manifest = fs.readFileSync(`${OUT_DIR}/manifest.bin`);
const meta = JSON.parse(fs.readFileSync(`${OUT_DIR}/meta.json`, "utf8"));
const wasm = new WebAssembly.Module(wasmBytes);
const compiled = { wasm, template, atlas, manifest, meta };

console.log(`=== blood-og v2 Benchmark (Static/Dynamic Split + Mini-Flex IR + Dirty-Band RGB) ===`);
console.log(`Wasm binary  : ${wasmBytes.length.toLocaleString()} B raw / ${zlib.gzipSync(wasmBytes).length.toLocaleString()} B gzip`);
console.log(`template.bin : ${template.length.toLocaleString()} B raw / ${zlib.gzipSync(template).length.toLocaleString()} B gzip (${meta.bandCount} bands @ ${meta.bandHeight}px, ${meta.templateDeflateBytes.toLocaleString()} B pre-deflated)`);
console.log(`atlas.bin    : ${atlas.length.toLocaleString()} B raw / ${zlib.gzipSync(atlas).length.toLocaleString()} B gzip (${meta.fontSlots} font slots, ${Object.keys(meta.sprites).length} sprites)`);
console.log(`manifest.bin : ${manifest.length.toLocaleString()} B raw (${meta.nodeCount} IR nodes, ${meta.slots.length} slots)\n`);

const totalGzip =
  zlib.gzipSync(wasmBytes).length +
  zlib.gzipSync(template).length +
  zlib.gzipSync(atlas).length +
  zlib.gzipSync(manifest).length;
console.log(`Total gzip   : ${(totalGzip / 1024).toFixed(2)} KiB\n`);

fs.mkdirSync("dist", { recursive: true });

// Cold render via ImageResponse
const coldCompiled = { ...compiled };
const tCold0 = performance.now();
const coldRes = new ImageResponse(coldCompiled, SAMPLES[0].values, { timingHeaders: true });
const coldPng = new Uint8Array(await coldRes.arrayBuffer());
const tCold = performance.now() - tCold0;
verifyPngRgb(coldPng, meta.width, meta.height, "cold-bangalore");
if (coldRes.headers.get("content-type") !== "image/png") {
  throw new Error(`Expected image/png content-type, got ${coldRes.headers.get("content-type")}`);
}
if (!coldRes.headers.get("cache-control")?.includes("immutable")) {
  throw new Error(`Expected default immutable cache-control header`);
}

// Render & verify sample cards + debug card
const renderer = createRenderer(compiled);
const memBefore = renderer.memoryBytes();

console.log(`Sample cards (via ImageResponse, 24-bit RGB truecolor):`);
for (const s of SAMPLES) {
  const res = new ImageResponse(compiled, s.values, {
    renderer,
    styles: s.styles,
    timingHeaders: true,
  });
  const png = new Uint8Array(await res.arrayBuffer());
  verifyPngRgb(png, meta.width, meta.height, s.name);
  const outPath = `dist/v2-${s.name}.png`;
  fs.writeFileSync(outPath, png);
  console.log(`  ${s.name.padEnd(10)}: ${png.length.toLocaleString().padStart(7)} B  (PASS -> ${outPath})`);
}

const dbgRes = new ImageResponse(compiled, SAMPLES[0].values, { renderer, debug: true });
const dbgPng = new Uint8Array(await dbgRes.arrayBuffer());
verifyPngRgb(dbgPng, meta.width, meta.height, "debug-bangalore");
fs.writeFileSync("dist/v2-bangalore-debug.png", dbgPng);
console.log(`  debug     : ${dbgPng.length.toLocaleString().padStart(7)} B  (PASS -> dist/v2-bangalore-debug.png)`);

// Also test the HTML template example end-to-end
const htmlMod = await import("./examples/html-template.config.mjs");
const htmlCompiled = await compileTemplate(htmlMod.default);
const htmlRes = new ImageResponse(
  { wasm, ...htmlCompiled },
  {
    badge: "BLOOD-OG V2 HTML",
    title: "Workers-OG ergonomics inside 10 ms CPU",
    subtitle: "Compiled from inline HTML + CSS + SVG at build time. Composited in truecolor RGB with zero halos.",
    tags: ["Mini-Flex IR", "Dirty-Band PNG", "Unicode ₹ € £", "Zero Imports"],
    author: "blood-og.dev",
  },
);
const htmlPng = new Uint8Array(await htmlRes.arrayBuffer());
verifyPngRgb(htmlPng, 1200, 630, "html-template");
fs.writeFileSync("dist/v2-html-template.png", htmlPng);
console.log(`  html-tpl  : ${htmlPng.length.toLocaleString().padStart(7)} B  (PASS -> dist/v2-html-template.png)`);

// Warm benchmark across alternating cards
const WARMUP = 20;
const ITERS = 200;
for (let i = 0; i < WARMUP; i++) {
  const s = SAMPLES[i % SAMPLES.length];
  renderer.render(s.values, { styles: s.styles });
}
const times = [];
for (let i = 0; i < ITERS; i++) {
  const s = SAMPLES[i % SAMPLES.length];
  const t0 = performance.now();
  renderer.render(s.values, { styles: s.styles });
  times.push(performance.now() - t0);
}
const worstTimes = [];
for (let i = 0; i < 60; i++) {
  const t0 = performance.now();
  renderer.render(SAMPLES[2].values);
  worstTimes.push(performance.now() - t0);
}
const memAfter = renderer.memoryBytes();
const st = stats(times);
const ws = stats(worstTimes);

console.log(`\nLinear memory: ${(memBefore / 1024).toFixed(0)} KB -> ${(memAfter / 1024).toFixed(0)} KB (growth: ${memAfter - memBefore} B)`);
console.log(
  `Mixed warm (${ITERS} iters, cold=${tCold.toFixed(3)} ms): median=${st.median.toFixed(3)} ms  p95=${st.p95.toFixed(3)} ms  min=${st.min.toFixed(3)} ms  max=${st.max.toFixed(3)} ms`,
);
console.log(
  `Worst-case dense card (60 iters): median=${ws.median.toFixed(3)} ms  p95=${ws.p95.toFixed(3)} ms  min=${ws.min.toFixed(3)} ms  max=${ws.max.toFixed(3)} ms`,
);
