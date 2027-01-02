import type { AtlasFontInfo, CompileHtmlRuntimeOptions, CompileHtmlRuntimeResult, OgInput, OgVNode, OgVNodeChild, OgVNodeType, RgbaImageInput, RuntimeIRMeta, SlotValue } from './ir-compiler.js'
// cf-og v2 runtime (Cloudflare Workers, Node, Bun compatible — zero Node built-ins)
import {
  compileHtmlToRuntimeIR,
  compileVNodeToRuntimeIR,
} from './ir-compiler.js'

export { compileHtmlToRuntimeIR }
export type {
  AtlasFontInfo,
  CompileHtmlRuntimeOptions,
  CompileHtmlRuntimeResult,
  OgInput,
  OgVNode,
  OgVNodeChild,
  OgVNodeType,
  RgbaImageInput,
  RuntimeIRMeta,
  SlotValue,
}

export interface CfOgMeta {
  version: number
  colorMode: 'rgb'
  bandHeight: number
  fontSlots: number
  fonts: AtlasFontInfo[]
  sprites: Record<string, number>
  width?: number
  height?: number
  bandCount?: number
  filterMode?: 'none' | 'sub'
  templateDeflateBytes?: number
}

export interface HtmlRenderResult {
  png: Uint8Array<ArrayBuffer>
  cold: boolean
  nodeCount: number
  irBytes: number
  initMs: number
  compileMs: number
  renderMs: number
  warnings?: string[]
}

export interface HtmlRendererConfig {
  wasm: WebAssembly.Module
  atlas: Uint8Array | ArrayBuffer
  template?: Uint8Array | ArrayBuffer | null
  meta: Partial<CfOgMeta>
  maxWidth?: number
  maxHeight?: number
  bandHeight?: number
  maxNodes?: number
  maxSlots?: number
  maxManifestBytes?: number
  maxPayloadBytes?: number
  onWarning?: (message: string) => void
}

export interface HtmlRenderOptions {
  width?: number
  height?: number
  debug?: boolean
  debugColor?: string
  values?: Record<string, SlotValue>
  useTemplate?: boolean
  onWarning?: (message: string) => void
}

export interface HtmlOgRenderer {
  memoryBytes: () => number
  render: (input: OgInput, options?: HtmlRenderOptions) => HtmlRenderResult
}

export interface HtmlImageResponseOptions {
  status?: number
  statusText?: string
  headers?: HeadersInit
  width?: number
  height?: number
  debug?: boolean
  debugColor?: string
  values?: Record<string, SlotValue>
  useTemplate?: boolean
  renderer?: HtmlOgRenderer
  wasm?: WebAssembly.Module
  atlas?: Uint8Array | ArrayBuffer
  template?: Uint8Array | ArrayBuffer | null
  meta?: HtmlRendererConfig['meta']
  maxWidth?: number
  maxHeight?: number
  timingHeaders?: boolean
  onWarning?: (message: string) => void
}

interface BloodOgWasmExports {
  memory: WebAssembly.Memory
  __wasm_call_ctors?: () => void
  blood_alloc: (bytes: number, align: number) => number
  og_init_crc_table: (crcPtr: number, crcLen: number) => void
  og_render: (
    rawPtr: number,
    rawLen: number,
    tplPtr: number,
    tplLen: number,
    atlasPtr: number,
    atlasLen: number,
    manifestPtr: number,
    manifestLen: number,
    payloadPtr: number,
    payloadLen: number,
    outPtr: number,
    outCap: number,
    crcPtr: number,
    crcLen: number,
    hashPtr: number,
    hashLen: number,
    scratchPtr: number,
    scratchLen: number,
    bandBufPtr: number,
    bandBufLen: number,
  ) => number
}

const DEFAULT_PAYLOAD_CAP = 256 * 1024
const DEFAULT_MANIFEST_CAP = 16 * 1024
const INITIAL_OUT_CAP = 256 * 1024
const OUT_CAP_EXTRA = 64 * 1024
const OUT_OVERFLOW = 0xFFFFFFFF
const CRC_TABLE_U32 = 256
const HASH_U32 = 8192
const MAX_RENDERERS_PER_ATLAS = 8
const MAX_EMITTED_WARNINGS = 64

function toUint8Array(input: Uint8Array | ArrayBuffer | ArrayBufferView): Uint8Array {
  if (input instanceof Uint8Array)
    return input
  if (input instanceof ArrayBuffer)
    return new Uint8Array(input)
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
  }
  throw new TypeError('Expected Uint8Array, ArrayBuffer, or TypedArray')
}

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now()
}

