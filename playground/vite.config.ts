import type { Buffer } from 'node:buffer'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { cloudflare } from '@cloudflare/vite-plugin'
import { cfOg } from 'cf-og/vite'
import { defineConfig } from 'vite'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const fontsDir = path.resolve(__dirname, '../assets/fonts')

const backgroundSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <defs>
    <radialGradient id="glow" cx="50%" cy="-10%" r="65%" gradientUnits="objectBoundingBox">
      <stop offset="0%" stop-color="#c8431a" stop-opacity="0.16"/>
      <stop offset="100%" stop-color="#f7f4ee" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="accentBar" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#c8431a"/>
      <stop offset="100%" stop-color="#e87e3a"/>
    </linearGradient>
    <filter id="cardShadow" x="-10%" y="-10%" width="120%" height="125%">
      <feDropShadow dx="0" dy="12" stdDeviation="16" flood-color="#181615" flood-opacity="0.06"/>
    </filter>
  </defs>
  <rect width="1200" height="630" fill="#f7f4ee"/>
  <rect width="1200" height="630" fill="url(#glow)"/>
  <rect x="60" y="46" width="1080" height="538" rx="16" ry="16"
        fill="#fffdf9" stroke="#ded7ca" stroke-width="1.5" filter="url(#cardShadow)"/>
  <rect x="60" y="46" width="1080" height="6" rx="3" fill="url(#accentBar)"/>
  <rect x="108" y="86" width="44" height="44" rx="10" ry="10" fill="#c8431a"/>
  <text x="130" y="117" text-anchor="middle"
        font-family="Newsreader" font-size="24" font-weight="600" fill="#fffdf9">r/</text>
  <text x="166" y="117"
        font-family="Newsreader" font-size="26" font-weight="600" letter-spacing="-0.26" fill="#181615">Indian Subreddits</text>
  <line x1="108" y1="491" x2="1092" y2="491" stroke="#eae4d9" stroke-width="1.5"/>
</svg>`

const VERIFIED_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">
  <circle cx="12" cy="12" r="11" fill="#c8431a"/>
  <path d="M7 12.5l3.2 3.2L17 9" fill="none" stroke="#fffdf9" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`

const SPARK_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">
  <path d="M12 2l2.6 6.4L21 11l-6.4 2.6L12 20l-2.6-6.4L3 11l6.4-2.6z" fill="#2563eb"/>
</svg>`

const fallbackFonts: Buffer[] = []
const dejavuPath = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'
if (fs.existsSync(dejavuPath))
  fallbackFonts.push(fs.readFileSync(dejavuPath))

export default defineConfig({
  plugins: [
    cfOg({
      maxWidth: 1200,
      maxHeight: 630,
      background: backgroundSvg,
      fonts: {
        newsreader: fs.readFileSync(path.join(fontsDir, 'newsreader-latin-600-normal.woff')),
        jakarta: fs.readFileSync(path.join(fontsDir, 'plus-jakarta-sans-latin-400-normal.woff')),
        mono: fs.readFileSync(path.join(fontsDir, 'ibm-plex-mono-latin-500-normal.woff')),
      },
      fallbackFonts,
      fontSlots: {
        title60: {
          font: 'newsreader',
          size: 60,
          weight: 600,
          lineHeight: 66,
          letterSpacing: -0.02,
        },
        title52: {
          font: 'newsreader',
          size: 52,
          weight: 600,
          lineHeight: 58,
          letterSpacing: -0.02,
        },
        title44: {
          font: 'newsreader',
          size: 44,
          weight: 600,
          lineHeight: 50,
          letterSpacing: -0.02,
        },
        desc25: {
          font: 'jakarta',
          size: 25,
          weight: 400,
          lineHeight: 36,
          letterSpacing: 0,
        },
        mono15: {
          font: 'mono',
          size: 15,
          weight: 500,
          lineHeight: 20,
          letterSpacing: 0,
        },
        mono16: {
          font: 'mono',
          size: 16,
          weight: 500,
          lineHeight: 22,
          letterSpacing: 0,
        },
        mono17: {
          font: 'mono',
          size: 17,
          weight: 500,
          lineHeight: 22,
          letterSpacing: 0.02,
        },
      },
      sprites: {
        verified: { svg: VERIFIED_SVG, width: 24 },
        spark: { svg: SPARK_SVG, width: 24 },
      },
    }),
    cloudflare(),
  ],
})
