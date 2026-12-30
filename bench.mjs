import fs from "node:fs";
import zlib from "node:zlib";
import { performance } from "node:perf_hooks";

const WASM_PATH = process.argv[2] ?? "dist/blood_og.wasm";
const WIDTH = 1200;
const HEIGHT = 630;
const ROW_STRIDE = 1 + WIDTH;
const RAW_LEN = HEIGHT * ROW_STRIDE; // 756,630
const OUT_CAP = 800 * 1024; // 819,200
const CRC_TABLE_U32 = 256;
const HASH_U32 = 8192;

// Standard IEEE 802.3 CRC-32 for independent verification.
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function verifyPng(png, label) {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < 8; i++) {
    if (png[i] !== sig[i]) {
      throw new Error(`${label}: bad PNG signature at byte ${i}`);
    }
  }

  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let pos = 8;
  const idatParts = [];
  let ihdr = null;
  let plteLen = 0;
  let sawIend = false;

  while (pos < png.length) {
    const len = view.getUint32(pos, false);
    const typeBytes = png.subarray(pos + 4, pos + 8);
    const type = String.fromCharCode(...typeBytes);
    const dataStart = pos + 8;
    const dataEnd = dataStart + len;
    const storedCrc = view.getUint32(dataEnd, false);
    const calcCrc = crc32(png.subarray(pos + 4, dataEnd));
    if (storedCrc !== calcCrc) {
      throw new Error(
        `${label}: CRC mismatch in ${type} (got 0x${storedCrc.toString(16)}, expected 0x${calcCrc.toString(16)})`,
      );
    }

    const data = png.subarray(dataStart, dataEnd);
    if (type === "IHDR") {
      ihdr = {
        width: view.getUint32(dataStart, false),
        height: view.getUint32(dataStart + 4, false),
        bitDepth: data[8],
        colorType: data[9],
        compression: data[10],
        filter: data[11],
        interlace: data[12],
      };
    } else if (type === "PLTE") {
      plteLen = len;
    } else if (type === "IDAT") {
      idatParts.push(data);
    } else if (type === "IEND") {
      sawIend = true;
      pos = dataEnd + 4;
      break;
    }
    pos = dataEnd + 4;
  }

  if (!ihdr) throw new Error(`${label}: missing IHDR`);
  if (ihdr.width !== WIDTH || ihdr.height !== HEIGHT) {
    throw new Error(`${label}: bad dimensions ${ihdr.width}x${ihdr.height}`);
  }
  if (ihdr.bitDepth !== 8 || ihdr.colorType !== 3) {
    throw new Error(`${label}: expected 8-bit indexed, got ${ihdr.bitDepth}-bit type ${ihdr.colorType}`);
  }
  if (plteLen === 0 || plteLen % 3 !== 0) {
    throw new Error(`${label}: invalid PLTE length ${plteLen}`);
  }
  if (!sawIend || pos !== png.length) {
    throw new Error(`${label}: missing IEND or trailing bytes (${pos}/${png.length})`);
  }

  const idat = Buffer.concat(idatParts.map((p) => Buffer.from(p)));
  const inflated = zlib.inflateSync(idat);
  if (inflated.length !== RAW_LEN) {
    throw new Error(`${label}: inflated length ${inflated.length} != ${RAW_LEN}`);
  }
  for (let y = 0; y < HEIGHT; y++) {
    if (inflated[y * ROW_STRIDE] !== 0) {
      throw new Error(`${label}: row ${y} has filter byte ${inflated[y * ROW_STRIDE]}`);
    }
  }

  // Spot check palette indices: corner bg=0, card center=1, top accent=3
  const px = (x, y) => inflated[y * ROW_STRIDE + 1 + x];
  if (px(0, 0) !== 0 || px(600, 315) !== 1 || px(600, 68) !== 3 || px(600, 61) !== 2) {
    throw new Error(
      `${label}: unexpected pixels bg=${px(0, 0)} card=${px(600, 315)} accent=${px(600, 68)} border=${px(600, 61)}`,
    );
  }

  return inflated;
}

function createRuntime(wasmModule) {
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

  const memPages = () => e.memory.buffer.byteLength;
  const copyOut = (len) => new Uint8Array(e.memory.buffer, outPtr, len).slice();

  return {
    memBytes: () => e.memory.buffer.byteLength,
    copyOut,
    renderStored: () =>
      e.og_render_stored(rawPtr, RAW_LEN, outPtr, OUT_CAP, crcPtr, CRC_TABLE_U32) >>> 0,
    renderDeflate: () =>
      e.og_render_deflate(
        rawPtr,
        RAW_LEN,
        outPtr,
        OUT_CAP,
        crcPtr,
        CRC_TABLE_U32,
        hashPtr,
        HASH_U32,
      ) >>> 0,
  };
}

