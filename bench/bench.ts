import { Buffer } from 'node:buffer'
import fs from 'node:fs'
import { performance } from 'node:perf_hooks'
import zlib from 'node:zlib'
import { createHtmlRenderer, ImageResponse } from '../packages/cf-og/dist/index.js'

const WASM_PATH = 'packages/cf-og/dist/cf_og.wasm'
const OUT_DIR = 'assets/out'

interface PngIhdr {
  width: number
  height: number
  bitDepth: number
  colorType: number
}

interface TimingStats {
  median: number
  p95: number
  min: number
  max: number
}

interface TemplateMeta {
  width: number
  height: number
  bandCount: number
  bandHeight: number
  templateDeflateBytes: number
  fontSlots: number
  sprites: Record<string, number>
}

interface BgHtmlSample {
  name: string
  html: string
}

interface DynSample {
  name: string
  width: number
  height: number
  html: string
}

const CRC_TABLE = new Uint32Array(256)
for (let i = 0; i < 256; i++) {
  let c = i
  for (let k = 0; k < 8; k++) {
    c = c & 1
      ? 0xEDB88320 ^ (c >>> 1)
      : c >>> 1
  }
  CRC_TABLE[i] = c >>> 0
}

function crc32(bytes: Uint8Array): number {
  let c = 0xFFFFFFFF
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8)
  return (c ^ 0xFFFFFFFF) >>> 0
}

function adler32(bytes: Uint8Array): number {
  const BASE = 65521
  let s1 = 1
  let s2 = 0
  for (let i = 0; i < bytes.length; i++) {
    s1 = (s1 + bytes[i]) % BASE
    s2 = (s2 + s1) % BASE
  }
  return (((s2 << 16) | s1) >>> 0)
}

function verifyPngRgb(png: Uint8Array, width: number, height: number, label: string): void {
  const sig = [
    0x89,
    0x50,
    0x4E,
    0x47,
    0x0D,
    0x0A,
    0x1A,
    0x0A,
  ]
  for (let i = 0; i < 8; i++) {
    if (png[i] !== sig[i])
      throw new Error(`${label}: bad PNG signature at byte ${i}`)
  }
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength)
  let pos = 8
  const idatParts: Uint8Array[] = []
  let ihdr: PngIhdr | null = null
  let sawIend = false

  while (pos < png.length) {
    const len = view.getUint32(pos, false)
    const type = String.fromCharCode(...png.subarray(pos + 4, pos + 8))
    const dataStart = pos + 8
    const dataEnd = dataStart + len
    const storedCrc = view.getUint32(dataEnd, false)
    const calcCrc = crc32(png.subarray(pos + 4, dataEnd))
    if (storedCrc !== calcCrc)
      throw new Error(`${label}: CRC mismatch in ${type}`)
    if (type === 'IHDR') {
      ihdr = {
        width: view.getUint32(dataStart, false),
        height: view.getUint32(dataStart + 4, false),
        bitDepth: png[dataStart + 8],
        colorType: png[dataStart + 9],
      }
    }
    else if (type === 'IDAT') {
      idatParts.push(png.subarray(dataStart, dataEnd))
    }
    else if (type === 'IEND') {
      sawIend = true
      pos = dataEnd + 4
      break
    }
    pos = dataEnd + 4
  }

  if (!ihdr || ihdr.width !== width || ihdr.height !== height || ihdr.bitDepth !== 8 || ihdr.colorType !== 2) {
    throw new Error(`${label}: invalid IHDR ${JSON.stringify(ihdr)}`)
  }
  if (!sawIend || pos !== png.length)
    throw new Error(`${label}: missing IEND or trailing bytes`)

  const zBytes = Buffer.concat(idatParts.map(p => Buffer.from(p)))
  const inflated = zlib.inflateSync(zBytes)
  const expectedLen = height * (1 + width * 3)
  if (inflated.length !== expectedLen) {
    throw new Error(`${label}: inflated len ${inflated.length} != ${expectedLen}`)
  }
  const storedAdler = zBytes.readUInt32BE(zBytes.length - 4)
  const calcAdler = adler32(inflated)
  if (storedAdler !== calcAdler) {
    throw new Error(`${label}: Adler-32 mismatch stored=0x${storedAdler.toString(16)} calc=0x${calcAdler.toString(16)}`)
  }
}

