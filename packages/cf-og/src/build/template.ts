import { Buffer } from 'node:buffer'
import zlib from 'node:zlib'
import { parseColorRgba } from '../ir-compiler.js'
import { ADLER_BASE, BAND_ENTRY_SIZE, TPL_MAGIC } from './constants.js'
import { woffToSfnt } from './font.js'
import { ensureResvg } from './resvg.js'

export interface BackgroundTemplateResult {
  template: Uint8Array
  width: number
  height: number
  bandHeight: number
  bandCount: number
  filterMode: 'none' | 'sub'
  templateDeflateBytes: number
}

// ---------------------------------------------------------------------------
// Adler-32 & Banded Template Builder ("BOGT" v2)
// ---------------------------------------------------------------------------

function adler32Bytes(buf: Buffer): number {
  let s1 = 1
  let s2 = 0
  for (let i = 0; i < buf.length; i++) {
    s1 += buf[i]!
    if (s1 >= ADLER_BASE)
      s1 -= ADLER_BASE
    s2 += s1
    if (s2 >= ADLER_BASE)
      s2 -= ADLER_BASE
  }
  return ((s2 << 16) | s1) >>> 0
}

function validateTemplateDims(width: number, height: number, bandHeight: number): void {
  if (!Number.isInteger(width) || width <= 0 || width > 0xFFFF) {
    throw new RangeError(`cf-og: template width (${width}) must be an integer in [1, 65535]`)
  }
  if (!Number.isInteger(height) || height <= 0 || height > 0xFFFF) {
    throw new RangeError(`cf-og: template height (${height}) must be an integer in [1, 65535]`)
  }
  if (!Number.isInteger(bandHeight) || bandHeight <= 0 || bandHeight > 0xFFFF) {
    throw new RangeError(`cf-og: template bandHeight (${bandHeight}) must be an integer in [1, 65535]`)
  }
}

function buildTemplateBin(
  rgba: Uint8Array,
  width: number,
  height: number,
  bandHeight = 16,
  filterMode = 0,
  bgRgba = 0xFFFFFFFF,
): { template: Uint8Array, bandCount: number, deflateBytes: number } {
  validateTemplateDims(width, height, bandHeight)
  const rowBytes = width * 3
  const rowStride = rowBytes + 1
  const rawRgb = Buffer.alloc(height * rowBytes)

  const bgr = bgRgba & 0xFF
  const bgg = (bgRgba >>> 8) & 0xFF
  const bgb = (bgRgba >>> 16) & 0xFF

  for (let i = 0; i < width * height; i++) {
    const o = i * 4
    const a = rgba[o + 3]!
    const d = i * 3
    if (a === 255) {
      rawRgb[d] = rgba[o]!
      rawRgb[d + 1] = rgba[o + 1]!
      rawRgb[d + 2] = rgba[o + 2]!
    }
    else if (a === 0) {
      rawRgb[d] = bgr
      rawRgb[d + 1] = bgg
      rawRgb[d + 2] = bgb
    }
    else {
      const inv = 255 - a
      rawRgb[d] = Math.round((rgba[o]! * a + bgr * inv) / 255)
      rawRgb[d + 1] = Math.round((rgba[o + 1]! * a + bgg * inv) / 255)
      rawRgb[d + 2] = Math.round((rgba[o + 2]! * a + bgb * inv) / 255)
    }
  }

  const bandCount = Math.ceil(height / bandHeight)
  const bandTable = Buffer.alloc(bandCount * BAND_ENTRY_SIZE)
  const deflateBlocks: Buffer[] = []
  let deflateCursor = 0

  for (let b = 0; b < bandCount; b++) {
    const yStart = b * bandHeight
    const yCount = Math.min(bandHeight, height - yStart)
    const filtered = Buffer.alloc(yCount * rowStride)

    for (let r = 0; r < yCount; r++) {
      const dst = r * rowStride
      const src = (yStart + r) * rowBytes
      if (filterMode === 1) {
        filtered[dst] = 1
        filtered[dst + 1] = rawRgb[src]!
        filtered[dst + 2] = rawRgb[src + 1]!
        filtered[dst + 3] = rawRgb[src + 2]!
        for (let x = 3; x < rowBytes; x++) {
          filtered[dst + 1 + x] = (rawRgb[src + x]! - rawRgb[src + x - 3]!) & 0xFF
        }
      }
      else {
        filtered[dst] = 0
        rawRgb.copy(filtered, dst + 1, src, src + rowBytes)
      }
    }

    const adler = adler32Bytes(filtered)
    const comp = zlib.deflateRawSync(filtered, {
      finishFlush: zlib.constants.Z_SYNC_FLUSH,
      level: 9,
    })

    const be = b * BAND_ENTRY_SIZE
    bandTable.writeUInt32LE(deflateCursor, be)
    bandTable.writeUInt32LE(comp.length, be + 4)
    bandTable.writeUInt32LE(adler, be + 8)
    bandTable.writeUInt16LE(yStart, be + 12)
    bandTable.writeUInt16LE(yCount, be + 14)

    deflateBlocks.push(comp)
    deflateCursor += comp.length
  }

  const headerSize = 32
  const rawPixelsOff = headerSize
  const bandTableOff = rawPixelsOff + rawRgb.length
  const deflateDataOff = bandTableOff + bandTable.length

  const header = Buffer.alloc(headerSize)
  header.writeUInt32LE(TPL_MAGIC, 0)
  header.writeUInt16LE(2, 4) // version 2
  header.writeUInt16LE(0, 6) // colorMode 0 = RGB truecolor
  header.writeUInt16LE(width, 8)
  header.writeUInt16LE(height, 10)
  header.writeUInt16LE(bandHeight, 12)
  header.writeUInt16LE(bandCount, 14)
  header.writeUInt32LE(rawPixelsOff, 16)
  header.writeUInt32LE(bandTableOff, 20)
  header.writeUInt32LE(deflateDataOff, 24)
  header.writeUInt8(filterMode, 28)

  return {
    template: new Uint8Array(Buffer.concat([
      header,
      rawRgb,
      bandTable,
      ...deflateBlocks,
    ])),
    bandCount,
    deflateBytes: deflateCursor,
  }
}