interface CachedHtmlRendererEntry {
  wasm: WebAssembly.Module
  template: Uint8Array | ArrayBuffer | null
  meta: HtmlRendererConfig['meta']
  metaWidth: number | undefined
  metaHeight: number | undefined
  bandHeight: number | undefined
  maxWidth: number | undefined
  maxHeight: number | undefined
  renderer: HtmlOgRenderer
}

const htmlRendererCache = new WeakMap<object, CachedHtmlRendererEntry[]>()

/**
 * Create a reusable dynamic HTML/CSS -> Mini-Flex IR renderer.
 * Accepts arbitrary per-request HTML strings and dynamic `width`/`height`
 * (up to `maxWidth x maxHeight`). Allocates a 256 KB output buffer up front
 * and only grows once to the worst-case cap if a rendered PNG overflows it.
 *
 * When `template` (`template.bin`) is supplied and request dimensions match
 * `meta.width x meta.height`, rendering automatically uses the pre-compressed
 * dirty-band fast path unless `useTemplate: false` is passed.
 */
export function createHtmlRenderer(config: HtmlRendererConfig): HtmlOgRenderer {
  const initStart = nowMs()
  const wasmModule = config.wasm
  const atlasBytes = toUint8Array(config.atlas)
  const templateBytes = config.template
    ? toUint8Array(config.template)
    : null
  const meta = config.meta

  const maxWidth = config.maxWidth ?? meta?.width ?? 1200
  const maxHeight = config.maxHeight ?? meta?.height ?? 630
  const bandHeight = config.bandHeight ?? meta?.bandHeight ?? 16
  if (!Number.isFinite(maxWidth) || !Number.isFinite(maxHeight) || maxWidth <= 0 || maxHeight <= 0) {
    throw new Error(
      `cf-og: maxWidth/maxHeight must be positive finite numbers (got ${maxWidth}x${maxHeight})`,
    )
  }
  if (!Number.isFinite(bandHeight) || bandHeight <= 0) {
    throw new Error(
      `cf-og: bandHeight must be a positive finite number (got ${bandHeight})`,
    )
  }
  let allocBandHeight = bandHeight
  let maxBandCount = Math.ceil(maxHeight / bandHeight)
  if (templateBytes && templateBytes.length >= 32) {
    const tdv = new DataView(templateBytes.buffer, templateBytes.byteOffset, templateBytes.byteLength)
    if (tdv.getUint32(0, true) === 0x54474F42) {
      const tplBandHeight = tdv.getUint16(12, true)
      const tplBandCount = tdv.getUint16(14, true)
      if (tplBandHeight > allocBandHeight)
        allocBandHeight = tplBandHeight
      if (tplBandCount > maxBandCount)
        maxBandCount = tplBandCount
    }
  }
  const maxNodes = config.maxNodes ?? 128
  const maxSlots = config.maxSlots ?? 64
  const maxManifestBytes = config.maxManifestBytes ?? DEFAULT_MANIFEST_CAP
  const maxPayloadBytes = config.maxPayloadBytes ?? DEFAULT_PAYLOAD_CAP

  const maxRowBytes = maxWidth * 3
  const maxRowStride = maxRowBytes + 1
  const rawLen = maxHeight * maxRowBytes
  const bandBufLen = allocBandHeight * maxRowStride
  const worstCaseBandOut = bandBufLen + ((bandBufLen + 7) >> 3) + 16
  const maxOutCap = Math.max(
    Math.ceil(rawLen * 1.16),
    maxBandCount * worstCaseBandOut,
  ) + OUT_CAP_EXTRA
  let outCap = Math.min(maxOutCap, INITIAL_OUT_CAP)
  const scratchU32 = Math.max(128, maxNodes * 13 + maxBandCount + maxSlots * 3)

  const instance = new WebAssembly.Instance(wasmModule, {})
  const e = instance.exports as unknown as BloodOgWasmExports
  if (typeof e.__wasm_call_ctors === 'function')
    e.__wasm_call_ctors()

  const alloc = (bytes: number): number => {
    const ptr = e.blood_alloc(Math.max(16, bytes), 16) >>> 0
    if (ptr === 0)
      throw new Error(`blood_alloc(${bytes}) failed`)
    return ptr
  }

  const rawPtr = alloc(rawLen)
  const tplLen = templateBytes ? templateBytes.length : 0
  const tplPtr = alloc(tplLen)
  const atlasPtr = alloc(atlasBytes.length)
  const manifestPtr = alloc(maxManifestBytes)
  const payloadPtr = alloc(maxPayloadBytes)
  const crcPtr = alloc(CRC_TABLE_U32 * 4)
  const hashPtr = alloc(HASH_U32 * 4)
  const scratchPtr = alloc(scratchU32 * 4)
  const bandBufPtr = alloc(bandBufLen)
  let outPtr = alloc(outCap)

  if (templateBytes) {
    new Uint8Array(e.memory.buffer, tplPtr, templateBytes.length).set(templateBytes)
  }
  new Uint8Array(e.memory.buffer, atlasPtr, atlasBytes.length).set(atlasBytes)
  e.og_init_crc_table(crcPtr, CRC_TABLE_U32)
  const initMs = nowMs() - initStart

  let coldFlag = true
  const emittedWarnings = new Set<string>()
  let warningsSuppressed = false
  const handleWarning = (msg: string, callHandler?: (message: string) => void): void => {
    if (callHandler) {
      callHandler(msg)
      return
    }
    if (config.onWarning) {
      config.onWarning(msg)
      return
    }
    if (emittedWarnings.has(msg) || warningsSuppressed) {
      return
    }
    if (emittedWarnings.size >= MAX_EMITTED_WARNINGS) {
      warningsSuppressed = true
      console.warn(
        `cf-og: reached ${MAX_EMITTED_WARNINGS} unique warnings; suppressing further console warnings.`,
      )
      return
    }
    emittedWarnings.add(msg)
    console.warn(msg)
  }

  return {
    memoryBytes(): number {
      return e.memory.buffer.byteLength
    },
    render(input: OgInput, renderOpts: HtmlRenderOptions = {}): HtmlRenderResult {
      const wasCold = coldFlag

      const width = renderOpts.width ?? meta?.width ?? maxWidth
      const height = renderOpts.height ?? meta?.height ?? maxHeight
      if (
        !Number.isFinite(width)
        || !Number.isFinite(height)
        || width <= 0
        || height <= 0
        || width > maxWidth
        || height > maxHeight
      ) {
        throw new Error(
          `cf-og: dimensions ${width}x${height} exceed renderer max ${maxWidth}x${maxHeight}`,
        )
      }

      const useTemplate = Boolean(
        templateBytes
        && renderOpts.useTemplate !== false
        && width === meta?.width
        && height === meta?.height,
      )

      const compileStart = nowMs()
      const compileOpts: CompileHtmlRuntimeOptions = {
        meta,
        width,
        height,
        bandHeight,
        debugColor: renderOpts.debugColor ?? '#38bdf8',
        solidBg: !useTemplate,
        debug: Boolean(renderOpts.debug),
        values: renderOpts.values ?? {},
        onWarning: msg => handleWarning(msg, renderOpts.onWarning),
      }
      const compiled = typeof input === 'string'
        ? compileHtmlToRuntimeIR(input, compileOpts)
        : compileVNodeToRuntimeIR(input, compileOpts)
      const compileMs = nowMs() - compileStart

      if (compiled.nodeCount > maxNodes) {
        throw new Error(
          `cf-og: HTML node count (${compiled.nodeCount}) exceeds maxNodes (${maxNodes})`,
        )
      }
      if (compiled.slotCount > maxSlots) {
        throw new Error(
          `cf-og: HTML slot count (${compiled.slotCount}) exceeds maxSlots (${maxSlots})`,
        )
      }
      if (compiled.manifest.length > maxManifestBytes) {
        throw new Error(
          `cf-og: IR manifest (${compiled.manifest.length} B) exceeds maxManifestBytes (${maxManifestBytes} B)`,
        )
      }
      if (compiled.payload.length > maxPayloadBytes) {
        throw new Error(
          `cf-og: payload (${compiled.payload.length} B) exceeds maxPayloadBytes (${maxPayloadBytes} B)`,
        )
      }

      const renderStart = nowMs()
      new Uint8Array(e.memory.buffer, manifestPtr, compiled.manifest.length).set(compiled.manifest)
      new Uint8Array(e.memory.buffer, payloadPtr, compiled.payload.length).set(compiled.payload)

      const runRender = (): number => e.og_render(
        rawPtr,
        rawLen,
        tplPtr,
        useTemplate ? tplLen : 0,
        atlasPtr,
        atlasBytes.length,
        manifestPtr,
        compiled.manifest.length,
        payloadPtr,
        compiled.payload.length,
        outPtr,
        outCap,
        crcPtr,
        CRC_TABLE_U32,
        hashPtr,
        HASH_U32,
        scratchPtr,
        scratchU32,
        bandBufPtr,
        bandBufLen,
      ) >>> 0

      let len = runRender()
      if (len === OUT_OVERFLOW && outCap < maxOutCap) {
        outCap = maxOutCap
        outPtr = alloc(outCap)
        len = runRender()
      }

      if (len === 0) {
        throw new Error('cf-og: dynamic HTML og_render returned 0')
      }
      if (len === OUT_OVERFLOW) {
        throw new Error(`cf-og: rendered PNG exceeded max output buffer (${outCap} B)`)
      }

      const png = new Uint8Array(e.memory.buffer, outPtr, len).slice()
      const renderMs = nowMs() - renderStart
      coldFlag = false
      return {
        png,
        cold: wasCold,
        nodeCount: compiled.nodeCount,
        irBytes: compiled.manifest.length,
        initMs,
        compileMs,
        renderMs,
        warnings: compiled.warnings,
      }
    },
  }
}

