import { Buffer } from 'node:buffer'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import zlib from 'node:zlib'
import { describe, expect, it, vi } from 'vitest'
import { createHtmlRenderer, ImageResponse } from '../dist/index.js'
import { compileHtmlToRuntimeIR } from '../src/ir-compiler.js'
import { NODE_IMAGE, NODE_TEXT } from '../src/ir/constants.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const wasmPath = path.resolve(__dirname, '../dist/cf_og.wasm')
const outDir = path.resolve(__dirname, '../../../assets/fixtures')

const PNG_SIG = [
  0x89,
  0x50,
  0x4E,
  0x47,
  0x0D,
  0x0A,
  0x1A,
  0x0A,
]

function readIhdr(png: Uint8Array) {
  for (let i = 0; i < PNG_SIG.length; i++) {
    expect(png[i]).toBe(PNG_SIG[i])
  }
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength)
  return {
    width: view.getUint32(16, false),
    height: view.getUint32(20, false),
    bitDepth: png[24],
    colorType: png[25],
  }
}

function decodeRgbPng(png: Uint8Array): { width: number, height: number, pixels: Uint8Array } {
  const { width, height, bitDepth, colorType } = readIhdr(png)
  expect(bitDepth).toBe(8)
  expect(colorType).toBe(2)
  const dv = new DataView(png.buffer, png.byteOffset, png.byteLength)
  const idatParts: Uint8Array[] = []
  let off = 8
  while (off + 8 <= png.length) {
    const len = dv.getUint32(off, false)
    const type = String.fromCharCode(png[off + 4]!, png[off + 5]!, png[off + 6]!, png[off + 7]!)
    if (type === 'IDAT')
      idatParts.push(png.subarray(off + 8, off + 8 + len))
    if (type === 'IEND')
      break
    off += 12 + len
  }
  const idat = Buffer.concat(idatParts)
  const raw = zlib.inflateSync(idat)
  const stride = width * 3
  const pixels = new Uint8Array(height * stride)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!
    expect(filter).toBe(0)
    pixels.set(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)), y * stride)
  }
  return { width, height, pixels }
}

const wasmModule = new WebAssembly.Module(fs.readFileSync(wasmPath))
const template = fs.readFileSync(path.join(outDir, 'template.bin'))
const atlas = fs.readFileSync(path.join(outDir, 'atlas.bin'))
const meta = JSON.parse(fs.readFileSync(path.join(outDir, 'meta.json'), 'utf8'))