function stats(arr: number[]): TimingStats {
  const s = [...arr].sort((a, b) => a - b)
  return {
    median: s[Math.floor(s.length / 2)],
    p95: s[Math.min(s.length - 1, Math.floor(s.length * 0.95))],
    min: s[0],
    max: s[s.length - 1],
  }
}

const wasmBytes = fs.readFileSync(WASM_PATH)
const template = fs.readFileSync(`${OUT_DIR}/template.bin`)
const atlas = fs.readFileSync(`${OUT_DIR}/atlas.bin`)
const meta: TemplateMeta = JSON.parse(fs.readFileSync(`${OUT_DIR}/meta.json`, 'utf8'))
const wasm = new WebAssembly.Module(wasmBytes)

console.log(`=== cf-og v2 Benchmark (Dynamic HTML + Optional SVG Background Fast Path) ===`)
console.log(`Wasm binary  : ${wasmBytes.length.toLocaleString()} B raw / ${zlib.gzipSync(wasmBytes).length.toLocaleString()} B gzip`)
console.log(`template.bin : ${template.length.toLocaleString()} B raw / ${zlib.gzipSync(template).length.toLocaleString()} B gzip (${meta.bandCount} bands @ ${meta.bandHeight}px, ${meta.templateDeflateBytes.toLocaleString()} B pre-deflated)`)
console.log(`atlas.bin    : ${atlas.length.toLocaleString()} B raw / ${zlib.gzipSync(atlas).length.toLocaleString()} B gzip (${meta.fontSlots} font slots, ${Object.keys(meta.sprites).length} sprites)\n`)

const totalGzip
  = zlib.gzipSync(wasmBytes).length
    + zlib.gzipSync(template).length
    + zlib.gzipSync(atlas).length
console.log(`Total gzip   : ${(totalGzip / 1024).toFixed(2)} KiB\n`)

fs.mkdirSync('dist', { recursive: true })

// 1. Dynamic HTML over pre-rasterized SVG background (`template.bin` dirty-band fast path)
const bgRenderer = createHtmlRenderer({
  wasm,
  atlas,
  template,
  meta,
  maxWidth: meta.width,
  maxHeight: meta.height,
})