function getCachedHtmlRenderer(options: HtmlImageResponseOptions): HtmlOgRenderer {
  if (!options.wasm || !options.atlas || !options.meta) {
    throw new Error(
      'cf-og: ImageResponse requires `wasm`, `atlas`, and `meta` when `renderer` is omitted',
    )
  }
  const key = options.atlas as object
  const template = options.template ?? null
  const meta = options.meta
  let entries = htmlRendererCache.get(key)
  if (!entries) {
    entries = []
    htmlRendererCache.set(key, entries)
  }
  const hitIdx = entries.findIndex(entry =>
    entry.wasm === options.wasm
    && entry.template === template
    && entry.meta === meta
    && entry.metaWidth === meta.width
    && entry.metaHeight === meta.height
    && entry.bandHeight === meta.bandHeight
    && entry.maxWidth === options.maxWidth
    && entry.maxHeight === options.maxHeight)
  if (hitIdx !== -1) {
    const hit = entries[hitIdx]!
    if (hitIdx !== entries.length - 1) {
      entries.splice(hitIdx, 1)
      entries.push(hit)
    }
    return hit.renderer
  }
  const renderer = createHtmlRenderer({
    wasm: options.wasm,
    atlas: options.atlas,
    template,
    meta,
    maxWidth: options.maxWidth,
    maxHeight: options.maxHeight,
  })
  if (entries.length >= MAX_RENDERERS_PER_ATLAS) {
    entries.shift()
  }
  entries.push({
    wasm: options.wasm,
    template,
    meta,
    metaWidth: meta.width,
    metaHeight: meta.height,
    bandHeight: meta.bandHeight,
    maxWidth: options.maxWidth,
    maxHeight: options.maxHeight,
    renderer,
  })
  return renderer
}

