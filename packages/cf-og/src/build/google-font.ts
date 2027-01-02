import { Buffer } from 'node:buffer'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'

export interface LoadGoogleFontOptions {
  family: string
  weight?: number
  text?: string
  cacheDir?: string
}

function unicodeRangeCoversBasicLatin(rangeStr: string): boolean {
  for (const part of rangeStr.split(',')) {
    const m = part.trim().match(/^U\+([0-9a-f?]+)(?:-([0-9a-f]+))?$/i)
    if (!m)
      continue
    const startRaw = m[1]!
    const endRaw = m[2]
    const start = Number.parseInt(startRaw.replace(/\?/g, '0'), 16)
    const end = endRaw
      ? Number.parseInt(endRaw, 16)
      : Number.parseInt(startRaw.replace(/\?/g, 'f'), 16)
    if (start <= 0x0041 && end >= 0x005A)
      return true
  }
  return false
}

function pickGoogleFontUrl(css: string): string | null {
  const blockRe = /(?:\/\*([^*]+)\*\/\s*)?@font-face\s*\{([^}]*)\}/gi
  let firstUrl: string | null = null
  let latinRangeUrl: string | null = null
  for (let m = blockRe.exec(css); m !== null; m = blockRe.exec(css)) {
    const subset = (m[1] ?? '').trim().toLowerCase()
    const body = m[2] ?? ''
    const srcMatch = body.match(/src:\s*url\(([^)]+)\)\s*format\(['"](?:truetype|opentype|woff)['"]\)/i)
    if (!srcMatch)
      continue
    const fontUrl = srcMatch[1]!.replace(/['"]/g, '').trim()
    if (!fontUrl)
      continue
    if (subset === 'latin')
      return fontUrl
    if (!latinRangeUrl) {
      const rangeMatch = body.match(/unicode-range:\s*([^;]+)/i)
      if (rangeMatch && unicodeRangeCoversBasicLatin(rangeMatch[1]!))
        latinRangeUrl = fontUrl
    }
    if (!firstUrl)
      firstUrl = fontUrl
  }
  if (latinRangeUrl)
    return latinRangeUrl
  if (firstUrl)
    return firstUrl
  const fallback = css.match(/src:\s*url\(([^)]+)\)\s*format\(['"](?:truetype|opentype|woff)['"]\)/i)
  return fallback
    ? fallback[1]!.replace(/['"]/g, '').trim()
    : null
}

function writeFileAtomic(filePath: string, data: Uint8Array): void {
  const tmpPath = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`
  try {
    fs.writeFileSync(tmpPath, data)
    fs.renameSync(tmpPath, filePath)
  }
  catch (err) {
    try {
      fs.unlinkSync(tmpPath)
    }
    catch {}
    throw err
  }
}

// ---------------------------------------------------------------------------
// Google Fonts build-time fetcher (cached on disk, workers-og compatible)
// ---------------------------------------------------------------------------

export async function loadGoogleFont({
  family,
  weight = 400,
  text,
  cacheDir = 'node_modules/.cache/cf-og/fonts',
}: LoadGoogleFontOptions): Promise<Buffer> {
  const key = crypto
    .createHash('sha256')
    .update(`${family}:${weight}:${text ?? ''}`)
    .digest('hex')
    .slice(0, 16)
  const safeName = family.toLowerCase().replace(/[^a-z0-9]+/g, '-')
  const cachePath = path.join(cacheDir, `${safeName}-${weight}-${key}.font`)

  if (fs.existsSync(cachePath)) {
    return fs.readFileSync(cachePath)
  }

  const url = new URL('https://fonts.googleapis.com/css2')
  url.searchParams.set('family', `${family}:wght@${weight}`)
  if (text)
    url.searchParams.set('text', text)

  const cssRes = await fetch(url, {
    signal: AbortSignal.timeout(15_000),
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Macintosh; U; Intel Mac OS X 10_6_8; de-at) AppleWebKit/533.21.1 (KHTML, like Gecko) Version/5.0.5 Safari/533.21.1',
    },
  })
  if (!cssRes.ok) {
    throw new Error(`Google Fonts CSS request failed (${cssRes.status}) for ${family} ${weight}`)
  }
  const css = await cssRes.text()
  const fontUrl = pickGoogleFontUrl(css)
  if (!fontUrl) {
    throw new Error(`Could not find ttf/otf/woff URL in Google Fonts response for ${family} ${weight}`)
  }
  const fontRes = await fetch(fontUrl, {
    signal: AbortSignal.timeout(15_000),
  })
  if (!fontRes.ok) {
    throw new Error(`Google Fonts binary download failed (${fontRes.status}) from ${fontUrl}`)
  }
  const bytes = Buffer.from(await fontRes.arrayBuffer())
  fs.mkdirSync(cacheDir, { recursive: true })
  writeFileAtomic(cachePath, bytes)
  return bytes
}