const BG_HTML_SAMPLES: BgHtmlSample[] = [
  {
    name: 'bg-bangalore',
    html: `<div style="display:flex;position:relative;width:1200px;height:630px;flex-direction:column;">
      <div style="display:flex;position:absolute;left:650px;top:90px;width:442px;height:36px;flex-direction:row;justify-content:flex-end;align-items:center;gap:10px;">
        <img src="sprite:verified" style="width:24px;height:24px;border-radius:12px;" />
        <div style="display:flex;flex-direction:row;align-items:center;height:32px;padding:0 14px;background-color:#f5e6dc;border-radius:6px;">
          <span style="font-family:mono;font-size:15px;color:#a93511;text-transform:uppercase;-webkit-line-clamp:1;">COMMUNITY DOSSIER</span>
        </div>
      </div>
      <div style="display:flex;position:absolute;left:108px;top:152px;width:984px;height:320px;flex-direction:column;justify-content:center;align-items:start;gap:14px;">
        <span style="font-family:mono;font-size:17px;color:#a93511;max-width:940px;-webkit-line-clamp:1;">Bangalore · Karnataka</span>
        <h1 style="font-family:newsreader;font-size:60px;color:#181615;width:984px;max-width:984px;-webkit-line-clamp:2;text-overflow:ellipsis;">r/bangalore</h1>
        <p style="font-family:jakarta;font-size:25px;color:#645e56;width:984px;max-width:984px;-webkit-line-clamp:3;text-overflow:ellipsis;">News, city questions, local recommendations, café guides, and daily discussion — from ₹120 filter coffee to tech &amp; transit.</p>
      </div>
      <div style="display:flex;position:absolute;left:108px;top:500px;width:984px;height:76px;flex-direction:row;justify-content:space-between;align-items:center;gap:20px;">
        <div style="display:flex;flex-wrap:wrap;max-width:590px;gap:10px;row-gap:8px;align-items:center;">
          <span style="font-family:mono;font-size:15px;color:#181615;background-color:#f7f4ee;border:1px solid #ded7ca;border-radius:6px;padding:6px 12px;">Karnataka</span>
          <span style="font-family:mono;font-size:15px;color:#181615;background-color:#f7f4ee;border:1px solid #ded7ca;border-radius:6px;padding:6px 12px;">City</span>
          <span style="font-family:mono;font-size:15px;color:#181615;background-color:#f7f4ee;border:1px solid #ded7ca;border-radius:6px;padding:6px 12px;">English</span>
          <span style="font-family:mono;font-size:15px;color:#181615;background-color:#f7f4ee;border:1px solid #ded7ca;border-radius:6px;padding:6px 12px;">Bengaluru</span>
        </div>
        <div style="display:flex;flex-direction:row;align-items:center;gap:18px;">
          <span style="font-family:mono;font-size:16px;color:#181615;-webkit-line-clamp:1;">820K members</span>
          <span style="font-family:mono;font-size:15px;color:#645e56;-webkit-line-clamp:1;">indiansubreddits.com</span>
        </div>
      </div>
    </div>`,
  },
  {
    name: 'bg-long',
    html: `<div style="display:flex;position:relative;width:1200px;height:630px;flex-direction:column;">
      <div style="display:flex;position:absolute;left:108px;top:152px;width:984px;height:320px;flex-direction:column;justify-content:center;align-items:start;gap:14px;">
        <span style="font-family:mono;font-size:17px;color:#a93511;-webkit-line-clamp:1;">Pan-India · Technology &amp; Startups</span>
        <h1 style="font-family:newsreader;font-size:60px;color:#181615;width:984px;max-width:984px;-webkit-line-clamp:2;text-overflow:ellipsis;">r/developersIndia — Engineering, Careers &amp; Open Source</h1>
        <p style="font-family:jakarta;font-size:25px;color:#645e56;width:984px;max-width:984px;-webkit-line-clamp:3;text-overflow:ellipsis;">A large community discussing systems programming, web performance, salaries (₹12L–₹80L), distributed databases, and open-source tooling built across India.</p>
      </div>
    </div>`,
  },
]

const tCold0 = performance.now()
const coldRes = new ImageResponse(BG_HTML_SAMPLES[0].html, {
  renderer: bgRenderer,
  width: meta.width,
  height: meta.height,
  timingHeaders: true,
})
const coldPng = new Uint8Array(await coldRes.arrayBuffer())
const tCold = performance.now() - tCold0
verifyPngRgb(coldPng, meta.width, meta.height, 'cold-bg-bangalore')
if (coldRes.headers.get('content-type') !== 'image/png') {
  throw new Error(`Expected image/png content-type, got ${coldRes.headers.get('content-type')}`)
}
if (!coldRes.headers.get('cache-control')?.includes('immutable')) {
  throw new Error(`Expected default immutable cache-control header`)
}

const memBefore = bgRenderer.memoryBytes()
console.log(`Background fast path (dynamic HTML + template.bin):`)
for (const s of BG_HTML_SAMPLES) {
  const res = new ImageResponse(s.html, {
    renderer: bgRenderer,
    width: meta.width,
    height: meta.height,
    timingHeaders: true,
  })
  const png = new Uint8Array(await res.arrayBuffer())
  verifyPngRgb(png, meta.width, meta.height, s.name)
  const outPath = `dist/v2-${s.name}.png`
  fs.writeFileSync(outPath, png)
  console.log(`  ${s.name.padEnd(14)}: ${png.length.toLocaleString().padStart(7)} B  (${res.headers.get('x-cf-og-nodes')} nodes, ${res.headers.get('x-cf-og-ir-bytes')} B IR, PASS -> ${outPath})`)
}

