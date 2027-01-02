import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { createHtmlRenderer, ImageResponse } from '../dist/index.js'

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
})
