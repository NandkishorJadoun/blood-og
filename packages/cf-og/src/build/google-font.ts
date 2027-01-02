import { Buffer } from 'node:buffer'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

export interface LoadGoogleFontOptions {
  family: string
  weight?: number
  text?: string
  cacheDir?: string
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
  const match = css.match(/src:\s*url\(([^)]+)\)\s*format\(['"](?:truetype|opentype|woff)['"]\)/i)
  if (!match) {
    throw new Error(`Could not find ttf/otf/woff URL in Google Fonts response for ${family} ${weight}`)
  }
  const fontUrl = match[1]!.replace(/['"]/g, '')
  const fontRes = await fetch(fontUrl, {
    signal: AbortSignal.timeout(15_000),
  })
  if (!fontRes.ok) {
    throw new Error(`Google Fonts binary download failed (${fontRes.status}) from ${fontUrl}`)
  }
  const bytes = Buffer.from(await fontRes.arrayBuffer())
  fs.mkdirSync(cacheDir, { recursive: true })
  fs.writeFileSync(cachePath, bytes)
  return bytes
}
