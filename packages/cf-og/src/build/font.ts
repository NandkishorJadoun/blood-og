import { Buffer } from 'node:buffer'
import zlib from 'node:zlib'

export interface SfntMetrics {
  unitsPerEm: number
  ascender: number
  descender: number
  hasGlyph: (cp: number) => boolean
  advanceUnits: (cp: number) => number
}

// ---------------------------------------------------------------------------
// WOFF -> SFNT decoder & metrics parser (with glyph presence check)
// ---------------------------------------------------------------------------

export function woffToSfnt(input: Uint8Array | ArrayBuffer): Buffer {
  const buf = input instanceof ArrayBuffer
    ? Buffer.from(input)
    : Buffer.from(input.buffer, input.byteOffset, input.byteLength)
  const sig = buf.readUInt32BE(0)
  if (sig === 0x00010000 || sig === 0x4F54544F)
    return buf
  if (sig !== 0x774F4646) {
    throw new Error(`Unsupported font format magic 0x${sig.toString(16)} (expected WOFF, TTF, or OTF)`)
  }

  const flavor = buf.readUInt32BE(4)
  const numTables = buf.readUInt16BE(12)
  const tables: Array<{ tag: number, raw: Buffer, origLength: number, origChecksum: number }> = []
  let dirPos = 44
  for (let i = 0; i < numTables; i++) {
    const tag = buf.readUInt32BE(dirPos)
    const offset = buf.readUInt32BE(dirPos + 4)
    const compLength = buf.readUInt32BE(dirPos + 8)
    const origLength = buf.readUInt32BE(dirPos + 12)
    const origChecksum = buf.readUInt32BE(dirPos + 16)
    dirPos += 20
    const raw
      = compLength < origLength
        ? zlib.inflateSync(buf.subarray(offset, offset + compLength))
        : buf.subarray(offset, offset + origLength)
    tables.push({ tag, raw, origLength, origChecksum })
  }

  tables.sort((a, b) => a.tag - b.tag)
  let maxPower2 = 1
  let entrySelector = 0
  while (maxPower2 * 2 <= numTables) {
    maxPower2 *= 2
    entrySelector++
  }
  const searchRange = maxPower2 * 16
  const rangeShift = numTables * 16 - searchRange

  let dataOffset = 12 + numTables * 16
  const offsets: number[] = []
  for (const t of tables) {
    offsets.push(dataOffset)
    dataOffset += (t.origLength + 3) & ~3
  }

  const out = Buffer.alloc(dataOffset)
  out.writeUInt32BE(flavor, 0)
  out.writeUInt16BE(numTables, 4)
  out.writeUInt16BE(searchRange, 6)
  out.writeUInt16BE(entrySelector, 8)
  out.writeUInt16BE(rangeShift, 10)

  for (let i = 0; i < tables.length; i++) {
    const t = tables[i]!
    const rec = 12 + i * 16
    out.writeUInt32BE(t.tag, rec)
    out.writeUInt32BE(t.origChecksum, rec + 4)
    out.writeUInt32BE(offsets[i]!, rec + 8)
    out.writeUInt32BE(t.origLength, rec + 12)
    t.raw.copy(out, offsets[i]!)
  }
  return out
}

export function parseSfntMetrics(sfnt: Buffer): SfntMetrics {
  const numTables = sfnt.readUInt16BE(4)
  const tables = new Map<string, Buffer>()
  for (let i = 0; i < numTables; i++) {
    const rec = 12 + i * 16
    tables.set(
      sfnt.toString('ascii', rec, rec + 4),
      sfnt.subarray(
        sfnt.readUInt32BE(rec + 8),
        sfnt.readUInt32BE(rec + 8) + sfnt.readUInt32BE(rec + 12),
      ),
    )
  }

  const head = tables.get('head')
  const hhea = tables.get('hhea')
  const hmtx = tables.get('hmtx')
  const cmap = tables.get('cmap')
  if (!head || !hhea || !hmtx || !cmap) {
    throw new Error('Font missing required SFNT table (head, hhea, hmtx, or cmap)')
  }

  const unitsPerEm = head.readUInt16BE(18)
  const ascender = hhea.readInt16BE(4)
  const descender = hhea.readInt16BE(6)
  const numberOfHMetrics = hhea.readUInt16BE(34)

  const numSub = cmap.readUInt16BE(2)
  let subOffset = -1
  for (let i = 0; i < numSub; i++) {
    const r = 4 + i * 8
    const platformId = cmap.readUInt16BE(r)
    const encodingId = cmap.readUInt16BE(r + 2)
    const off = cmap.readUInt32BE(r + 4)
    if (
      cmap.readUInt16BE(off) === 4
      && ((platformId === 3 && encodingId === 1) || platformId === 0)
    ) {
      subOffset = off
      if (platformId === 3)
        break
    }
  }
  if (subOffset < 0)
    throw new Error('No cmap format 4 subtable found in font')

  const segCount = cmap.readUInt16BE(subOffset + 6) / 2
  const endCodeOff = subOffset + 14
  const startCodeOff = endCodeOff + segCount * 2 + 2
  const idDeltaOff = startCodeOff + segCount * 2
  const idRangeOff = idDeltaOff + segCount * 2

  function codepointToGlyphId(cp: number): number {
    if (cp > 0xFFFF)
      return 0
    for (let i = 0; i < segCount; i++) {
      const end = cmap!.readUInt16BE(endCodeOff + i * 2)
      if (cp <= end) {
        const start = cmap!.readUInt16BE(startCodeOff + i * 2)
        if (cp < start)
          return 0
        const delta = cmap!.readInt16BE(idDeltaOff + i * 2)
        const rangeOffset = cmap!.readUInt16BE(idRangeOff + i * 2)
        if (rangeOffset === 0)
          return (cp + delta) & 0xFFFF
        const pos = idRangeOff + i * 2 + rangeOffset + (cp - start) * 2
        if (pos + 2 > cmap!.length)
          return 0
        const gid = cmap!.readUInt16BE(pos)
        return gid === 0
          ? 0
          : (gid + delta) & 0xFFFF
      }
    }
    return 0
  }

  return {
    unitsPerEm,
    ascender,
    descender,
    hasGlyph(cp: number): boolean {
      return codepointToGlyphId(cp) !== 0
    },
    advanceUnits(cp: number): number {
      const gid = codepointToGlyphId(cp)
      const idx = gid < numberOfHMetrics
        ? gid
        : numberOfHMetrics - 1
      return hmtx.readUInt16BE(idx * 4)
    },
  }
}
