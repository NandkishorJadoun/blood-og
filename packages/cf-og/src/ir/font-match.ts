import type { AtlasFontInfo } from './types.js'

const GENERIC_FONT_FAMILIES = new Set([
  'sans-serif',
  'serif',
  'monospace',
  'system-ui',
  'ui-sans-serif',
  'ui-serif',
  'ui-monospace',
  'ui-rounded',
  'cursive',
  'fantasy',
])

export function parseFontFamilyList(val: unknown): string[] {
  if (val == null)
    return []
  const s = String(val).trim()
  if (!s)
    return []
  const out: string[] = []
  let quote: string | null = null
  let start = 0
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!
    if (quote) {
      if (ch === quote)
        quote = null
    }
    else if (ch === '\'' || ch === '"') {
      quote = ch
    }
    else if (ch === ',') {
      const part = s.slice(start, i).trim().replace(/^['"]|['"]$/g, '').trim()
      if (part)
        out.push(part)
      start = i + 1
    }
  }
  const tail = s.slice(start).trim().replace(/^['"]|['"]$/g, '').trim()
  if (tail)
    out.push(tail)
  return out
}

const MONO_RE = /mono|code|courier|consolas|jetbrains|menlo|inconsolata|\bhack\b/
const SERIF_RE = /serif|newsreader|bitter|georgia|merriweather|playfair|lora|garamond|times|charter|cambria/

function matchesGenericFamily(fontName: string, generic: string): boolean {
  const f = fontName.toLowerCase()
  if (generic === 'monospace' || generic === 'ui-monospace')
    return MONO_RE.test(f)
  if (generic === 'serif' || generic === 'ui-serif')
    return !f.includes('sans') && SERIF_RE.test(f)
  if (generic === 'sans-serif' || generic === 'system-ui' || generic === 'ui-sans-serif' || generic === 'ui-rounded')
    return !MONO_RE.test(f) && (f.includes('sans') || !SERIF_RE.test(f))
  return false
}

function pickBestFontSlot(
  fontCatalog: AtlasFontInfo[],
  indices: number[],
  reqSize: number,
  reqWeight: number,
): number {
  let bestIdx = indices[0] ?? 0
  let bestScore = Infinity
  for (const i of indices) {
    const f = fontCatalog[i]!
    const sizePenalty = Math.abs((f.size ?? 20) - reqSize) * 10
    const weightPenalty = Math.abs((f.weight ?? 400) - reqWeight) * 0.05
    const score = sizePenalty + weightPenalty
    if (score < bestScore) {
      bestScore = score
      bestIdx = i
    }
  }
  return bestIdx
}

export interface FontMatchResult {
  index: number
  matchedFamily: boolean
  matchedCandidate: string | null
  requestedSize: number
}

export function matchPrebakedFont(
  fontCatalog: AtlasFontInfo[],
  requestedFamily: string | undefined,
  requestedSize: number | undefined,
  requestedWeight: number | undefined,
): FontMatchResult {
  const reqSize = requestedSize !== undefined && Number.isFinite(requestedSize) && requestedSize > 0
    ? requestedSize
    : 20
  const reqWeight = requestedWeight !== undefined && Number.isFinite(requestedWeight)
    ? requestedWeight
    : 400
  if (fontCatalog.length === 0) {
    return {
      index: 0,
      matchedFamily: false,
      matchedCandidate: null,
      requestedSize: reqSize,
    }
  }

  const candidates = parseFontFamilyList(requestedFamily)
  for (const rawCand of candidates) {
    const cand = rawCand.toLowerCase()
    if (GENERIC_FONT_FAMILIES.has(cand)) {
      const genericMatches: number[] = []
      for (let i = 0; i < fontCatalog.length; i++) {
        if (matchesGenericFamily(String(fontCatalog[i]!.font ?? ''), cand))
          genericMatches.push(i)
      }
      if (genericMatches.length > 0) {
        return {
          index: pickBestFontSlot(fontCatalog, genericMatches, reqSize, reqWeight),
          matchedFamily: true,
          matchedCandidate: rawCand,
          requestedSize: reqSize,
        }
      }
      continue
    }
    const exactMatches: number[] = []
    const partialMatches: number[] = []
    for (let i = 0; i < fontCatalog.length; i++) {
      const fName = String(fontCatalog[i]!.font ?? '').toLowerCase()
      if (!fName)
        continue
      if (fName === cand)
        exactMatches.push(i)
      else if (fName.includes(cand) || cand.includes(fName))
        partialMatches.push(i)
    }
    const famMatches = exactMatches.length > 0
      ? exactMatches
      : partialMatches
    if (famMatches.length > 0) {
      return {
        index: pickBestFontSlot(fontCatalog, famMatches, reqSize, reqWeight),
        matchedFamily: true,
        matchedCandidate: rawCand,
        requestedSize: reqSize,
      }
    }
  }

  const allIndices = fontCatalog.map((_, i) => i)
  return {
    index: pickBestFontSlot(fontCatalog, allIndices, reqSize, reqWeight),
    matchedFamily: candidates.length === 0,
    matchedCandidate: null,
    requestedSize: reqSize,
  }
}