describe('imageResponse & Wasm renderer', () => {
  it('renders dynamic per-request HTML/CSS with custom dimensions', async () => {
    const htmlRenderer = createHtmlRenderer({
      wasm: wasmModule,
      atlas,
      meta,
      maxWidth: 1200,
      maxHeight: 630,
    })

    const html = `
      <div style="display:flex;flex-direction:column;justify-content:center;width:100vw;height:100vh;padding:48px;background:linear-gradient(135deg, #0f172a, #1e3a8a);">
        <h1 style="font-family:newsreader;font-size:48px;color:#f8fafc;">Dynamic Card</h1>
        <p style="font-family:jakarta;font-size:24px;color:#cbd5e1;">No template.bin needed.</p>
      </div>
    `

    const res = new ImageResponse(html, {
      renderer: htmlRenderer,
      width: 800,
      height: 420,
      timingHeaders: true,
    })

    expect(res.headers.get('content-type')).toBe('image/png')
    expect(res.headers.get('x-cf-og-cold')).toBe('1')
    expect(Number(res.headers.get('x-cf-og-bytes'))).toBeGreaterThan(0)
    expect(Number(res.headers.get('x-cf-og-init-ms'))).toBeGreaterThanOrEqual(0)
    expect(Number(res.headers.get('x-cf-og-compile-ms'))).toBeGreaterThanOrEqual(0)
    expect(Number(res.headers.get('x-cf-og-render-ms'))).toBeGreaterThanOrEqual(0)
    expect(res.headers.get('server-timing')).toMatch(/^init;dur=\d+\.\d{2}, compile;dur=\d+\.\d{2}, render;dur=\d+\.\d{2}$/)
    const png = new Uint8Array(await res.arrayBuffer())
    expect(readIhdr(png)).toEqual({
      width: 800,
      height: 420,
      bitDepth: 8,
      colorType: 2,
    })

    // Warm render omits x-cf-og-init-ms and init;dur=... from Server-Timing.
    const warmRes = new ImageResponse(html, {
      renderer: htmlRenderer,
      width: 800,
      height: 420,
      timingHeaders: true,
    })
    expect(warmRes.headers.get('x-cf-og-cold')).toBe('0')
    expect(warmRes.headers.get('x-cf-og-init-ms')).toBeNull()
    expect(Number(warmRes.headers.get('x-cf-og-compile-ms'))).toBeGreaterThanOrEqual(0)
    expect(Number(warmRes.headers.get('x-cf-og-render-ms'))).toBeGreaterThanOrEqual(0)
    expect(warmRes.headers.get('server-timing')).toMatch(/^compile;dur=\d+\.\d{2}, render;dur=\d+\.\d{2}$/)
  })

  it('renders dynamic HTML over a pre-rasterized background template.bin when useTemplate is true', async () => {
    const htmlRenderer = createHtmlRenderer({
      wasm: wasmModule,
      atlas,
      template,
      meta,
      maxWidth: meta.width,
      maxHeight: meta.height,
    })

    const html = `
      <div style="display:flex;flex-direction:column;justify-content:center;width:100vw;height:100vh;padding:72px;">
        <h1 style="font-family:newsreader;font-size:48px;color:#181615;">Background Fast Path</h1>
      </div>
    `

    const res = new ImageResponse(html, {
      renderer: htmlRenderer,
      width: meta.width,
      height: meta.height,
      useTemplate: true,
      timingHeaders: true,
    })

    expect(res.headers.get('content-type')).toBe('image/png')
    const png = new Uint8Array(await res.arrayBuffer())
    expect(readIhdr(png)).toEqual({
      width: meta.width,
      height: meta.height,
      bitDepth: 8,
      colorType: 2,
    })
  })

  it('forwards font fallback and unbaked size warnings via onWarning and result.warnings', () => {
    const warnings: string[] = []
    const htmlRenderer = createHtmlRenderer({
      wasm: wasmModule,
      atlas,
      meta,
      maxWidth: 1200,
      maxHeight: 630,
      onWarning: msg => warnings.push(msg),
    })

    const res = htmlRenderer.render(`
      <div style="display:flex;width:100vw;height:100vh;padding:32px;background:#0f172a;">
        <h1 style="font-family:'Inter', 'newsreader', serif;font-size:48px;color:white;">Warned</h1>
      </div>
    `, { width: 640, height: 360 })

    expect(res.warnings).toHaveLength(1)
    expect(res.warnings?.[0]).toContain('font-size 48px for "newsreader" is not baked')
    expect(warnings).toEqual(res.warnings)
  })

  it('starts with a 256 KB output buffer and grows once on PNG overflow', () => {
    const htmlRenderer = createHtmlRenderer({
      wasm: wasmModule,
      atlas,
      meta,
      maxWidth: 1200,
      maxHeight: 630,
    })

    const initialMem = htmlRenderer.memoryBytes()
    // Without template, raw (2.27 MB) + atlas + payload + 256 KB outCap should stay well under 4.5 MB
    // (previously ~6+ MB with worst-case 2.69 MB outCap).
    expect(initialMem).toBeLessThan(4.5 * 1024 * 1024)

    // Deterministic high-entropy RGBA image whose encoded PNG exceeds 256 KB.
    // 256x256x4 = 262,144 B fits within maxPayloadBytes (default 256 KB).
    const w = 240
    const h = 240
    const rgba = new Uint8Array(w * h * 4)
    let seed = 0x12345678
    for (let i = 0; i < rgba.length; i += 4) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      rgba[i] = seed & 0xFF
      rgba[i + 1] = (seed >>> 8) & 0xFF
      rgba[i + 2] = (seed >>> 16) & 0xFF
      rgba[i + 3] = 255
    }

    const renderNoise = () => htmlRenderer.render(
      '<div style="display:flex;width:100vw;height:100vh;background:#000;"><img slot="noise" width="960" height="600" /></div>',
      {
        width: 1200,
        height: 630,
        values: {
          noise: { width: w, height: h, data: rgba },
        },
      },
    )

    const res = renderNoise()

    expect(res.png.length).toBeGreaterThan(256 * 1024)
    expect(readIhdr(res.png)).toEqual({
      width: 1200,
      height: 630,
      bitDepth: 8,
      colorType: 2,
    })

    const grownMem = htmlRenderer.memoryBytes()
    expect(grownMem).toBeGreaterThan(initialMem)

    // Subsequent large renders reuse the grown buffer with zero additional memory growth.
    const res2 = renderNoise()
    expect(res2.png.length).toBe(res.png.length)
    expect(htmlRenderer.memoryBytes()).toBe(grownMem)
  })

  it('renders a text-only root div with linear-gradient without corrupting background or text', () => {
    const htmlRenderer = createHtmlRenderer({
      wasm: wasmModule,
      atlas,
      meta,
      maxWidth: 1200,
      maxHeight: 630,
    })

    const res = htmlRenderer.render(
      '<div style="width:100vw;height:100vh;padding:24px;font-family:jakarta;font-size:24px;color:#f8fafc;background:linear-gradient(135deg, #0f172a, #1e3a8a);">Hello</div>',
      { width: 320, height: 180 },
    )

    const { width, height, pixels } = decodeRgbPng(res.png)
    const pixelAt = (x: number, y: number) => {
      const i = (y * width + x) * 3
      return [pixels[i]!, pixels[i + 1]!, pixels[i + 2]!]
    }

    // Top-left matches c0 (#0f172a), bottom-right interpolates to c1 (#1e3a8a, ±1 from integer rounding).
    expect(pixelAt(0, 0)).toEqual([0x0F, 0x17, 0x2A])
    const [brR, brG, brB] = pixelAt(width - 1, height - 1)
    expect(Math.abs(brR! - 0x1E)).toBeLessThanOrEqual(1)
    expect(Math.abs(brG! - 0x3A)).toBeLessThanOrEqual(1)
    expect(Math.abs(brB! - 0x8A)).toBeLessThanOrEqual(1)

    // Verify bright #f8fafc text pixels appear at the padded top-left baseline (not shifted by 135px or tinted with c1).
    let brightPixels = 0
    for (let y = 24; y < 60; y++) {
      for (let x = 24; x < 160; x++) {
        const [r, g, b] = pixelAt(x, y)
        if (r! > 200 && g! > 200 && b! > 200)
          brightPixels++
      }
    }
    expect(brightPixels).toBeGreaterThan(20)
  })

  it('marks dirty bands for NODE_TEXT lines overflowing explicit height and maxHeight', () => {
    const htmlRenderer = createHtmlRenderer({
      wasm: wasmModule,
      atlas,
      meta,
      maxWidth: 1200,
      maxHeight: 630,
      bandHeight: 16,
    })

    for (const dim of ['height:16px', 'max-height:16px']) {
      const res = htmlRenderer.render(
        `<div style="display:flex;flex-direction:column;width:100vw;height:100vh;background:#0f172a;">
          <p style="${dim};width:180px;font-family:jakarta;font-size:24px;color:#f8fafc;">One<br/>Two<br/>Three<br/>Four</p>
        </div>`,
        { width: 240, height: 180 },
      )

      const { width, pixels } = decodeRgbPng(res.png)
      let overflowBrightPixels = 0
      // Lines 2–4 extend well past height/max-height (16px) + 2px dirty-band margin.
      for (let y = 64; y < 160; y++) {
        for (let x = 0; x < width; x++) {
          const i = (y * width + x) * 3
          if (pixels[i]! > 200 && pixels[i + 1]! > 200 && pixels[i + 2]! > 200)
            overflowBrightPixels++
        }
      }
      expect(overflowBrightPixels).toBeGreaterThan(20)
    }
  })

  it('keys implicit ImageResponse renderer cache on full composite config and validates required options', () => {
    const html = '<div style="display:flex;width:100vw;height:100vh;background:#0f172a;"></div>'
    const sharedAtlas = new Uint8Array(atlas)
    const metaA = { ...meta }
    const metaB = { ...meta }
    const otherWasm = new WebAssembly.Module(fs.readFileSync(wasmPath))

    const base = new ImageResponse(html, {
      wasm: wasmModule,
      atlas: sharedAtlas,
      meta: metaA,
      width: 400,
      height: 200,
      maxWidth: 400,
      maxHeight: 200,
      timingHeaders: true,
    })
    expect(base.headers.get('x-cf-og-cold')).toBe('1')

    // Exact match hits the cache.
    const warm = new ImageResponse(html, {
      wasm: wasmModule,
      atlas: sharedAtlas,
      meta: metaA,
      width: 400,
      height: 200,
      maxWidth: 400,
      maxHeight: 200,
      timingHeaders: true,
    })
    expect(warm.headers.get('x-cf-og-cold')).toBe('0')

    // Different maxWidth/maxHeight, template, meta, or wasm misses the cache.
    const diffSize = new ImageResponse(html, {
      wasm: wasmModule,
      atlas: sharedAtlas,
      meta: metaA,
      width: 400,
      height: 200,
      maxWidth: 640,
      maxHeight: 360,
      timingHeaders: true,
    })
    expect(diffSize.headers.get('x-cf-og-cold')).toBe('1')

    const diffTemplate = new ImageResponse(html, {
      wasm: wasmModule,
      atlas: sharedAtlas,
      template,
      meta: metaA,
      width: 400,
      height: 200,
      maxWidth: 400,
      maxHeight: 200,
      timingHeaders: true,
    })
    expect(diffTemplate.headers.get('x-cf-og-cold')).toBe('1')

    const diffMeta = new ImageResponse(html, {
      wasm: wasmModule,
      atlas: sharedAtlas,
      meta: metaB,
      width: 400,
      height: 200,
      maxWidth: 400,
      maxHeight: 200,
      timingHeaders: true,
    })
    expect(diffMeta.headers.get('x-cf-og-cold')).toBe('1')

    const diffWasm = new ImageResponse(html, {
      wasm: otherWasm,
      atlas: sharedAtlas,
      meta: metaA,
      width: 400,
      height: 200,
      maxWidth: 400,
      maxHeight: 200,
      timingHeaders: true,
    })
    expect(diffWasm.headers.get('x-cf-og-cold')).toBe('1')

    // In-place meta dimension/bandHeight mutation misses the cache.
    metaA.bandHeight = (metaA.bandHeight ?? 16) * 2
    const mutatedMeta = new ImageResponse(html, {
      wasm: wasmModule,
      atlas: sharedAtlas,
      meta: metaA,
      width: 400,
      height: 200,
      maxWidth: 400,
      maxHeight: 200,
      timingHeaders: true,
    })
    expect(mutatedMeta.headers.get('x-cf-og-cold')).toBe('1')

    // Omitting wasm or meta must throw even if atlas was previously cached.
    expect(() => new ImageResponse(html, { atlas: sharedAtlas })).toThrow(
      /requires `wasm`, `atlas`, and `meta`/,
    )
  })

  it('caps console warning deduplication set and suppresses further warnings after limit', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const htmlRenderer = createHtmlRenderer({
        wasm: wasmModule,
        atlas,
        meta,
        maxWidth: 320,
        maxHeight: 180,
      })

      for (let i = 0; i < 80; i++) {
        const res = htmlRenderer.render(
          `<div style="display:flex;width:100vw;height:100vh;background:#0f172a;"><p style="font-family:unknown-font-${i};font-size:25px;color:#fff;">Hi</p></div>`,
          { width: 320, height: 180 },
        )
        expect(res.warnings?.some(w => w.includes(`unknown-font-${i}`))).toBe(true)
      }

      // 64 unique warnings + 1 suppression notice.
      expect(warnSpy).toHaveBeenCalledTimes(65)
      expect(String(warnSpy.mock.calls[64]?.[0])).toContain('suppressing further console warnings')

      // Additional unique warnings do not emit more console warnings.
      const extra = htmlRenderer.render(
        '<div style="display:flex;width:100vw;height:100vh;background:#0f172a;"><p style="font-family:unknown-font-extra;font-size:25px;color:#fff;">Hi</p></div>',
        { width: 320, height: 180 },
      )
      expect(extra.warnings?.some(w => w.includes('unknown-font-extra'))).toBe(true)
      expect(warnSpy).toHaveBeenCalledTimes(65)
    }
    finally {
      warnSpy.mockRestore()
    }
  })

  it('reserves ellipsis width so truncated left, center, and right aligned lines do not overflow padding', () => {
    const htmlRenderer = createHtmlRenderer({
      wasm: wasmModule,
      atlas,
      meta,
      maxWidth: 400,
      maxHeight: 200,
    })

    for (const align of ['left', 'center', 'right'] as const) {
      const res = htmlRenderer.render(
        `<div style="display:flex;flex-direction:column;width:240px;height:80px;background:#0f172a;">
          <p style="width:240px;padding:0 24px;font-family:jakarta;font-size:25px;color:#f8fafc;text-align:${align};-webkit-line-clamp:1;text-overflow:ellipsis;">Superlongwordthatmusttruncate cleanly here</p>
        </div>`,
        { width: 240, height: 80 },
      )
      const { width, height, pixels } = decodeRgbPng(res.png)
      let leftSpill = 0
      let rightSpill = 0
      let innerBright = 0
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const i = (y * width + x) * 3
          const isBright = pixels[i]! > 180 && pixels[i + 1]! > 180 && pixels[i + 2]! > 180
          if (!isBright)
            continue
          if (x < 24)
            leftSpill++
          else if (x >= width - 24)
            rightSpill++
          else
            innerBright++
        }
      }
      expect(innerBright).toBeGreaterThan(20)
      expect(leftSpill).toBe(0)
      expect(rightSpill).toBe(0)
    }
  })

  it('applies justifyContent, alignItems, and flexGrow per line in flex-wrap rows', () => {
    const htmlRenderer = createHtmlRenderer({
      wasm: wasmModule,
      atlas,
      meta,
      maxWidth: 400,
      maxHeight: 200,
    })

    // 200px container: line 1 has [60x20 red, 60x60 green] (used=120, free=80, lineH=60)
    // justify-content:flex-end pushes line 1 to x=[80..200]; align-items:center centers red at y=[20..40].
    // line 2 has [120x20 blue] pushed to x=[80..200], y=[60..80].
    const alignRes = htmlRenderer.render(
      `<div style="display:flex;flex-direction:row;flex-wrap:wrap;justify-content:flex-end;align-items:center;width:200px;height:100px;background:#000000;">
        <div style="width:60px;height:20px;background:#ff0000;"></div>
        <div style="width:60px;height:60px;background:#00ff00;"></div>
        <div style="width:120px;height:20px;background:#0000ff;"></div>
      </div>`,
      { width: 200, height: 100 },
    )
    const aligned = decodeRgbPng(alignRes.png)
    const px = (img: typeof aligned, x: number, y: number) => {
      const i = (y * img.width + x) * 3
      return [img.pixels[i]!, img.pixels[i + 1]!, img.pixels[i + 2]!]
    }
    expect(px(aligned, 10, 30)).toEqual([0, 0, 0]) // left gap from flex-end
    expect(px(aligned, 100, 10)).toEqual([0, 0, 0]) // top gap from center
    expect(px(aligned, 100, 30)).toEqual([255, 0, 0]) // red centered vertically
    expect(px(aligned, 160, 10)).toEqual([0, 255, 0]) // green full line height
    expect(px(aligned, 10, 70)).toEqual([0, 0, 0]) // line 2 left gap from flex-end
    expect(px(aligned, 150, 70)).toEqual([0, 0, 255]) // blue on line 2 right side

    // Per-line flexGrow: line 1 has [60 red (grow 1), 60 green (grow 1)] -> each expands to 100px.
    // line 2 has [120 blue (grow 1)] -> expands to full 200px.
    const growRes = htmlRenderer.render(
      `<div style="display:flex;flex-direction:row;flex-wrap:wrap;width:200px;height:80px;background:#000000;">
        <div style="width:60px;flex-grow:1;height:20px;background:#ff0000;"></div>
        <div style="width:60px;flex-grow:1;height:20px;background:#00ff00;"></div>
        <div style="width:120px;flex-grow:1;height:20px;background:#0000ff;"></div>
      </div>`,
      { width: 200, height: 80 },
    )
    const grown = decodeRgbPng(growRes.png)
    expect(px(grown, 95, 10)).toEqual([255, 0, 0])
    expect(px(grown, 195, 10)).toEqual([0, 255, 0])
    expect(px(grown, 195, 30)).toEqual([0, 0, 255])
  })

  it('distributes flexGrow remainder, clamps maxWidth/maxHeight on grow and stretch, and re-measures margin-wrapped text', () => {
    const htmlRenderer = createHtmlRenderer({
      wasm: wasmModule,
      atlas,
      meta,
      maxWidth: 400,
      maxHeight: 200,
    })

    // 1. Remainder distribution: 100px split across 3 flex-grow:1 boxes -> 33, 33, 34 (x=99 is blue).
    const remRes = htmlRenderer.render(
      `<div style="display:flex;flex-direction:row;width:100px;height:20px;background:#000000;">
        <div style="flex-grow:1;height:20px;background:#ff0000;"></div>
        <div style="flex-grow:1;height:20px;background:#00ff00;"></div>
        <div style="flex-grow:1;height:20px;background:#0000ff;"></div>
      </div>`,
      { width: 100, height: 20 },
    )
    const remImg = decodeRgbPng(remRes.png)
    const px = (img: typeof remImg, x: number, y: number) => {
      const i = (y * img.width + x) * 3
      return [img.pixels[i]!, img.pixels[i + 1]!, img.pixels[i + 2]!]
    }
    expect(px(remImg, 32, 10)).toEqual([255, 0, 0])
    expect(px(remImg, 33, 10)).toEqual([0, 255, 0])
    expect(px(remImg, 65, 10)).toEqual([0, 255, 0])
    expect(px(remImg, 66, 10)).toEqual([0, 0, 255])
    expect(px(remImg, 99, 10)).toEqual([0, 0, 255])

    // 2. flexGrow maxWidth clamp + redistribution: 120px row, box 0 capped at 40px, box 1 takes remaining 80px.
    const capRes = htmlRenderer.render(
      `<div style="display:flex;flex-direction:row;width:120px;height:20px;background:#000000;">
        <div style="flex-grow:1;max-width:40px;height:20px;background:#ff0000;"></div>
        <div style="flex-grow:1;height:20px;background:#00ff00;"></div>
      </div>`,
      { width: 120, height: 20 },
    )
    const capImg = decodeRgbPng(capRes.png)
    expect(px(capImg, 39, 10)).toEqual([255, 0, 0])
    expect(px(capImg, 40, 10)).toEqual([0, 255, 0])
    expect(px(capImg, 119, 10)).toEqual([0, 255, 0])

    // 3. alignItems:stretch maxHeight clamp in row: red child capped at 30px inside an 80px row.
    const stretchRes = htmlRenderer.render(
      `<div style="display:flex;flex-direction:row;align-items:stretch;width:100px;height:80px;background:#000000;">
        <div style="width:40px;max-height:30px;background:#ff0000;"></div>
        <div style="width:40px;background:#00ff00;"></div>
      </div>`,
      { width: 100, height: 80 },
    )
    const stretchImg = decodeRgbPng(stretchRes.png)
    expect(px(stretchImg, 10, 25)).toEqual([255, 0, 0])
    expect(px(stretchImg, 10, 35)).toEqual([0, 0, 0])
    expect(px(stretchImg, 50, 75)).toEqual([0, 255, 0])

    // 4. Margin-wrapped text inside a flex-grow row child re-measures to full widened width (stays on 1 line).
    const wrapRes = htmlRenderer.render(
      `<div style="display:flex;flex-direction:row;width:360px;height:140px;background:#000000;">
        <div style="width:40px;height:20px;background:#00ff00;"></div>
        <p style="flex-grow:1;margin:0 4px;font-family:jakarta;font-size:25px;color:#f8fafc;">Hello world wide line</p>
      </div>`,
      { width: 360, height: 140 },
    )
    const wrapImg = decodeRgbPng(wrapRes.png)
    let rightHalfBright = 0
    for (let y = 0; y < 40; y++) {
      for (let x = 200; x < 350; x++) {
        const i = (y * wrapImg.width + x) * 3
        if (wrapImg.pixels[i]! > 200 && wrapImg.pixels[i + 1]! > 200 && wrapImg.pixels[i + 2]! > 200)
          rightHalfBright++
      }
    }
    expect(rightHalfBright).toBeGreaterThan(20)
  })

  it('wraps long text inside a default row box instead of overflowing the right edge', () => {
    const htmlRenderer = createHtmlRenderer({
      wasm: wasmModule,
      atlas,
      meta,
      maxWidth: 400,
      maxHeight: 240,
    })

    const res = htmlRenderer.render(
      `<div style="width:320px;height:200px;padding:32px;background:#0f172a;">
        <p style="font-family:jakarta;font-size:25px;color:#f8fafc;">This long sentence must wrap inside the padded default row box</p>
      </div>`,
      { width: 320, height: 200 },
    )
    const { width, height, pixels } = decodeRgbPng(res.png)
    let rightPaddingSpill = 0
    let secondLineBright = 0
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 3
        const isBright = pixels[i]! > 200 && pixels[i + 1]! > 200 && pixels[i + 2]! > 200
        if (!isBright)
          continue
        if (x >= width - 32)
          rightPaddingSpill++
        if (y >= 72)
          secondLineBright++
      }
    }
    expect(rightPaddingSpill).toBe(0)
    expect(secondLineBright).toBeGreaterThan(20)
  })

  it('guards out-of-range font_slot and NODE_IMAGE slot_idx in Wasm without crashing or reading OOB', () => {
    const width = 64
    const height = 48
    const bandHeight = 16
    const compiled = compileHtmlToRuntimeIR(
      `<div style="display:flex;width:64px;height:48px;background:#0f172a;">
        <p style="font-family:jakarta;font-size:25px;color:#f8fafc;">Oops</p>
        <img width="16" height="16" />
      </div>`,
      {
        meta,
        width,
        height,
        bandHeight,
        solidBg: true,
      },
    )
    const manifest = new Uint8Array(compiled.manifest)
    const dv = new DataView(manifest.buffer, manifest.byteOffset, manifest.byteLength)
    const nodeCount = dv.getUint16(12, true)
    const nodesBase = dv.getUint32(24, true)
    const fontCount = new DataView(atlas.buffer, atlas.byteOffset, atlas.byteLength).getUint16(6, true)

    // Test both exact boundary (font_count / slot_count) and far-OOB index (65000, != NONE_U16).
    for (const [badFontSlot, badSlotIdx] of [
      [fontCount, 0],
      [65000, 65000],
    ] as const) {
      let patchedText = false
      let patchedImage = false
      for (let i = 0; i < nodeCount; i++) {
        const no = nodesBase + i * 80
        const kind = manifest[no]
        if (kind === NODE_TEXT) {
          dv.setUint16(no + 14, badFontSlot, true)
          patchedText = true
        }
        else if (kind === NODE_IMAGE) {
          dv.setUint16(no + 8, badSlotIdx, true)
          patchedImage = true
        }
      }
      expect(patchedText).toBe(true)
      expect(patchedImage).toBe(true)

      const instance = new WebAssembly.Instance(wasmModule, {})
      const e = instance.exports as unknown as {
        memory: WebAssembly.Memory
        __wasm_call_ctors?: () => void
        blood_alloc: (size: number, align: number) => number
        og_init_crc_table: (ptr: number, len: number) => void
        og_render: (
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
          outLen: number,
          crcPtr: number,
          crcLen: number,
          hashPtr: number,
          hashLen: number,
          scratchPtr: number,
          scratchLen: number,
          bandBufPtr: number,
          bandBufLen: number,
        ) => number
      }
      e.__wasm_call_ctors?.()
      const alloc = (bytes: number) => e.blood_alloc(Math.max(16, bytes), 16) >>> 0
      const rawLen = width * height * 3
      const bandBufLen = bandHeight * (width * 3 + 1)
      const outCap = Math.ceil(rawLen * 1.16) + 1024
      const scratchU32 = 128 + nodeCount * 13 + Math.ceil(height / bandHeight)
      const rawPtr = alloc(rawLen)
      const tplPtr = alloc(16)
      const atlasPtr = alloc(atlas.length)
      const manifestPtr = alloc(manifest.length)
      const payloadPtr = alloc(compiled.payload.length)
      const outPtr = alloc(outCap)
      const crcPtr = alloc(256 * 4)
      const hashPtr = alloc(8192 * 4)
      const scratchPtr = alloc(scratchU32 * 4)
      const bandBufPtr = alloc(bandBufLen)

      new Uint8Array(e.memory.buffer, atlasPtr, atlas.length).set(atlas)
      new Uint8Array(e.memory.buffer, manifestPtr, manifest.length).set(manifest)
      new Uint8Array(e.memory.buffer, payloadPtr, compiled.payload.length).set(compiled.payload)
      e.og_init_crc_table(crcPtr, 256)

      const len = e.og_render(
        rawPtr,
        rawLen,
        tplPtr,
        0,
        atlasPtr,
        atlas.length,
        manifestPtr,
        manifest.length,
        payloadPtr,
        compiled.payload.length,
        outPtr,
        outCap,
        crcPtr,
        256,
        hashPtr,
        8192,
        scratchPtr,
        scratchU32,
        bandBufPtr,
        bandBufLen,
      ) >>> 0

      expect(len).toBeGreaterThan(0)
      expect(len).not.toBe(0xFFFFFFFF)
      const png = new Uint8Array(e.memory.buffer, outPtr, len)
      const decoded = decodeRgbPng(png)
      expect(decoded.width).toBe(width)
      expect(decoded.height).toBe(height)
      expect([decoded.pixels[0], decoded.pixels[1], decoded.pixels[2]]).toEqual([0x0F, 0x17, 0x2A])
    }
  })

  it('applies runtime letter-spacing in Wasm rendering via lsQ8', () => {
    const htmlRenderer = createHtmlRenderer({
      wasm: wasmModule,
      atlas,
      meta,
      maxWidth: 400,
      maxHeight: 120,
    })

    const rightmostBrightX = (letterSpacing: string) => {
      const res = htmlRenderer.render(
        `<div style="display:flex;width:360px;height:60px;padding:10px;background:#000000;">
          <p style="font-family:jakarta;font-size:25px;color:#ffffff;letter-spacing:${letterSpacing};">ABCDEF</p>
        </div>`,
        { width: 360, height: 60 },
      )
      const { width, height, pixels } = decodeRgbPng(res.png)
      let maxX = -1
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const i = (y * width + x) * 3
          if (pixels[i]! > 180 && pixels[i + 1]! > 180 && pixels[i + 2]! > 180 && x > maxX)
            maxX = x
        }
      }
      return maxX
    }

    const baseX = rightmostBrightX('normal')
    const wideX = rightmostBrightX('12px')
    expect(baseX).toBeGreaterThan(20)
    // 5 gaps * 12px = ~60px wider
    expect(wideX - baseX).toBeGreaterThan(45)
  })

  it('rejects NaN dimensions and sizes buffers to cover template.bin bandHeight mismatches', () => {
    const renderer = createHtmlRenderer({
      wasm: wasmModule,
      atlas,
      meta,
      maxWidth: 400,
      maxHeight: 120,
    })
    expect(() => renderer.render('<div>Hi</div>', { width: Number.NaN, height: 120 })).toThrow()
    expect(() => renderer.render('<div>Hi</div>', { width: 200, height: Number.POSITIVE_INFINITY })).toThrow()

    // Mismatched smaller and larger config.bandHeight against template.bin both render cleanly.
    const tplDv = new DataView(template.buffer, template.byteOffset, template.byteLength)
    const tplBandHeight = tplDv.getUint16(12, true)
    for (const overrideBandHeight of [
      Math.max(1, tplBandHeight - 8),
      tplBandHeight + 16,
    ]) {
      const tplRenderer = createHtmlRenderer({
        wasm: wasmModule,
        atlas,
        template,
        meta,
        maxWidth: meta.width,
        maxHeight: meta.height,
        bandHeight: overrideBandHeight,
      })
      const res = tplRenderer.render(
        '<div style="display:flex;padding:40px;"><p style="font-family:jakarta;font-size:25px;color:#ffffff;">OK</p></div>',
        { useTemplate: true },
      )
      expect(readIhdr(res.png).width).toBe(meta.width)
      expect(readIhdr(res.png).height).toBe(meta.height)
    }
  })

  it('keeps cold=true after a failed first render and fixes uppercase accents, border-box insets, and NODE_IMAGE bg/border', () => {
    const renderer = createHtmlRenderer({
      wasm: wasmModule,
      atlas,
      meta,
      maxWidth: 320,
      maxHeight: 160,
    })

    expect(() => renderer.render('<div>Bad</div>', {
      width: 999,
      height: 100,
    })).toThrow()

    const firstOk = renderer.render(
      '<div style="display:flex;width:160px;height:80px;background:#000000;border:10px solid #ff0000;"><div style="width:40px;height:40px;background:#00ff00;"></div></div>',
      {
        width: 160,
        height: 80,
      },
    )
    expect(firstOk.cold).toBe(true)
    const secondOk = renderer.render(
      '<div style="width:160px;height:80px;background:#000000;"></div>',
      {
        width: 160,
        height: 80,
      },
    )
    expect(secondOk.cold).toBe(false)

    // Border-box insets child content inside the 10px border
    const boxImg = decodeRgbPng(firstOk.png)
    const pxAt = (img: { width: number, pixels: Uint8Array }, x: number, y: number) => {
      const i = (y * img.width + x) * 3
      return [
        img.pixels[i],
        img.pixels[i + 1],
        img.pixels[i + 2],
      ]
    }
    expect(pxAt(boxImg, 5, 5)).toEqual([255, 0, 0])
    expect(pxAt(boxImg, 12, 12)).toEqual([0, 255, 0])

    // NODE_IMAGE renders background and border even with transparent sprite pixels
    const imgRes = renderer.render(
      '<div style="display:flex;width:100px;height:60px;background:#000000;"><img slot="pic" style="width:40px;height:40px;background:#00ff00;border:4px solid #ff0000;" /></div>',
      {
        width: 100,
        height: 60,
        values: {
          pic: {
            width: 1,
            height: 1,
            data: new Uint8Array([0, 0, 0, 0]),
          },
        },
      },
    )
    const imgDecoded = decodeRgbPng(imgRes.png)
    expect(pxAt(imgDecoded, 1, 20)).toEqual([255, 0, 0])
    expect(pxAt(imgDecoded, 20, 20)).toEqual([0, 255, 0])

    // Directional borders render per-side widths/colors, miter corners, and inset children asymmetrically
    const dirRes = renderer.render(
      '<div style="display:flex;width:120px;height:80px;background:#000000;border-top:8px solid #ff0000;border-right:6px solid #00ff00;border-bottom:10px solid #0000ff;border-left:12px solid #ffff00;"><div style="width:20px;height:20px;background:#ffffff;"></div></div>',
      {
        width: 120,
        height: 80,
      },
    )
    const dirImg = decodeRgbPng(dirRes.png)
    // Pure side strips
    expect(pxAt(dirImg, 60, 2)).toEqual([255, 0, 0]) // top
    expect(pxAt(dirImg, 117, 40)).toEqual([0, 255, 0]) // right
    expect(pxAt(dirImg, 60, 75)).toEqual([0, 0, 255]) // bottom
    expect(pxAt(dirImg, 4, 40)).toEqual([255, 255, 0]) // left
    // Top-left diagonal miter corner (bt=8, bl=12 -> line from (0,0) to (12,8))
    expect(pxAt(dirImg, 10, 2)).toEqual([255, 0, 0]) // top side of miter
    expect(pxAt(dirImg, 2, 6)).toEqual([255, 255, 0]) // left side of miter
    // Child inset by borderLeft=12, borderTop=8
    expect(pxAt(dirImg, 13, 9)).toEqual([255, 255, 255])
    expect(pxAt(dirImg, 11, 9)).toEqual([255, 255, 0])
    expect(pxAt(dirImg, 13, 7)).toEqual([255, 0, 0])

    // Empty box with only border-bottom stays visible and marks dirty bands (borderTop == 0)
    const ruleRes = renderer.render(
      '<div style="display:flex;flex-direction:column;width:120px;height:60px;background:#000000;"><div style="width:120px;height:20px;border-bottom:4px solid #ff00ff;"></div></div>',
      {
        width: 120,
        height: 60,
      },
    )
    const ruleImg = decodeRgbPng(ruleRes.png)
    expect(pxAt(ruleImg, 60, 18)).toEqual([255, 0, 255])
    expect(pxAt(ruleImg, 60, 5)).toEqual([0, 0, 0])

    // Translucent directional border does not double-blend at corners
    const alphaRes = renderer.render(
      '<div style="width:60px;height:60px;background:#000000;border-top:10px solid rgba(255,0,0,0.5);border-left:10px solid rgba(255,0,0,0.5);"></div>',
      {
        width: 60,
        height: 60,
      },
    )
    const alphaImg = decodeRgbPng(alphaRes.png)
    expect(pxAt(alphaImg, 2, 2)).toEqual(pxAt(alphaImg, 30, 2))
    expect(pxAt(alphaImg, 2, 2)).toEqual(pxAt(alphaImg, 2, 30))

    // Rounded card with single-side accent bar (border-radius + border-left only)
    const accentRes = renderer.render(
      '<div style="width:120px;height:80px;background:#112233;border-radius:16px;border-left:8px solid #38bdf8;"></div>',
      {
        width: 120,
        height: 80,
      },
    )
    const accentImg = decodeRgbPng(accentRes.png)
    expect(pxAt(accentImg, 3, 40)).toEqual([56, 189, 248]) // left accent strip
    expect(pxAt(accentImg, 117, 40)).toEqual([17, 34, 51]) // no right border
    expect(pxAt(accentImg, 60, 2)).toEqual([17, 34, 51]) // no top border
    expect(pxAt(accentImg, 60, 77)).toEqual([17, 34, 51]) // no bottom border

    // Rounded card with asymmetric multi-color borders (quarter-ellipse inner hole + miter split)
    const roundDirRes = renderer.render(
      '<div style="width:120px;height:80px;background:#112233;border-radius:20px;border-top:6px solid #ff0000;border-left:10px solid #00ff00;border-bottom:4px solid #0000ff;"></div>',
      {
        width: 120,
        height: 80,
      },
    )
    const roundDirImg = decodeRgbPng(roundDirRes.png)
    expect(pxAt(roundDirImg, 60, 2)).toEqual([255, 0, 0]) // top border
    expect(pxAt(roundDirImg, 3, 40)).toEqual([0, 255, 0]) // left border
    expect(pxAt(roundDirImg, 60, 78)).toEqual([0, 0, 255]) // bottom border
    expect(pxAt(roundDirImg, 117, 40)).toEqual([17, 34, 51]) // no right border
    expect(pxAt(roundDirImg, 60, 40)).toEqual([17, 34, 51]) // interior fill
    expect(pxAt(roundDirImg, 12, 4)).toEqual([255, 0, 0]) // TL corner top side of miter
    expect(pxAt(roundDirImg, 4, 12)).toEqual([0, 255, 0]) // TL corner left side of miter

    // NODE_IMAGE renders directional border over transparent sprite pixels
    const dirImgRes = renderer.render(
      '<div style="display:flex;width:100px;height:60px;background:#000000;"><img slot="pic" style="width:40px;height:40px;background:#00ff00;border-left:6px solid #ff0000;border-bottom:4px solid #0000ff;" /></div>',
      {
        width: 100,
        height: 60,
        values: {
          pic: {
            width: 1,
            height: 1,
            data: new Uint8Array([0, 0, 0, 0]),
          },
        },
      },
    )
    const dirImgDecoded = decodeRgbPng(dirImgRes.png)
    expect(pxAt(dirImgDecoded, 2, 20)).toEqual([255, 0, 0]) // left border
    expect(pxAt(dirImgDecoded, 38, 20)).toEqual([0, 255, 0]) // no right border
    expect(pxAt(dirImgDecoded, 20, 38)).toEqual([0, 0, 255]) // bottom border
    expect(pxAt(dirImgDecoded, 20, 1)).toEqual([0, 255, 0]) // no top border

    // Borders thicker than border-radius (including border-radius: 1px) keep all four strips intact
    const thinRadiusRes = renderer.render(
      '<div style="width:100px;height:60px;border-radius:1px;border:4px solid #ff0000;background:#0000ff;"></div>',
      {
        width: 100,
        height: 60,
      },
    )
    const thinRadiusImg = decodeRgbPng(thinRadiusRes.png)
    expect(pxAt(thinRadiusImg, 50, 1)).toEqual([255, 0, 0])
    expect(pxAt(thinRadiusImg, 50, 58)).toEqual([255, 0, 0])
    expect(pxAt(thinRadiusImg, 1, 30)).toEqual([255, 0, 0])
    expect(pxAt(thinRadiusImg, 98, 30)).toEqual([255, 0, 0])
    expect(pxAt(thinRadiusImg, 50, 30)).toEqual([0, 0, 255])

    const thickTopRes = renderer.render(
      '<div style="width:100px;height:80px;border-radius:6px;border-top:20px solid #ff0000;background:#0000ff;"></div>',
      {
        width: 100,
        height: 80,
      },
    )
    const thickTopImg = decodeRgbPng(thickTopRes.png)
    expect(pxAt(thickTopImg, 50, 12)).toEqual([255, 0, 0]) // inside y = 6..19 band
    expect(pxAt(thickTopImg, 50, 30)).toEqual([0, 0, 255])

    const thickLeftRes = renderer.render(
      '<div style="width:100px;height:80px;border-radius:20px;border-left:25px solid #ff0000;border-top:4px solid #00ff00;background:#0000ff;"></div>',
      {
        width: 100,
        height: 80,
      },
    )
    const thickLeftImg = decodeRgbPng(thickLeftRes.png)
    expect(pxAt(thickLeftImg, 22, 10)).toEqual([255, 0, 0]) // no blue notch in corner rows

    // Inner AA seam between opaque rounded fill and opaque border must not leak contrasting background
    const seamRes = renderer.render(
      '<div style="width:120px;height:80px;background:#00ff00;"><div style="width:120px;height:80px;background:#ffffff;border-radius:24px;border:4px solid #000000;"></div></div>',
      {
        width: 120,
        height: 80,
      },
    )
    const seamImg = decodeRgbPng(seamRes.png)
    // Check inner border ring pixels (around radius 20 inside the TL corner): R, G, B should stay neutral (no green leak)
    for (let y = 4; y < 24; y++) {
      for (let x = 4; x < 24; x++) {
        const dx = 23 - x
        const dy = 23 - y
        const dist = Math.hypot(dx, dy)
        if (dist > 17 && dist < 21.5) {
          const [r, g, b] = pxAt(seamImg, x, y)
          expect(g).toBe(r)
          expect(b).toBe(r)
        }
      }
    }

    // NODE_IMAGE with translucent border insets both bg and opaque sprite (no green bleed under red border)
    const imgBorderRes = renderer.render(
      '<div style="display:flex;width:80px;height:60px;background:#000000;"><img slot="pic" style="width:40px;height:40px;background:#00ff00;border:10px solid rgba(255,0,0,0.5);" /></div>',
      {
        width: 80,
        height: 60,
        values: {
          pic: {
            width: 1,
            height: 1,
            data: new Uint8Array([0, 255, 0, 255]),
          },
        },
      },
    )
    const imgBorderDecoded = decodeRgbPng(imgBorderRes.png)
    expect(pxAt(imgBorderDecoded, 5, 20)).toEqual([128, 0, 0]) // red 50% over black, zero green leak
    expect(pxAt(imgBorderDecoded, 20, 20)).toEqual([0, 255, 0]) // sprite inside inner box

    // Margin-wrapped text-align: center/right stays aligned across the grown box width
    const centerMarginRes = renderer.render(
      '<div style="display:flex;width:240px;height:60px;background:#000000;"><p style="flex-grow:1;margin:0 8px;font-family:jakarta;font-size:25px;color:#ffffff;text-align:center;">Hi</p></div>',
      {
        width: 240,
        height: 60,
      },
    )
    const centerMarginImg = decodeRgbPng(centerMarginRes.png)
    let minX = 240
    let maxX = -1
    for (let y = 0; y < 60; y++) {
      for (let x = 0; x < 240; x++) {
        const [r, g, b] = pxAt(centerMarginImg, x, y)
        if ((r ?? 0) + (g ?? 0) + (b ?? 0) > 60) {
          if (x < minX)
            minX = x
          if (x > maxX)
            maxX = x
        }
      }
    }
    expect(minX).toBeLessThan(maxX)
    // Midpoint of "Hi" ink should be near canvas center (120px)
    expect(Math.abs((minX + maxX) / 2 - 120)).toBeLessThan(15)

    // text-transform: uppercase maps Latin-1 lowercase accents (é -> É)
    const upperLower = renderer.render(
      '<div style="display:flex;width:120px;height:60px;padding:8px;background:#000000;"><p style="font-family:jakarta;font-size:25px;color:#ffffff;text-transform:uppercase;">é</p></div>',
      {
        width: 120,
        height: 60,
      },
    )
    const directUpper = renderer.render(
      '<div style="display:flex;width:120px;height:60px;padding:8px;background:#000000;"><p style="font-family:jakarta;font-size:25px;color:#ffffff;">É</p></div>',
      {
        width: 120,
        height: 60,
      },
    )
    expect(upperLower.png).toEqual(directUpper.png)
  })

  it('rejects malformed manifest dimensions and out-of-range child indices in direct og_render', () => {
    const inst = new WebAssembly.Instance(wasmModule, {})
    const e = inst.exports as unknown as {
      memory: WebAssembly.Memory
      __wasm_call_ctors?: () => void
      blood_alloc: (bytes: number, align: number) => number
      og_init_crc_table: (crcPtr: number, crcLen: number) => void
      og_render: (...args: number[]) => number
    }
    e.__wasm_call_ctors?.()
    const alloc = (bytes: number) => e.blood_alloc(Math.max(16, bytes), 16) >>> 0
    const rawPtr = alloc(64 * 64 * 3)
    const tplPtr = alloc(64)
    const atlasPtr = alloc(atlas.length)
    const manifestPtr = alloc(256)
    const payloadPtr = alloc(64)
    const outPtr = alloc(4096)
    const crcPtr = alloc(256 * 4)
    const hashPtr = alloc(8192 * 4)
    const scratchPtr = alloc(1024 * 4)
    const bandBufPtr = alloc(16 * (64 * 3 + 1))

    new Uint8Array(e.memory.buffer, atlasPtr, atlas.length).set(atlas)
    e.og_init_crc_table(crcPtr, 256)
    const payload = new Uint8Array(12)
    new DataView(payload.buffer).setUint32(0, 0x50474F42, true)
    new Uint8Array(e.memory.buffer, payloadPtr, payload.length).set(payload)

    const compiled = compileHtmlToRuntimeIR('<div style="width:32px;height:32px;"></div>', {
      meta,
      width: 32,
      height: 32,
    })
    const zeroW = compiled.manifest.slice()
    new DataView(zeroW.buffer).setUint16(8, 0, true)
    new Uint8Array(e.memory.buffer, manifestPtr, zeroW.length).set(zeroW)
    expect(e.og_render(
      rawPtr,
      64 * 64 * 3,
      tplPtr,
      0,
      atlasPtr,
      atlas.length,
      manifestPtr,
      zeroW.length,
      payloadPtr,
      payload.length,
      outPtr,
      4096,
      crcPtr,
      256,
      hashPtr,
      8192,
      scratchPtr,
      1024,
      bandBufPtr,
      16 * (64 * 3 + 1),
    ) >>> 0).toBe(0)

    // Out-of-range firstChild/childCount on a valid root box must not crash or trap.
    const badChild = compiled.manifest.slice()
    const bdv = new DataView(badChild.buffer)
    bdv.setUint16(32 + 10, 0, true)
    bdv.setUint16(32 + 12, 99, true)
    new Uint8Array(e.memory.buffer, manifestPtr, badChild.length).set(badChild)
    const len = e.og_render(
      rawPtr,
      64 * 64 * 3,
      tplPtr,
      0,
      atlasPtr,
      atlas.length,
      manifestPtr,
      badChild.length,
      payloadPtr,
      payload.length,
      outPtr,
      4096,
      crcPtr,
      256,
      hashPtr,
      8192,
      scratchPtr,
      1024,
      bandBufPtr,
      16 * (64 * 3 + 1),
    ) >>> 0
    expect(len).toBeGreaterThan(0)
  })
})
