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
  if (buf.length < 4) {
    throw new Error(`Truncated font buffer (${buf.length} bytes)`)
  }
  const sig = buf.readUInt32BE(0)
  if (sig === 0x00010000 || sig === 0x4F54544F)
    return buf
  if (sig !== 0x774F4646) {
    throw new Error(`Unsupported font format magic 0x${sig.toString(16)} (expected WOFF, TTF, or OTF)`)
  }
  if (buf.length < 44) {
    throw new Error(`Truncated WOFF header (${buf.length} bytes, expected >= 44)`)
  }

  const flavor = buf.readUInt32BE(4)
  const numTables = buf.readUInt16BE(12)
  const dirEnd = 44 + numTables * 20
  if (dirEnd > buf.length) {
    throw new Error(`Truncated WOFF table directory (${buf.length} bytes, need ${dirEnd})`)
  }
  const tables: Array<{ tag: number, raw: Buffer, origLength: number, origChecksum: number }> = []
  let dirPos = 44
  for (let i = 0; i < numTables; i++) {
    const tag = buf.readUInt32BE(dirPos)
    const offset = buf.readUInt32BE(dirPos + 4)
    const compLength = buf.readUInt32BE(dirPos + 8)
    const origLength = buf.readUInt32BE(dirPos + 12)
    const origChecksum = buf.readUInt32BE(dirPos + 16)
    dirPos += 20
    if (compLength > origLength) {
      throw new Error(`Invalid WOFF table "${buf.toString('ascii', dirPos - 20, dirPos - 16)}": compLength (${compLength}) > origLength (${origLength})`)
    }
    const readLen = compLength < origLength
      ? compLength
      : origLength
    if (offset > buf.length || readLen > buf.length - offset) {
      throw new Error(`Truncated WOFF table "${buf.toString('ascii', dirPos - 20, dirPos - 16)}" data (offset=${offset}, length=${readLen}, file=${buf.length})`)
    }
    const raw
      = compLength < origLength
        ? zlib.inflateSync(buf.subarray(offset, offset + compLength), { maxOutputLength: origLength })
        : buf.subarray(offset, offset + origLength)
    if (raw.length !== origLength) {
      throw new Error(`WOFF table "${buf.toString('ascii', dirPos - 20, dirPos - 16)}" inflated to ${raw.length} bytes (expected origLength ${origLength})`)
    }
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
  if (sfnt.length < 12) {
    throw new Error(`Truncated SFNT header (${sfnt.length} bytes, expected >= 12)`)
  }
  const numTables = sfnt.readUInt16BE(4)
  const dirEnd = 12 + numTables * 16
  if (dirEnd > sfnt.length) {
    throw new Error(`Truncated SFNT table directory (${sfnt.length} bytes, need ${dirEnd})`)
  }
  const tables = new Map<string, Buffer>()
  for (let i = 0; i < numTables; i++) {
    const rec = 12 + i * 16
    const tag = sfnt.toString('ascii', rec, rec + 4)
    const offset = sfnt.readUInt32BE(rec + 8)
    const length = sfnt.readUInt32BE(rec + 12)
    if (offset > sfnt.length || length > sfnt.length - offset) {
      throw new Error(`Truncated SFNT table "${tag}" (offset=${offset}, length=${length}, file=${sfnt.length})`)
    }
    tables.set(tag, sfnt.subarray(offset, offset + length))
  }

  const head = tables.get('head')
  const hhea = tables.get('hhea')
  const hmtx = tables.get('hmtx')
  const cmap = tables.get('cmap')
  if (!head || !hhea || !hmtx || !cmap) {
    throw new Error('Font missing required SFNT table (head, hhea, hmtx, or cmap)')
  }
  if (head.length < 20)
    throw new Error(`Truncated SFNT head table (${head.length} bytes)`)
  if (hhea.length < 36)
    throw new Error(`Truncated SFNT hhea table (${hhea.length} bytes)`)
  if (cmap.length < 4)
    throw new Error(`Truncated SFNT cmap table (${cmap.length} bytes)`)

  const unitsPerEm = head.readUInt16BE(18)
  if (unitsPerEm === 0)
    throw new Error('Invalid SFNT head table: unitsPerEm is 0')
  const ascender = hhea.readInt16BE(4)
  const descender = hhea.readInt16BE(6)
  const numberOfHMetrics = hhea.readUInt16BE(34)
  if (numberOfHMetrics === 0)
    throw new Error('Invalid SFNT hhea table: numberOfHMetrics is 0')
  if (hmtx.length < numberOfHMetrics * 4) {
    throw new Error(`Truncated SFNT hmtx table (${hmtx.length} bytes, need ${numberOfHMetrics * 4})`)
  }

  const numSub = cmap.readUInt16BE(2)
  if (4 + numSub * 8 > cmap.length) {
    throw new Error(`Truncated SFNT cmap encoding records (${cmap.length} bytes, need ${4 + numSub * 8})`)
  }
  let subOffset4 = -1
  let subOffset12 = -1
  let fmt12Priority = -1
  for (let i = 0; i < numSub; i++) {
    const r = 4 + i * 8
    const platformId = cmap.readUInt16BE(r)
    const encodingId = cmap.readUInt16BE(r + 2)
    const off = cmap.readUInt32BE(r + 4)
    if (off + 2 > cmap.length)
      continue
    const fmt = cmap.readUInt16BE(off)
    if (
      fmt === 4
      && ((platformId === 3 && encodingId === 1) || platformId === 0)
      && (subOffset4 < 0 || platformId === 3)
    ) {
      subOffset4 = off
    }
    else if (
      fmt === 12
      && ((platformId === 3 && encodingId === 10) || platformId === 0)
    ) {
      const priority = platformId === 3
        ? 2
        : 1
      if (priority > fmt12Priority) {
        subOffset12 = off
        fmt12Priority = priority
      }
    }
  }
  if (subOffset4 < 0 && subOffset12 < 0)
    throw new Error('No cmap format 4 or format 12 subtable found in font')

  let segCount = 0
  let endCodeOff = 0
  let startCodeOff = 0
  let idDeltaOff = 0
  let idRangeOff = 0
  if (subOffset4 >= 0) {
    if (subOffset4 + 14 > cmap.length)
      throw new Error('Truncated cmap format 4 subtable header')
    segCount = cmap.readUInt16BE(subOffset4 + 6) / 2
    endCodeOff = subOffset4 + 14
    startCodeOff = endCodeOff + segCount * 2 + 2
    idDeltaOff = startCodeOff + segCount * 2
    idRangeOff = idDeltaOff + segCount * 2
    if (!Number.isInteger(segCount) || idRangeOff + segCount * 2 > cmap.length) {
      throw new Error('Truncated cmap format 4 subtable arrays')
    }
  }

  let fmt12GroupsOff = 0
  let fmt12NumGroups = 0
  if (subOffset12 >= 0) {
    if (subOffset12 + 16 > cmap.length)
      throw new Error('Truncated cmap format 12 subtable header')
    fmt12NumGroups = cmap.readUInt32BE(subOffset12 + 12)
    fmt12GroupsOff = subOffset12 + 16
    if (fmt12GroupsOff + fmt12NumGroups * 12 > cmap.length) {
      throw new Error('Truncated cmap format 12 subtable groups')
    }
  }

  function lookupFormat12(cp: number): number {
    let lo = 0
    let hi = fmt12NumGroups - 1
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1
      const gOff = fmt12GroupsOff + mid * 12
      const start = cmap!.readUInt32BE(gOff)
      if (cp < start) {
        hi = mid - 1
      }
      else {
        const end = cmap!.readUInt32BE(gOff + 4)
        if (cp > end) {
          lo = mid + 1
        }
        else {
          return cmap!.readUInt32BE(gOff + 8) + (cp - start)
        }
      }
    }
    return 0
  }

  function codepointToGlyphId(cp: number): number {
    if (cp > 0xFFFF) {
      return subOffset12 >= 0
        ? lookupFormat12(cp)
        : 0
    }
    if (subOffset4 < 0) {
      return lookupFormat12(cp)
    }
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
