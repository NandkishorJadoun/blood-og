import fs from "node:fs";
import zlib from "node:zlib";
import { performance } from "node:perf_hooks";
import { ImageResponse, createRenderer, createHtmlRenderer } from "../packages/cf-og/dist/index.js";
import { compileTemplate } from "../packages/cf-og/dist/build.js";

const WASM_PATH = "packages/cf-og/dist/cf_og.wasm";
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

console.log(`=== cf-og v2 Benchmark (Static/Dynamic Split + Mini-Flex IR + Dirty-Band RGB) ===`);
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

// Also test inline HTML + CSS + embedded <svg> template compilation end-to-end
const htmlFallbackFonts = [];
const dejavuPath = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf";
if (fs.existsSync(dejavuPath)) htmlFallbackFonts.push(fs.readFileSync(dejavuPath));
const htmlCompiled = await compileTemplate({
  width: 1200,
  height: 630,
  bandHeight: 16,
  filterMode: "none",
  alphaBits: 8,
  backgroundColor: "#0f172a",
  templateHtml: `
<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#0f172a"/>
      <stop offset="100%" stop-color="#1e293b"/>
    </linearGradient>
    <radialGradient id="orb" cx="85%" cy="15%" r="55%">
      <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.28"/>
      <stop offset="100%" stop-color="#0f172a" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="1200" height="630" fill="url(#bg)"/>
  <rect width="1200" height="630" fill="url(#orb)"/>
</svg>
<div style="display: flex; flex-direction: column; justify-content: space-between; width: 1200px; height: 630px; padding: 72px 84px;">
  <div style="display: flex; flex-direction: row; align-items: center; gap: 14px;">
    <div style="display: flex; padding: 8px 16px; background-color: #38bdf826; border: 1px solid #38bdf866; border-radius: 99px;">
      <slot name="badge" data-uppercase="true" style="font-family: mono; font-size: 16px; color: #7dd3fc; font-weight: 500;" />
    </div>
  </div>
  <div style="display: flex; flex-direction: column; gap: 18px; width: 1032px;">
    <slot name="title" data-max-lines="2" data-size-steps="56,46" data-ellipsis="true" style="font-family: newsreader; font-size: 68px; line-height: 1.1; color: #f8fafc; width: 1032px; max-width: 1032px;" />
    <slot name="subtitle" data-max-lines="2" style="font-family: jakarta; font-size: 28px; line-height: 1.4; color: #cbd5e1; width: 920px; max-width: 920px;" />
  </div>
  <div style="display: flex; flex-direction: row; justify-content: space-between; align-items: center; width: 1032px;">
    <pill-list name="tags" data-baseline-offset="21" style="display: flex; flex-wrap: wrap; max-width: 720px; gap: 10px; height: 32px;" data-pill-style="font-family: mono; font-size: 15px; color: #e2e8f0; background-color: #334155; border: 1px solid #475569; border-radius: 6px; padding: 0 12px;" />
    <slot name="author" style="font-family: mono; font-size: 18px; color: #94a3b8;" />
  </div>
</div>`,
  fonts: {
    newsreader: fs.readFileSync("assets/fonts/newsreader-latin-600-normal.woff"),
    jakarta: fs.readFileSync("assets/fonts/plus-jakarta-sans-latin-400-normal.woff"),
    mono: fs.readFileSync("assets/fonts/ibm-plex-mono-latin-500-normal.woff"),
  },
  fallbackFonts: htmlFallbackFonts,
});
const htmlRes = new ImageResponse(
  { wasm, ...htmlCompiled },
  {
    badge: "CF-OG V2 HTML",
    title: "Workers-OG ergonomics inside 10 ms CPU",
    subtitle: "Compiled from inline HTML + CSS + SVG at build time. Composited in truecolor RGB with zero halos.",
    tags: ["Mini-Flex IR", "Dirty-Band PNG", "Unicode ₹ € £", "Zero Imports"],
    author: "cf-og.dev",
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

// Dynamic per-request HTML/CSS -> Mini-Flex IR benchmark (template-less mode!)
const htmlRenderer = createHtmlRenderer({
  wasm,
  atlas,
  meta,
  maxWidth: 1200,
  maxHeight: 630,
});
const DYN_SAMPLES = [
  {
    name: "dyn-hero",
    width: 1200,
    height: 630,
    html: `<div style="display:flex;flex-direction:column;justify-content:space-between;width:100vw;height:100vh;padding:72px 84px;background:linear-gradient(135deg, #111827, #312e81);">
      <div style="display:flex;flex-direction:row;justify-content:space-between;align-items:center;width:100%;">
        <div style="display:flex;padding:8px 16px;background-color:#a5b4fc2b;border:1px solid #a5b4fc66;border-radius:99px;">
          <span style="font-family:mono;font-size:15px;color:#c7d2fe;text-transform:uppercase;">PER-REQUEST HTML</span>
        </div>
        <img data-sprite="spark" style="width:24px;height:24px;" />
      </div>
      <div style="display:flex;flex-direction:column;gap:20px;width:100%;">
        <h1 data-max-lines="2" data-size-steps="52,44" data-ellipsis="true" style="font-family:newsreader;font-size:60px;color:#f9fafb;width:100%;">Arbitrary HTML/CSS inside 10 ms CPU</h1>
        <p data-max-lines="3" style="font-family:jakarta;font-size:25px;color:#d1d5db;width:92%;">Parsed directly to BOGF Mini-Flex IR at request time. Zero Resvg, zero Yoga, zero template.bin.</p>
      </div>
      <div style="display:flex;flex-direction:row;justify-content:space-between;align-items:center;width:100%;">
        <pill-list data-items="HTML -> BOGF,Linear Gradient,₹ € £,0 B growth" data-baseline-offset="20" style="display:flex;flex-wrap:wrap;gap:10px;height:30px;" data-pill-style="font-family:mono;font-size:15px;color:#e0e7ff;background-color:#1e1b4b;border:1px solid #4338ca;border-radius:6px;padding:0 12px;" />
        <span style="font-family:mono;font-size:16px;color:#9ca3af;">cf-og.dev</span>
      </div>
    </div>`,
  },
  {
    name: "dyn-split",
    width: 1200,
    height: 630,
    html: `<div style="display:flex;flex-direction:row;width:100vw;height:100vh;padding:64px;gap:48px;align-items:center;background:linear-gradient(135deg, #0f172a, #1e3a8a);">
      <div style="display:flex;flex-direction:column;flex-grow:1;gap:18px;">
        <div style="display:flex;padding:6px 14px;background-color:#38bdf833;border:1px solid #38bdf888;border-radius:99px;">
          <span style="font-family:mono;font-size:15px;color:#bae6fd;text-transform:uppercase;">SPLIT FLEX LAYOUT</span>
        </div>
        <h1 data-max-lines="2" style="font-family:newsreader;font-size:52px;color:#f8fafc;">Two-column dynamic card with flexGrow</h1>
        <p data-max-lines="3" style="font-family:jakarta;font-size:25px;color:#cbd5e1;">No pre-compiled layout. Swap columns, cards, gradients, and dimensions on every request.</p>
      </div>
      <div style="display:flex;flex-direction:column;width:300px;padding:28px;gap:14px;background-color:#0f172a99;border:1px solid #60a5fa66;border-radius:16px;">
        <img data-sprite="spark" style="width:24px;height:24px;" />
        <span style="font-family:mono;font-size:16px;color:#7dd3fc;">Workers Free</span>
        <span style="font-family:newsreader;font-size:44px;color:#ffffff;">~3 ms</span>
        <span style="font-family:jakarta;font-size:25px;color:#94a3b8;">0 B growth · ₹0</span>
      </div>
    </div>`,
  },
  {
    name: "dyn-compact",
    width: 800,
    height: 420,
    html: `<div style="display:flex;flex-direction:column;justify-content:space-between;width:100%;height:100%;padding:48px;background:linear-gradient(180deg, #fffdf9, #f5e6dc);">
      <div style="display:flex;flex-direction:row;align-items:center;gap:12px;">
        <img data-sprite="verified" style="width:24px;height:24px;border-radius:12px;" />
        <span style="font-family:mono;font-size:16px;color:#a93511;text-transform:uppercase;">DYNAMIC 800×420</span>
      </div>
      <h1 data-max-lines="2" style="font-family:newsreader;font-size:44px;color:#181615;">Per-request width & height with vertical gradient</h1>
      <pill-list data-items="800×420,No template.bin,Pure Blood" data-baseline-offset="20" style="display:flex;flex-wrap:wrap;gap:10px;height:30px;" data-pill-style="font-family:mono;font-size:15px;color:#181615;background-color:#fffdf9;border:1px solid #ded7ca;border-radius:6px;padding:0 12px;" />
    </div>`,
  },
];

const dynMemBefore = htmlRenderer.memoryBytes();
console.log(`\nDynamic per-request HTML/CSS mode (no template.bin, pre-baked atlas only):`);
for (const d of DYN_SAMPLES) {
  const res = new ImageResponse(d.html, {
    renderer: htmlRenderer,
    width: d.width,
    height: d.height,
    timingHeaders: true,
  });
  const png = new Uint8Array(await res.arrayBuffer());
  verifyPngRgb(png, d.width, d.height, d.name);
  const outPath = `dist/v2-${d.name}.png`;
  fs.writeFileSync(outPath, png);
  console.log(
    `  ${d.name.padEnd(12)}: ${png.length.toLocaleString().padStart(7)} B  (${d.width}x${d.height}, ${res.headers.get("x-cf-og-nodes")} nodes, ${res.headers.get("x-cf-og-ir-bytes")} B IR, PASS -> ${outPath})`,
  );
}
for (let i = 0; i < 20; i++) {
  const d = DYN_SAMPLES[i % DYN_SAMPLES.length];
  htmlRenderer.render(d.html, { width: d.width, height: d.height });
}
const dynTimes = [];
for (let i = 0; i < 120; i++) {
  const d = DYN_SAMPLES[i % DYN_SAMPLES.length];
  const t0 = performance.now();
  htmlRenderer.render(d.html, { width: d.width, height: d.height });
  dynTimes.push(performance.now() - t0);
}
const dynMemAfter = htmlRenderer.memoryBytes();
const ds = stats(dynTimes);
console.log(`Linear memory (HTML): ${(dynMemBefore / 1024).toFixed(0)} KB -> ${(dynMemAfter / 1024).toFixed(0)} KB (growth: ${dynMemAfter - dynMemBefore} B)`);
console.log(
  `Dynamic HTML warm (120 iters): median=${ds.median.toFixed(3)} ms  p95=${ds.p95.toFixed(3)} ms  min=${ds.min.toFixed(3)} ms  max=${ds.max.toFixed(3)} ms`,
);
