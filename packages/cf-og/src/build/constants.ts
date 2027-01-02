// ---------------------------------------------------------------------------
// Constants matching core/src/og.blood
// ---------------------------------------------------------------------------

export const TPL_MAGIC = 0x54474F42 // "BOGT"
export const ATLAS_MAGIC = 0x41474F42 // "BOGA"

export const GFLAG_ALPHA8 = 1
export const ADLER_BASE = 65521

export const BAND_ENTRY_SIZE = 16
export const FONT_ENTRY_SIZE = 20
export const GLYPH_ENTRY_SIZE = 16
export const SPRITE_ENTRY_SIZE = 16

// Rich default Unicode coverage: printable ASCII + currency + smart punctuation + Latin-1 accents
export const DEFAULT_CODEPOINTS: number[] = (() => {
  const set = new Set<number>()
  for (let cp = 0x20; cp <= 0x7E; cp++) set.add(cp)
  const extra = [
    0x00A2,
    0x00A3,
    0x00A5,
    0x00A9,
    0x00AE,
    0x00B0,
    0x00B1,
    0x00B7,
    0x00C0,
    0x00C1,
    0x00C2,
    0x00C3,
    0x00C4,
    0x00C7,
    0x00C8,
    0x00C9,
    0x00CA,
    0x00CB,
    0x00CC,
    0x00CD,
    0x00CE,
    0x00CF,
    0x00D1,
    0x00D2,
    0x00D3,
    0x00D4,
    0x00D5,
    0x00D6,
    0x00D7,
    0x00D9,
    0x00DA,
    0x00DB,
    0x00DC,
    0x00DF,
    0x00E0,
    0x00E1,
    0x00E2,
    0x00E3,
    0x00E4,
    0x00E7,
    0x00E8,
    0x00E9,
    0x00EA,
    0x00EB,
    0x00EC,
    0x00ED,
    0x00EE,
    0x00EF,
    0x00F1,
    0x00F2,
    0x00F3,
    0x00F4,
    0x00F5,
    0x00F6,
    0x00F7,
    0x00F9,
    0x00FA,
    0x00FB,
    0x00FC,
    0x2013,
    0x2014,
    0x2018,
    0x2019,
    0x201C,
    0x201D,
    0x2022,
    0x2026,
    0x20AC,
    0x20B9,
    0x2122,
  ]
  for (const cp of extra) set.add(cp)
  return [...set].sort((a, b) => a - b)
})()
