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
let initPromise: Promise<ResvgModule['Resvg']> | null = null

export async function ensureResvg(): Promise<ResvgModule['Resvg']> {
  if (ResvgCtor)
    return ResvgCtor
  if (!initPromise) {
    initPromise = (async () => {
      let mod: ResvgModule
      let wasmBytes: Buffer
      try {
        mod = require('@resvg/resvg-wasm') as ResvgModule
        const wasmPath = path.join(
          path.dirname(require.resolve('@resvg/resvg-wasm')),
          'index_bg.wasm',
        )
        wasmBytes = fs.readFileSync(wasmPath)
      }
      catch (err) {
        throw new Error(
          `cf-og/build requires "@resvg/resvg-wasm" (including index_bg.wasm) to rasterize backgrounds, glyphs, and SVG sprites. Install it with: pnpm add -D @resvg/resvg-wasm`,
          { cause: err },
        )
      }
      await mod.initWasm(wasmBytes)
      ResvgCtor = mod.Resvg
      return ResvgCtor
    })().catch((err) => {
      initPromise = null
      throw err
    })
  }
  return initPromise
}