for (let i = 0; i < 20; i++) {
  bgRenderer.render(BG_HTML_SAMPLES[i % BG_HTML_SAMPLES.length].html, {
    width: meta.width,
    height: meta.height,
  })
}
const bgTimes: number[] = []
for (let i = 0; i < 200; i++) {
  const t0 = performance.now()
  bgRenderer.render(BG_HTML_SAMPLES[i % BG_HTML_SAMPLES.length].html, {
    width: meta.width,
    height: meta.height,
  })
  bgTimes.push(performance.now() - t0)
}
const memAfter = bgRenderer.memoryBytes()
const bs = stats(bgTimes)
console.log(`Linear memory (background): ${(memBefore / 1024).toFixed(0)} KB -> ${(memAfter / 1024).toFixed(0)} KB (growth: ${memAfter - memBefore} B)`)
console.log(
  `Background warm (200 iters, cold=${tCold.toFixed(3)} ms): median=${bs.median.toFixed(3)} ms  p95=${bs.p95.toFixed(3)} ms  min=${bs.min.toFixed(3)} ms  max=${bs.max.toFixed(3)} ms`,
)

// 2. Pure dynamic HTML/CSS (no template.bin, pre-baked atlas only)
const htmlRenderer = createHtmlRenderer({
  wasm,
  atlas,
  meta,
  maxWidth: 1200,
  maxHeight: 630,
})
const DYN_SAMPLES: DynSample[] = [
  {
    name: 'dyn-hero',
    width: 1200,
    height: 630,
    html: `<div style="display:flex;flex-direction:column;justify-content:space-between;width:100vw;height:100vh;padding:72px 84px;background:linear-gradient(135deg, #111827, #312e81);">
      <div style="display:flex;flex-direction:row;justify-content:space-between;align-items:center;width:100%;">
        <div style="display:flex;padding:8px 16px;background-color:#a5b4fc2b;border:1px solid #a5b4fc66;border-radius:99px;">
          <span style="font-family:mono;font-size:15px;color:#c7d2fe;text-transform:uppercase;">PER-REQUEST HTML</span>
        </div>
        <img src="sprite:spark" style="width:24px;height:24px;" />
      </div>
      <div style="display:flex;flex-direction:column;gap:20px;width:100%;">
        <h1 style="font-family:newsreader;font-size:60px;color:#f9fafb;width:100%;-webkit-line-clamp:2;text-overflow:ellipsis;">Arbitrary HTML/CSS inside 10 ms CPU</h1>
        <p style="font-family:jakarta;font-size:25px;color:#d1d5db;width:92%;-webkit-line-clamp:3;">Parsed directly to BOGF Mini-Flex IR at request time. Zero Resvg, zero Yoga, zero template.bin.</p>
      </div>
      <div style="display:flex;flex-direction:row;justify-content:space-between;align-items:center;width:100%;">
        <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;">
          <span style="font-family:mono;font-size:15px;color:#e0e7ff;background-color:#1e1b4b;border:1px solid #4338ca;border-radius:6px;padding:6px 12px;">HTML -> BOGF</span>
          <span style="font-family:mono;font-size:15px;color:#e0e7ff;background-color:#1e1b4b;border:1px solid #4338ca;border-radius:6px;padding:6px 12px;">Linear Gradient</span>
          <span style="font-family:mono;font-size:15px;color:#e0e7ff;background-color:#1e1b4b;border:1px solid #4338ca;border-radius:6px;padding:6px 12px;">₹ € £</span>
          <span style="font-family:mono;font-size:15px;color:#e0e7ff;background-color:#1e1b4b;border:1px solid #4338ca;border-radius:6px;padding:6px 12px;">0 B growth</span>
        </div>
        <span style="font-family:mono;font-size:16px;color:#9ca3af;">cf-og.dev</span>
      </div>
    </div>`,
  },
  {
    name: 'dyn-split',
    width: 1200,
    height: 630,
    html: `<div style="display:flex;flex-direction:row;width:100vw;height:100vh;padding:64px;gap:48px;align-items:center;background:linear-gradient(135deg, #0f172a, #1e3a8a);">
      <div style="display:flex;flex-direction:column;flex-grow:1;gap:18px;">
        <div style="display:flex;padding:6px 14px;background-color:#38bdf833;border:1px solid #38bdf888;border-radius:99px;">
          <span style="font-family:mono;font-size:15px;color:#bae6fd;text-transform:uppercase;">SPLIT FLEX LAYOUT</span>
        </div>
        <h1 style="font-family:newsreader;font-size:52px;color:#f8fafc;-webkit-line-clamp:2;">Two-column dynamic card with flexGrow</h1>
        <p style="font-family:jakarta;font-size:25px;color:#cbd5e1;-webkit-line-clamp:3;">No pre-compiled layout. Swap columns, cards, gradients, and dimensions on every request.</p>
      </div>
      <div style="display:flex;flex-direction:column;width:300px;padding:28px;gap:14px;background-color:#0f172a99;border:1px solid #60a5fa66;border-radius:16px;">
        <img src="sprite:spark" style="width:24px;height:24px;" />
        <span style="font-family:mono;font-size:16px;color:#7dd3fc;">Workers Free</span>
        <span style="font-family:newsreader;font-size:44px;color:#ffffff;">~3 ms</span>
        <span style="font-family:jakarta;font-size:25px;color:#94a3b8;">0 B growth · ₹0</span>
      </div>
    </div>`,
  },
  {
    name: 'dyn-compact',
    width: 800,
    height: 420,
    html: `<div style="display:flex;flex-direction:column;justify-content:space-between;width:100%;height:100%;padding:48px;background:linear-gradient(180deg, #fffdf9, #f5e6dc);">
      <div style="display:flex;flex-direction:row;align-items:center;gap:12px;">
        <img src="sprite:verified" style="width:24px;height:24px;border-radius:12px;" />
        <span style="font-family:mono;font-size:16px;color:#a93511;text-transform:uppercase;">DYNAMIC 800×420</span>
      </div>
      <h1 style="font-family:newsreader;font-size:44px;color:#181615;-webkit-line-clamp:2;">Per-request width & height with vertical gradient</h1>
      <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;">
        <span style="font-family:mono;font-size:15px;color:#181615;background-color:#fffdf9;border:1px solid #ded7ca;border-radius:6px;padding:6px 12px;">800×420</span>
        <span style="font-family:mono;font-size:15px;color:#181615;background-color:#fffdf9;border:1px solid #ded7ca;border-radius:6px;padding:6px 12px;">No template.bin</span>
        <span style="font-family:mono;font-size:15px;color:#181615;background-color:#fffdf9;border:1px solid #ded7ca;border-radius:6px;padding:6px 12px;">Pure Blood</span>
      </div>
    </div>`,
  },
]