/**
 * Pre-rasterize and pre-deflate a static SVG background into a dirty-band
 * `template.bin` ("BOGT" v2) for use with `createHtmlRenderer({ template })`.
 */
export async function buildBackgroundTemplate(spec: {
  svg: string
  width?: number
  height?: number
  bandHeight?: number
  filterMode?: 'none' | 'sub'
  backgroundColor?: string
  fonts?: Record<string, Uint8Array | ArrayBuffer>
  fallbackFonts?: Array<Uint8Array | ArrayBuffer>
}): Promise<BackgroundTemplateResult> {
  const Resvg = await ensureResvg()
  const {
    svg,
    width = 1200,
    height = 630,
    bandHeight = 16,
    filterMode = 'none',
    backgroundColor = '#ffffff',
  } = spec
  validateTemplateDims(width, height, bandHeight)

  const fontBuffers: Buffer[] = []
  for (const data of Object.values(spec.fonts ?? {})) {
    fontBuffers.push(woffToSfnt(data))
  }
  for (const fb of spec.fallbackFonts ?? []) {
    fontBuffers.push(woffToSfnt(fb))
  }

  const rendered = new Resvg(svg, {
    font: { fontBuffers, loadSystemFonts: false },
    fitTo: { mode: 'width', value: width },
  }).render()

  let pixels = rendered.pixels
  if (rendered.width !== width || rendered.height !== height) {
    const bgRgba = parseColorRgba(backgroundColor)
    const bgr = bgRgba & 0xFF
    const bgg = (bgRgba >>> 8) & 0xFF
    const bgb = (bgRgba >>> 16) & 0xFF
    const bga = (bgRgba >>> 24) & 0xFF
    const canvas = new Uint8Array(width * height * 4)
    for (let i = 0; i < width * height; i++) {
      const o = i * 4
      canvas[o] = bgr
      canvas[o + 1] = bgg
      canvas[o + 2] = bgb
      canvas[o + 3] = bga
    }
    const copyW = Math.min(width, rendered.width)
    const copyH = Math.min(height, rendered.height)
    for (let y = 0; y < copyH; y++) {
      const srcOff = y * rendered.width * 4
      const dstOff = y * width * 4
      canvas.set(rendered.pixels.subarray(srcOff, srcOff + copyW * 4), dstOff)
    }
    pixels = canvas
  }

  const fMode = filterMode === 'sub'
    ? 1
    : 0
  const { template, bandCount, deflateBytes } = buildTemplateBin(
    pixels,
    width,
    height,
    bandHeight,
    fMode,
    parseColorRgba(backgroundColor),
  )

  return {
    template,
    width,
    height,
    bandHeight,
    bandCount,
    filterMode: fMode === 1
      ? 'sub'
      : 'none',
    templateDeflateBytes: deflateBytes,
  }
}
