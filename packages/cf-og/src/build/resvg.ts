import type { Buffer } from 'node:buffer'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

interface ResvgRendered {
  pixels: Uint8Array
  width: number
  height: number
}

export interface ResvgModule {
  Resvg: new (
    svg: string,
    opts?: {
      font?: { fontBuffers?: Buffer[], loadSystemFonts?: boolean }
      fitTo?: { mode: 'original' } | { mode: 'width', value: number }
    },
  ) => { render: () => ResvgRendered }
  initWasm: (wasm: Buffer) => Promise<void>
}

const require = createRequire(import.meta.url)
let ResvgCtor: ResvgModule['Resvg'] | null = null
let resvgReady = false

export async function ensureResvg(): Promise<ResvgModule['Resvg']> {
  if (resvgReady && ResvgCtor)
    return ResvgCtor
  let mod: ResvgModule
  try {
    mod = require('@resvg/resvg-wasm') as ResvgModule
  }
  catch (err) {
    throw new Error(
      `cf-og/build requires "@resvg/resvg-wasm" to rasterize static chrome, glyphs, and SVG sprites. Install it with: pnpm add -D @resvg/resvg-wasm`,
      { cause: err },
    )
  }
  const wasmPath = path.join(
    path.dirname(require.resolve('@resvg/resvg-wasm')),
    'index_bg.wasm',
  )
  await mod.initWasm(fs.readFileSync(wasmPath))
  ResvgCtor = mod.Resvg
  resvgReady = true
  return ResvgCtor
}
