import type { CfOgMeta } from '../index.js'
import type { AtlasFontInfo, FontSlotSpec } from '../ir-compiler.js'
import type { SfntMetrics } from './font.js'
import type { ResvgModule } from './resvg.js'
import { Buffer } from 'node:buffer'
import zlib from 'node:zlib'
import {
  ATLAS_MAGIC,
  DEFAULT_CODEPOINTS,
  FONT_ENTRY_SIZE,
  GFLAG_ALPHA8,
  GLYPH_ENTRY_SIZE,
  SPRITE_ENTRY_SIZE,
} from './constants.js'
import { parseSfntMetrics, woffToSfnt } from './font.js'
import { ensureResvg } from './resvg.js'

export type SpriteInput =
  | string
  | { svg: string, width?: number }
  | { width: number, height: number, data: Uint8Array | ArrayBuffer }

// ---------------------------------------------------------------------------
// Atlas v2 Builder ("BOGA") — Sorted codepoints + fallback fonts + RGBA sprites
// ---------------------------------------------------------------------------

function xmlEscape(ch: string): string {
  if (ch === '&')
    return '&amp;'
  if (ch === '<')
    return '&lt;'
  if (ch === '>')
    return '&gt;'
  if (ch === '"')
    return '&quot;'
  if (ch === '\'')
    return '&apos;'
  return ch
}

interface FallbackFontEntry {
  sfnt: Buffer
  metrics: SfntMetrics
}

interface SpriteEntryData {
  name: string
  width: number
  height: number
  data: Uint8Array
}

interface AtlasSlotStats {
  font: string
  size: number
  weight: number
  totalBytes: number
}

interface AtlasBuildStats {
  rawBytes: number
  gzipBytes: number
  alphaBits: 4 | 8
  spriteBytes: number
  slots: AtlasSlotStats[]
}

