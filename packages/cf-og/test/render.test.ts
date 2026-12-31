import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { createHtmlRenderer, ImageResponse } from '../dist/index.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const wasmPath = path.resolve(__dirname, '../dist/cf_og.wasm')
const outDir = path.resolve(__dirname, '../../../assets/out')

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
    const png = new Uint8Array(await res.arrayBuffer())
    expect(readIhdr(png)).toEqual({
      width: 800,
      height: 420,
      bitDepth: 8,
      colorType: 2,
    })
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

  it('renders margin, box-sizing content-box, line-height percentages, and named colors', async () => {
    const htmlRenderer = createHtmlRenderer({
      wasm: wasmModule,
      atlas,
      meta,
      maxWidth: 1200,
      maxHeight: 630,
    })

    const html = `
      <div style="display:flex;flex-direction:column;width:100vw;height:100vh;padding:32px;background:midnightblue;color:snow;">
        <div style="box-sizing:content-box;width:300px;padding:16px;border:2px solid gold;margin-bottom:24px;background:darkslategray;">
          <h1 style="font-family:newsreader;font-size:36px;line-height:150%;color:coral;">CSS Parity</h1>
        </div>
        <p style="font-family:jakarta;font-size:20px;line-height:1.4;margin:8px 0 0 12px;color:currentColor;">Margin and keywords work.</p>
      </div>
    `

    const res = new ImageResponse(html, {
      renderer: htmlRenderer,
      width: 640,
      height: 360,
      onWarning: () => {},
    })

    expect(res.headers.get('content-type')).toBe('image/png')
    const png = new Uint8Array(await res.arrayBuffer())
    expect(readIhdr(png)).toEqual({
      width: 640,
      height: 360,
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

  it('renders VNode / JSX objects passed directly to ImageResponse', async () => {
    const htmlRenderer = createHtmlRenderer({
      wasm: wasmModule,
      atlas,
      meta,
      maxWidth: 1200,
      maxHeight: 630,
      onWarning: () => {},
    })

    const el = {
      type: 'div',
      props: {
        style: {
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          width: '100vw',
          height: '100vh',
          padding: 40,
          background: 'linear-gradient(135deg, #0f172a, #1e3a8a)',
        },
        children: [
          {
            type: 'h1',
            props: {
              style: {
                fontFamily: 'newsreader',
                fontSize: 44,
                color: 'white',
                marginBottom: 12,
              },
              children: 'VNode Card',
            },
          },
          {
            type: 'p',
            props: {
              style: { fontFamily: 'jakarta', fontSize: 25, color: 'lightgray' },
              children: 'No HTML string required.',
            },
          },
        ],
      },
    }

    const res = new ImageResponse(el, {
      renderer: htmlRenderer,
      width: 640,
      height: 360,
    })

    expect(res.headers.get('content-type')).toBe('image/png')
    const png = new Uint8Array(await res.arrayBuffer())
    expect(readIhdr(png)).toEqual({
      width: 640,
      height: 360,
      bitDepth: 8,
      colorType: 2,
    })
  })
})