function stats(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const pct = (p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
  const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
  return { min: sorted[0], median: pct(0.5), p95: pct(0.95), max: sorted[sorted.length - 1], mean };
}

function fmtMs(ms) {
  return `${ms.toFixed(3)} ms`;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

const wasmBytes = fs.readFileSync(WASM_PATH);
const wasmGzip = zlib.gzipSync(wasmBytes);
const wasmModule = new WebAssembly.Module(wasmBytes);

console.log(`=== blood-og Step 1 Benchmark (${WASM_PATH}) ===`);
console.log(`Wasm binary: ${wasmBytes.length.toLocaleString()} B raw / ${wasmGzip.length.toLocaleString()} B gzip`);
console.log(`Canvas: ${WIDTH}x${HEIGHT} 8-bit indexed (${RAW_LEN.toLocaleString()} B with filter bytes)\n`);

// Cold runs (fresh instance: instantiate + buffer alloc + CRC init + first render)
const tColdStored0 = performance.now();
const coldRtStored = createRuntime(wasmModule);
const storedLenCold = coldRtStored.renderStored();
const tColdStored = performance.now() - tColdStored0;

const tColdDeflate0 = performance.now();
const coldRtDeflate = createRuntime(wasmModule);
const deflateLenCold = coldRtDeflate.renderDeflate();
const tColdDeflate = performance.now() - tColdDeflate0;

if (storedLenCold === 0 || deflateLenCold === 0) {
  throw new Error(`Render returned 0 (stored=${storedLenCold}, deflate=${deflateLenCold})`);
}

// Verify PNGs
const storedPng = coldRtStored.copyOut(storedLenCold);
const deflatePng = coldRtDeflate.copyOut(deflateLenCold);

const inflatedStored = verifyPng(storedPng, "stored");
const inflatedDeflate = verifyPng(deflatePng, "deflate");
if (!Buffer.from(inflatedStored).equals(Buffer.from(inflatedDeflate))) {
  throw new Error("stored and deflate PNGs decoded to different scanlines!");
}

fs.mkdirSync("dist", { recursive: true });
fs.writeFileSync("dist/test-stored.png", storedPng);
fs.writeFileSync("dist/test-deflate.png", deflatePng);

console.log(`PNG validation: PASS (IHDR 1200x630 8-bit indexed, PLTE, CRC-32, zlib Adler-32, pixel checks)`);
console.log(`  stored  PNG: ${storedPng.length.toLocaleString()} B (saved dist/test-stored.png)`);
console.log(
  `  deflate PNG: ${deflatePng.length.toLocaleString()} B (${((deflatePng.length / storedPng.length) * 100).toFixed(2)}% of stored, saved dist/test-deflate.png)\n`,
);

// Warm benchmarks on a single reused runtime (zero per-request heap allocation)
const WARMUP = 20;
const ITERS = 200;

const rt = createRuntime(wasmModule);
const memBefore = rt.memBytes();

for (let i = 0; i < WARMUP; i++) rt.renderStored();
const storedSamples = [];
for (let i = 0; i < ITERS; i++) {
  const t0 = performance.now();
  const n = rt.renderStored();
  storedSamples.push(performance.now() - t0);
  if (n !== storedLenCold) throw new Error(`stored length changed: ${n}`);
}

for (let i = 0; i < WARMUP; i++) rt.renderDeflate();
const deflateSamples = [];
for (let i = 0; i < ITERS; i++) {
  const t0 = performance.now();
  const n = rt.renderDeflate();
  deflateSamples.push(performance.now() - t0);
  if (n !== deflateLenCold) throw new Error(`deflate length changed: ${n}`);
}

const memAfter = rt.memBytes();
const sStored = stats(storedSamples);
const sDeflate = stats(deflateSamples);

console.log(`Linear memory: ${(memBefore / 1024).toFixed(0)} KB before -> ${(memAfter / 1024).toFixed(0)} KB after (growth: ${memAfter - memBefore} B)`);
console.log(`\nTiming (${WARMUP} warmup, ${ITERS} timed iterations):`);
console.log(
  `  stored : cold=${fmtMs(tColdStored)}  warm median=${fmtMs(sStored.median)}  p95=${fmtMs(sStored.p95)}  min=${fmtMs(sStored.min)}  max=${fmtMs(sStored.max)}`,
);
console.log(
  `  deflate: cold=${fmtMs(tColdDeflate)}  warm median=${fmtMs(sDeflate.median)}  p95=${fmtMs(sDeflate.p95)}  min=${fmtMs(sDeflate.min)}  max=${fmtMs(sDeflate.max)}`,
);