function formatKb(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KB`
}

function logAtlasSummary(stats: AtlasBuildStats): void {
  const sorted = [...stats.slots].sort((a, b) => b.totalBytes - a.totalBytes)
  const lines = [
    `[cf-og] atlas.bin: ${formatKb(stats.rawBytes)} raw / ${formatKb(stats.gzipBytes)} gzip (alphaBits: ${stats.alphaBits}, ${stats.slots.length} slot${stats.slots.length === 1
      ? ''
      : 's'})`,
  ]
  for (const s of sorted) {
    const pct = stats.rawBytes > 0
      ? ((s.totalBytes / stats.rawBytes) * 100).toFixed(1)
      : '0.0'
    lines.push(`  ${s.font} ${s.size}px w${s.weight}: ${formatKb(s.totalBytes)} (${pct}%)`)
  }
  if (stats.spriteBytes > 0) {
    const pct = stats.rawBytes > 0
      ? ((stats.spriteBytes / stats.rawBytes) * 100).toFixed(1)
      : '0.0'
    lines.push(`  sprites: ${formatKb(stats.spriteBytes)} (${pct}%)`)
  }
  if (stats.alphaBits === 8 && stats.rawBytes > 256 * 1024) {
    lines.push('  tip: set alphaBits: 4 or trim unused large sizes to shrink atlas.bin')
  }
  // eslint-disable-next-line no-console
  console.info(lines.join('\n'))
}

function buildAtlasV2({
  Resvg,
  fontSlots,
  fontSfntByName,
  fontMetricsByName,
  fallbackFonts = [],
  codepoints = DEFAULT_CODEPOINTS,
  alphaBits = 8,
  sprites = [],
}: {
  Resvg: ResvgModule['Resvg']
  fontSlots: AtlasFontInfo[]
  fontSfntByName: Record<string, Buffer>
  fontMetricsByName: Record<string, SfntMetrics>
  fallbackFonts?: FallbackFontEntry[]
  codepoints?: number[]
  alphaBits?: 4 | 8
  sprites?: SpriteEntryData[]
}): { atlas: Uint8Array, stats: AtlasBuildStats } {
  const sortedCps = [
    ...new Set(codepoints),
  ].sort((a, b) => a - b)
  const useAlpha8 = alphaBits === 8

  const fontTableSize = fontSlots.length * FONT_ENTRY_SIZE
  const glyphEntries: Array<{
    cp: number
    chunkIdx: number
    w: number
    h: number
    bx: number
    by: number
    advQ4: number
    flags: number
  }> = []
  const pixelChunks: Buffer[] = []
  const fontTable = Buffer.alloc(fontTableSize)

  const headerSize = 32
  const fontTableOff = headerSize
  const glyphTableOff = fontTableOff + fontTableSize

  const pendingPixelOffsets: number[] = []
  const slotStats: AtlasSlotStats[] = []
  let glyphCursor = 0

  for (let fi = 0; fi < fontSlots.length; fi++) {
    const slot = fontSlots[fi]!
    const primarySfnt = fontSfntByName[slot.font]
    const primaryM = fontMetricsByName[slot.font]
    if (!primarySfnt || !primaryM) {
      throw new Error(`Unknown font reference "${slot.font}" in font slot ${fi}`)
    }

    const scale = slot.size / primaryM.unitsPerEm
    const ascentPx = Math.round(primaryM.ascender * scale)
    const descentPx = Math.round(primaryM.descender * scale)
    const spaceAdvQ4 = Math.round(primaryM.advanceUnits(0x20) * scale * 16)
    const lsQ8 = Math.round((slot.letterSpacing ?? 0) * slot.size * 256)
    if (!Number.isInteger(lsQ8) || lsQ8 < -32768 || lsQ8 > 32767) {
      throw new RangeError(
        `cf-og: font slot "${slot.font}" (${slot.size}px) letterSpacing produces out-of-range int16 lsQ8=${lsQ8} (expected [-32768, 32767])`,
      )
    }
    if (!Number.isInteger(slot.size) || slot.size <= 0 || slot.size > 0xFFFF) {
      throw new RangeError(
        `cf-og: font slot "${slot.font}" size (${slot.size}) is out of uint16 range [1, 65535]`,
      )
    }
    const lineHeightRounded = Math.round(slot.lineHeight)
    if (!Number.isInteger(lineHeightRounded) || lineHeightRounded < 0 || lineHeightRounded > 0xFFFF) {
      throw new RangeError(
        `cf-og: font slot "${slot.font}" (${slot.size}px) lineHeight (${lineHeightRounded}) is out of uint16 range [0, 65535]`,
      )
    }
    if (!Number.isInteger(spaceAdvQ4) || spaceAdvQ4 < 0 || spaceAdvQ4 > 0xFFFF) {
      throw new RangeError(
        `cf-og: font slot "${slot.font}" (${slot.size}px) space advance (${spaceAdvQ4}) is out of uint16 range [0, 65535]`,
      )
    }

    const ftOff = fi * FONT_ENTRY_SIZE
    fontTable.writeUInt16LE(slot.size, ftOff)
    fontTable.writeUInt16LE(lineHeightRounded, ftOff + 2)
    fontTable.writeInt16LE(ascentPx, ftOff + 4)
    fontTable.writeInt16LE(descentPx, ftOff + 6)
    fontTable.writeUInt16LE(spaceAdvQ4, ftOff + 8)
    fontTable.writeInt16LE(lsQ8, ftOff + 10)
    fontTable.writeUInt32LE(glyphCursor, ftOff + 12)

    const cw = Math.ceil(slot.size * 2.2) + 16
    const ch = Math.ceil(slot.size * 2.0) + 16
    const originX = Math.floor(slot.size * 0.5) + 4
    const baselineY = Math.ceil(slot.size * 1.25) + 4

    let addedForFont = 0
    let glyphBytesForFont = 0
    for (const cp of sortedCps) {
      let sfnt = primarySfnt
      let m = primaryM
      let useScale = scale
      if (cp !== 0x20 && !primaryM.hasGlyph(cp)) {
        const fb = fallbackFonts.find(f => f.metrics.hasGlyph(cp))
        if (fb) {
          sfnt = fb.sfnt
          m = fb.metrics
          useScale = slot.size / fb.metrics.unitsPerEm
        }
      }

      const advQ4 = Math.round(m.advanceUnits(cp) * useScale * 16)
      const isXmlForbiddenCtrl = cp < 0x20 && cp !== 0x09 && cp !== 0x0A && cp !== 0x0D
      if (cp === 0x20 || isXmlForbiddenCtrl) {
        glyphEntries.push({
          cp,
          chunkIdx: -1,
          w: 0,
          h: 0,
          bx: 0,
          by: 0,
          advQ4,
          flags: 0,
        })
        addedForFont++
        continue
      }

      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${cw}" height="${ch}" viewBox="0 0 ${cw} ${ch}">
  <text x="${originX}" y="${baselineY}" font-size="${slot.size}" font-weight="${slot.weight ?? 400}" fill="#000000">${xmlEscape(String.fromCodePoint(cp))}</text>
</svg>`
      const rendered = new Resvg(svg, {
        font: {
          fontBuffers: [sfnt],
          loadSystemFonts: false,
        },
        fitTo: { mode: 'original' },
      }).render()
      const px = rendered.pixels

      let minX = cw
      let minY = ch
      let maxX = -1
      let maxY = -1
      for (let y = 0; y < ch; y++) {
        for (let x = 0; x < cw; x++) {
          if (px[(y * cw + x) * 4 + 3]! >= 4) {
            if (x < minX)
              minX = x
            if (x > maxX)
              maxX = x
            if (y < minY)
              minY = y
            if (y > maxY)
              maxY = y
          }
        }
      }

      if (maxX < minX) {
        glyphEntries.push({
          cp,
          chunkIdx: -1,
          w: 0,
          h: 0,
          bx: 0,
          by: 0,
          advQ4,
          flags: 0,
        })
        addedForFont++
        continue
      }

      const w = maxX - minX + 1
      const h = maxY - minY + 1
      const bx = minX - originX
      const by = baselineY - minY
      if (w > 255 || h > 255) {
        throw new RangeError(
          `cf-og: glyph U+${cp.toString(16).toUpperCase()} in font "${slot.font}" (${slot.size}px) bitmap ${w}x${h} exceeds uint8 limit 255x255`,
        )
      }
      if (bx < -128 || bx > 127 || by < -128 || by > 127) {
        throw new RangeError(
          `cf-og: glyph U+${cp.toString(16).toUpperCase()} in font "${slot.font}" (${slot.size}px) bearing (${bx}, ${by}) exceeds int8 range [-128, 127]`,
        )
      }
      if (!Number.isInteger(advQ4) || advQ4 < 0 || advQ4 > 0xFFFF) {
        throw new RangeError(
          `cf-og: glyph U+${cp.toString(16).toUpperCase()} in font "${slot.font}" (${slot.size}px) advance (${advQ4}) exceeds uint16 range [0, 65535]`,
        )
      }
      let packed: Buffer
      if (useAlpha8) {
        packed = Buffer.alloc(w * h)
        for (let py = 0; py < h; py++) {
          for (let pxi = 0; pxi < w; pxi++) {
            packed[py * w + pxi] = px[((minY + py) * cw + (minX + pxi)) * 4 + 3]!
          }
        }
      }
      else {
        packed = Buffer.alloc((w * h + 1) >> 1)
        for (let py = 0; py < h; py++) {
          for (let pxi = 0; pxi < w; pxi++) {
            const a8 = px[((minY + py) * cw + (minX + pxi)) * 4 + 3]!
            const a4 = Math.min(15, Math.round((a8 * 15) / 255))
            const lin = py * w + pxi
            if ((lin & 1) === 0)
              packed[lin >> 1] = (packed[lin >> 1] ?? 0) | (a4 << 4)
            else packed[lin >> 1] = (packed[lin >> 1] ?? 0) | a4
          }
        }
      }

      const chunkIdx = pixelChunks.length
      pixelChunks.push(packed)
      glyphBytesForFont += packed.length
      glyphEntries.push({
        cp,
        chunkIdx,
        w,
        h,
        bx,
        by,
        advQ4,
        flags: useAlpha8 ? GFLAG_ALPHA8 : 0,
      })
      addedForFont++
    }

    fontTable.writeUInt32LE(addedForFont, ftOff + 16)
    const tableBytes = FONT_ENTRY_SIZE + addedForFont * GLYPH_ENTRY_SIZE
    slotStats.push({
      font: slot.font,
      size: slot.size,
      weight: slot.weight ?? 400,
      totalBytes: glyphBytesForFont + tableBytes,
    })
    glyphCursor += addedForFont
  }

  // Sprite entries (straight RGBA8)
  const spriteEntries: Array<{ id: number, chunkIdx: number, w: number, h: number }> = []
  let spriteBytes = 0
  for (let i = 0; i < sprites.length; i++) {
    const sp = sprites[i]!
    const chunkIdx = pixelChunks.length
    const buf = Buffer.from(sp.data)
    pixelChunks.push(buf)
    spriteBytes += buf.length + SPRITE_ENTRY_SIZE
    spriteEntries.push({
      id: i,
      chunkIdx,
      w: sp.width,
      h: sp.height,
    })
  }

  const glyphTableSize = glyphEntries.length * GLYPH_ENTRY_SIZE
  const spriteTableOff = glyphTableOff + glyphTableSize
  const spriteTableSize = spriteEntries.length * SPRITE_ENTRY_SIZE
  const pixelDataOff = spriteTableOff + spriteTableSize

  let pixCursor = pixelDataOff
  for (const chunk of pixelChunks) {
    pendingPixelOffsets.push(pixCursor)
    pixCursor += chunk.length
  }

  const glyphTable = Buffer.alloc(glyphTableSize)
  for (let i = 0; i < glyphEntries.length; i++) {
    const g = glyphEntries[i]!
    const o = i * GLYPH_ENTRY_SIZE
    glyphTable.writeUInt32LE(g.cp, o)
    glyphTable.writeUInt32LE(g.chunkIdx >= 0
      ? pendingPixelOffsets[g.chunkIdx]!
      : 0, o + 4)
    glyphTable.writeUInt8(g.w, o + 8)
    glyphTable.writeUInt8(g.h, o + 9)
    glyphTable.writeInt8(g.bx, o + 10)
    glyphTable.writeInt8(g.by, o + 11)
    glyphTable.writeUInt16LE(g.advQ4, o + 12)
    glyphTable.writeUInt8(g.flags, o + 14)
  }

  const spriteTable = Buffer.alloc(spriteTableSize)
  for (let i = 0; i < spriteEntries.length; i++) {
    const sp = spriteEntries[i]!
    const o = i * SPRITE_ENTRY_SIZE
    spriteTable.writeUInt32LE(sp.id, o)
    spriteTable.writeUInt32LE(pendingPixelOffsets[sp.chunkIdx]!, o + 4)
    spriteTable.writeUInt16LE(sp.w, o + 8)
    spriteTable.writeUInt16LE(sp.h, o + 10)
  }

  const header = Buffer.alloc(headerSize)
  header.writeUInt32LE(ATLAS_MAGIC, 0)
  header.writeUInt16LE(2, 4) // version 2
  header.writeUInt16LE(fontSlots.length, 6)
  header.writeUInt32LE(glyphEntries.length, 8)
  header.writeUInt32LE(fontTableOff, 12)
  header.writeUInt32LE(glyphTableOff, 16)
  header.writeUInt16LE(spriteEntries.length, 20)
  header.writeUInt32LE(spriteTableOff, 24)
  header.writeUInt32LE(pixelDataOff, 28)

  const atlas = new Uint8Array(
    Buffer.concat([
      header,
      fontTable,
      glyphTable,
      spriteTable,
      ...pixelChunks,
    ]),
  )
  const stats: AtlasBuildStats = {
    rawBytes: atlas.length,
    gzipBytes: zlib.gzipSync(atlas).length,
    alphaBits: useAlpha8 ? 8 : 4,
    spriteBytes,
    slots: slotStats,
  }
  return { atlas, stats }
}