/**
 * Drop-in Response subclass for dynamic HTML or JSX Open Graph rendering:
 *   `new ImageResponse(htmlOrJsx, options)`
 */
export class ImageResponse extends Response {
  constructor(input: OgInput, options: HtmlImageResponseOptions = {}) {
    const renderer = options.renderer ?? getCachedHtmlRenderer(options)
    const res = renderer.render(input, {
      width: options.width,
      height: options.height,
      debug: options.debug,
      debugColor: options.debugColor,
      values: options.values,
      useTemplate: options.useTemplate,
      onWarning: options.onWarning,
    })

    const headers = new Headers(options.headers)
    if (!headers.has('content-type')) {
      headers.set('content-type', 'image/png')
    }
    if (!headers.has('cache-control')) {
      headers.set(
        'cache-control',
        options.debug
          ? 'no-cache, no-store'
          : 'public, immutable, no-transform, max-age=31536000',
      )
    }
    if (options.timingHeaders) {
      headers.set('x-cf-og-cold', res.cold ? '1' : '0')
      headers.set('x-cf-og-bytes', String(res.png.length))
      headers.set('x-cf-og-nodes', String(res.nodeCount))
      headers.set('x-cf-og-ir-bytes', String(res.irBytes))
      if (res.cold) {
        headers.set('x-cf-og-init-ms', res.initMs.toFixed(2))
      }
      headers.set('x-cf-og-compile-ms', res.compileMs.toFixed(2))
      headers.set('x-cf-og-render-ms', res.renderMs.toFixed(2))
      const serverTiming = [
        ...(res.cold
          ? [`init;dur=${res.initMs.toFixed(2)}`]
          : []),
        `compile;dur=${res.compileMs.toFixed(2)}`,
        `render;dur=${res.renderMs.toFixed(2)}`,
      ].join(', ')
      headers.append('server-timing', serverTiming)
    }

    super(res.png, {
      status: options.status ?? 200,
      statusText: options.statusText,
      headers,
    })
  }
}