const dynMemBefore = htmlRenderer.memoryBytes()
console.log(`\nDynamic per-request HTML/CSS mode (no template.bin, pre-baked atlas only):`)
for (const d of DYN_SAMPLES) {
  const res = new ImageResponse(d.html, {
    renderer: htmlRenderer,
    width: d.width,
    height: d.height,
    timingHeaders: true,
  })
  const png = new Uint8Array(await res.arrayBuffer())
  verifyPngRgb(png, d.width, d.height, d.name)
  const outPath = `dist/v2-${d.name}.png`
  fs.writeFileSync(outPath, png)
  console.log(
    `  ${d.name.padEnd(12)}: ${png.length.toLocaleString().padStart(7)} B  (${d.width}x${d.height}, ${res.headers.get('x-cf-og-nodes')} nodes, ${res.headers.get('x-cf-og-ir-bytes')} B IR, PASS -> ${outPath})`,
  )
}
for (let i = 0; i < 20; i++) {
  const d = DYN_SAMPLES[i % DYN_SAMPLES.length]
  htmlRenderer.render(d.html, { width: d.width, height: d.height })
}
const dynTimes: number[] = []
for (let i = 0; i < 120; i++) {
  const d = DYN_SAMPLES[i % DYN_SAMPLES.length]
  const t0 = performance.now()
  htmlRenderer.render(d.html, { width: d.width, height: d.height })
  dynTimes.push(performance.now() - t0)
}
const dynMemAfter = htmlRenderer.memoryBytes()
const ds = stats(dynTimes)
console.log(`Linear memory (HTML): ${(dynMemBefore / 1024).toFixed(0)} KB -> ${(dynMemAfter / 1024).toFixed(0)} KB (growth: ${dynMemAfter - dynMemBefore} B)`)
console.log(
  `Dynamic HTML warm (120 iters): median=${ds.median.toFixed(3)} ms  p95=${ds.p95.toFixed(3)} ms  min=${ds.min.toFixed(3)} ms  max=${ds.max.toFixed(3)} ms`,
)