/**
 * Build a standalone reusable font + sprite atlas (`atlas.bin` + `meta`)
 * for dynamic per-request HTML/CSS mode without requiring a static `template.bin`.
 */
export async function buildFontAtlas(spec: {
  fonts: Record<string, Uint8Array | ArrayBuffer>
  fallbackFonts?: Array<Uint8Array | ArrayBuffer>
  fontSlots: Record<string, FontSlotSpec>
  sprites?: Record<string, SpriteInput>
  codepoints?: number[]
  alphaBits?: 4 | 8
  bandHeight?: number
}): Promise<{ atlas: Uint8Array, meta: CfOgMeta }> {
  const Resvg = await ensureResvg()
  const { alphaBits = 8, bandHeight = 16 } = spec
  const fontSfntByName: Record<string, Buffer> = {}
  const fontMetricsByName: Record<string, SfntMetrics> = {}
  const allFontBuffers: Buffer[] = []
  for (const [name, data] of Object.entries(spec.fonts ?? {})) {
    const sfnt = woffToSfnt(data)
    fontSfntByName[name] = sfnt
    fontMetricsByName[name] = parseSfntMetrics(sfnt)
    allFontBuffers.push(sfnt)
  }
  const fallbackFonts: FallbackFontEntry[] = []
  for (const fb of spec.fallbackFonts ?? []) {
    const sfnt = woffToSfnt(fb)
    fallbackFonts.push({
      sfnt,
      metrics: parseSfntMetrics(sfnt),
    })
    allFontBuffers.push(sfnt)
  }
  const fontSlotList: AtlasFontInfo[] = Object.values(spec.fontSlots ?? {}).map(cfg => ({
    font: cfg.font,
    size: Math.round(cfg.size),
    weight: cfg.weight ?? 400,
    lineHeight: cfg.lineHeight != null
      ? Math.round(cfg.lineHeight)
      : Math.round(cfg.size * 1.25),
    letterSpacing: cfg.letterSpacing ?? 0,
  }))
  const spriteList: SpriteEntryData[] = []
  const spritesMeta: Record<string, number> = {}
  for (const [name, entry] of Object.entries(spec.sprites ?? {})) {
    if (!entry || (typeof entry !== 'string' && typeof entry !== 'object')) {
      throw new Error(
        `cf-og: invalid sprite entry "${name}" (expected SVG string, { svg, width? }, or { data, width, height })`,
      )
    }
    if (typeof entry === 'string' || 'svg' in entry) {
      const svg = typeof entry === 'string'
        ? entry
        : entry.svg
      if (typeof svg !== 'string' || svg.trim().length === 0) {
        throw new Error(`cf-og: sprite "${name}" has an empty or non-string SVG`)
      }
      const targetW = typeof entry === 'object'
        ? entry.width
        : undefined
      const fitTo: { mode: 'original' } | { mode: 'width', value: number } = targetW
        ? { mode: 'width', value: targetW }
        : { mode: 'original' }
      const r = new Resvg(svg, {
        font: { fontBuffers: allFontBuffers, loadSystemFonts: false },
        fitTo,
      }).render()
      spritesMeta[name] = spriteList.length
      spriteList.push({
        name,
        width: r.width,
        height: r.height,
        data: r.pixels,
      })
    }
    else if ('data' in entry) {
      const w = entry.width
      const h = entry.height
      if (!Number.isInteger(w) || !Number.isInteger(h) || w <= 0 || h <= 0) {
        throw new Error(
          `cf-og: sprite "${name}" must have positive integer width and height (got ${w}x${h})`,
        )
      }
      const data = new Uint8Array(entry.data)
      const expectedLen = w * h * 4
      if (data.length !== expectedLen) {
        throw new Error(
          `cf-og: sprite "${name}" RGBA buffer length (${data.length}) does not match ${w}x${h}x4 (${expectedLen})`,
        )
      }
      spritesMeta[name] = spriteList.length
      spriteList.push({
        name,
        width: w,
        height: h,
        data,
      })
    }
    else {
      throw new Error(
        `cf-og: invalid sprite entry "${name}" (expected SVG string, { svg, width? }, or { data, width, height })`,
      )
    }
  }
  const { atlas, stats } = buildAtlasV2({
    Resvg,
    fontSlots: fontSlotList,
    fontSfntByName,
    fontMetricsByName,
    fallbackFonts,
    codepoints: spec.codepoints ?? DEFAULT_CODEPOINTS,
    alphaBits,
    sprites: spriteList,
  })
  logAtlasSummary(stats)
  const meta: CfOgMeta = {
    version: 2,
    colorMode: 'rgb',
    bandHeight,
    fonts: fontSlotList,
    fontSlots: fontSlotList.length,
    sprites: spritesMeta,
  }
  return { atlas, meta }
}
