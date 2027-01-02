import type { FontSlotSpec, SpriteInput } from './build.js'
import type { CfOgMeta } from './index.js'
import { Buffer } from 'node:buffer'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import {
  buildBackgroundTemplate,
  buildFontAtlas,

} from './build.js'

export type FontInput = string | Uint8Array | ArrayBuffer

export interface FontFamilyConfig {
  /** Font file path or raw TTF/OTF/WOFF bytes. */
  src: FontInput
  /** Font weight baked for this family's slots (default: 400). */
  weight?: number
  /** Pixel sizes to pre-rasterize into `atlas.bin` (defaults to `DEFAULT_FONT_SIZES`). */
  sizes?: number[]
  /** Optional explicit line-height in px, or a function mapping size -> lineHeight. */
  lineHeight?: number | ((size: number) => number)
  /** Optional tracking in ems (default: 0). */
  letterSpacing?: number
}

export type FontEntry = FontInput | FontFamilyConfig
export type BackgroundInput = string | Uint8Array | ArrayBuffer

export const DEFAULT_VIRTUAL_MODULE_ID = 'virtual:cf-og'
export const DEFAULT_WASM_MODULE = 'cf-og/wasm'
export const DEFAULT_CACHE_DIR = 'node_modules/.cache/cf-og/vite'
export const DEFAULT_FONT_SIZES = [16, 20, 24, 32, 44, 60] as const
export const DEFAULT_FONT_FAMILY = 'serif'
export const DEFAULT_FONT_PATH = fileURLToPath(
  new URL('../assets/bitter-latin-600-normal.woff', import.meta.url),
)

export interface CfOgPluginOptions {
  /**
   * Optional font map for dynamic HTML/CSS rendering: family name -> file path, raw font bytes,
   * or a compact `{ src, weight?, sizes?, lineHeight?, letterSpacing? }` shorthand.
   * When omitted or empty, falls back to the bundled Bitter 600 Latin WOFF under `"serif"`.
   * When provided, the default font is not included.
   */
  fonts?: Record<string, FontEntry>
  /**
   * Optional static SVG background (file path, raw SVG string, or UTF-8 SVG bytes)
   * pre-rasterized and pre-deflated into `template.bin` for the dirty-band fast path.
   */
  background?: BackgroundInput
  /** Optional fallback font file paths or raw bytes (e.g. for ₹, accented Latin). */
  fallbackFonts?: FontInput[]
  /** Optional pre-baked SVG or RGBA sprites for atlas.bin. */
  sprites?: Record<string, SpriteInput>
  /** Optional custom Unicode codepoints list. */
  codepoints?: number[]
  /** Glyph alpha precision in atlas.bin (default: 8). */
  alphaBits?: 4 | 8
  /** Band height for dirty-band DEFLATE (default: 16). */
  bandHeight?: number
  /** Max canvas width pre-allocated for the HtmlOgRenderer (default: 1200). */
  maxWidth?: number
  /** Max canvas height pre-allocated for the HtmlOgRenderer (default: 630). */
  maxHeight?: number
  /** Virtual module specifier exposed to app code (default: "virtual:cf-og"). */
  virtualModuleId?: string
  /** Module specifier used to import the Blood Wasm binary (default: "cf-og/wasm"). */
  wasmModule?: string
  /** Cache directory for content-hashed binary assets (default: "node_modules/.cache/cf-og/vite"). */
  cacheDir?: string
}

export interface PreparedCfOgAssets {
  hash: string
  cacheDir: string
  cacheHit: boolean
  atlasPath: string
  metaPath: string
  templatePath?: string
  meta: CfOgMeta
  maxWidth: number
  maxHeight: number
  watchFiles: string[]
}

export interface ViteHotUpdateContext {
  file: string
  server: {
    moduleGraph: {
      getModuleById: (id: string) => unknown
      invalidateModule: (mod: never) => void
    }
  }
}

/**
 * Minimal structural subset of a Vite 5/6/7/8 plugin so `cf-og/vite` has
 * zero runtime or peer dependency on `vite`.
 */
export interface VitePluginLike {
  name: string
  configResolved?: (config: { root: string }) => void
  buildStart?: (this: { addWatchFile?: (id: string) => void }) => Promise<void> | void
  resolveId?: (id: string) => string | null | undefined
  load?: (
    this: {
      resolve?: (source: string) => Promise<{ id: string } | null>
      addWatchFile?: (id: string) => void
    },
    id: string,
  ) => Promise<string | null | undefined> | string | null | undefined
  handleHotUpdate?: (ctx: ViteHotUpdateContext) => Promise<unknown[] | void> | unknown[] | void
}

const textDecoder = new TextDecoder()
const textEncoder = new TextEncoder()

const CF_OG_VERSION: string = (() => {
  try {
    const pkg = JSON.parse(
      fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
    ) as { version?: unknown }
    return typeof pkg.version === 'string' && pkg.version
      ? pkg.version
      : 'unknown'
  }
  catch {
    return 'unknown'
  }
})()

function writeFileAtomic(filePath: string, data: Uint8Array | string): void {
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

function hashLenPrefixedBytes(hash: crypto.Hash, bytes: Uint8Array): void {
  const lenBuf = Buffer.allocUnsafe(4)
  lenBuf.writeUInt32LE(bytes.byteLength >>> 0, 0)
  hash.update(lenBuf)
  hash.update(bytes)
}

function hashLenPrefixedString(hash: crypto.Hash, str: string): void {
  hashLenPrefixedBytes(hash, textEncoder.encode(str))
}

function hashU32(hash: crypto.Hash, n: number): void {
  const buf = Buffer.allocUnsafe(4)
  buf.writeUInt32LE(n >>> 0, 0)
  hash.update(buf)
}

function toBytes(input: Uint8Array | ArrayBuffer): Uint8Array {
  return input instanceof Uint8Array
    ? input
    : new Uint8Array(input)
}

function resolveFontInput(
  input: FontInput,
  rootDir: string,
  watchFiles: Set<string>,
): Uint8Array {
  if (typeof input === 'string') {
    const abs = path.resolve(rootDir, input)
    watchFiles.add(abs)
    return new Uint8Array(fs.readFileSync(abs))
  }
  return toBytes(input)
}

function resolveBackgroundInput(
  input: BackgroundInput,
  rootDir: string,
  watchFiles: Set<string>,
): { svg: string, bytes: Uint8Array } {
  if (typeof input === 'string') {
    if (input.trimStart().startsWith('<')) {
      return {
        svg: input,
        bytes: textEncoder.encode(input),
      }
    }
    const abs = path.resolve(rootDir, input)
    watchFiles.add(abs)
    const bytes = new Uint8Array(fs.readFileSync(abs))
    return {
      svg: textDecoder.decode(bytes),
      bytes,
    }
  }
  const bytes = toBytes(input)
  return {
    svg: textDecoder.decode(bytes),
    bytes,
  }
}

function updateHashValue(hash: crypto.Hash, value: unknown): void {
  if (value === null) {
    hash.update('N')
    return
  }
  if (value === undefined) {
    hash.update('U')
    return
  }
  if (typeof value === 'boolean') {
    hash.update(value ? 'T' : 'F')
    return
  }
  if (typeof value === 'number') {
    hash.update('D')
    hashLenPrefixedString(hash, Object.is(value, -0)
      ? '-0'
      : String(value))
    return
  }
  if (typeof value === 'bigint') {
    hash.update('I')
    hashLenPrefixedString(hash, value.toString())
    return
  }
  if (typeof value === 'string') {
    hash.update('S')
    hashLenPrefixedString(hash, value)
    return
  }
  if (value instanceof Uint8Array) {
    hash.update('B')
    hashLenPrefixedBytes(hash, value)
    return
  }
  if (value instanceof ArrayBuffer) {
    hash.update('B')
    hashLenPrefixedBytes(hash, new Uint8Array(value))
    return
  }
  if (Array.isArray(value)) {
    hash.update('A')
    hashU32(hash, value.length)
    for (const item of value) {
      updateHashValue(hash, item)
    }
    return
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
      a.localeCompare(b))
    hash.update('O')
    hashU32(hash, entries.length)
    for (const [k, v] of entries) {
      hashLenPrefixedString(hash, k)
      updateHashValue(hash, v)
    }
    return
  }
  hash.update('X')
  hashLenPrefixedString(hash, String(value))
}

function isFontFamilyConfig(entry: FontEntry): entry is FontFamilyConfig {
  return (
    typeof entry === 'object'
    && entry !== null
    && !(entry instanceof Uint8Array)
    && !(entry instanceof ArrayBuffer)
    && 'src' in entry
  )
}

function buildFontSlotsFromFonts(
  fonts: Record<string, FontEntry> | undefined,
  fontNames: string[],
): Record<string, FontSlotSpec> {
  const slots: Record<string, FontSlotSpec> = {}
  for (const font of fontNames) {
    const entry = fonts?.[font]
    const cfg = entry && isFontFamilyConfig(entry)
      ? entry
      : undefined
    const sizes = cfg?.sizes ?? DEFAULT_FONT_SIZES
    const weight = cfg?.weight ?? 400
    const letterSpacing = cfg?.letterSpacing ?? 0
    for (const size of sizes) {
      const lineHeight = typeof cfg?.lineHeight === 'function'
        ? cfg.lineHeight(size)
        : (cfg?.lineHeight ?? Math.round(size * 1.25))
      slots[`${font}_${size}`] = {
        font,
        size,
        weight,
        lineHeight,
        ...(letterSpacing !== 0
          ? { letterSpacing }
          : {}),
      }
    }
  }
  return slots
}

function toPosixPath(p: string): string {
  return p.replace(/\\/g, '/')
}

/**
 * Prepare and content-hash `cf-og` binary assets (`atlas.bin`, `meta.json`, and
 * optional `template.bin` when `background` is set) into `options.cacheDir`.
 * Designed as a standalone helper so Rspack, esbuild, or other bundlers can reuse it.
 */
export async function prepareCfOgAssets(
  options: CfOgPluginOptions = {},
  rootDir: string = process.cwd(),
): Promise<PreparedCfOgAssets> {
  const cacheRoot = path.resolve(rootDir, options.cacheDir ?? DEFAULT_CACHE_DIR)
  const watchFiles = new Set<string>()
  const hash = crypto.createHash('sha256')
  hash.update(`cf-og-vite-v3:${CF_OG_VERSION}:`)

  const resolvedFonts: Record<string, Uint8Array> = {}
  if (options.fonts && Object.keys(options.fonts).length > 0) {
    for (const [name, entry] of Object.entries(options.fonts)) {
      const src = isFontFamilyConfig(entry)
        ? entry.src
        : entry
      resolvedFonts[name] = resolveFontInput(src, rootDir, watchFiles)
    }
  }
  else {
    resolvedFonts[DEFAULT_FONT_FAMILY] = new Uint8Array(fs.readFileSync(DEFAULT_FONT_PATH))
  }
  const resolvedFallbacks = (options.fallbackFonts ?? []).map(fb =>
    resolveFontInput(fb, rootDir, watchFiles))
  const resolvedBackground = options.background
    ? resolveBackgroundInput(options.background, rootDir, watchFiles)
    : null
  const fontSlots = buildFontSlotsFromFonts(options.fonts, Object.keys(resolvedFonts))
  const maxWidth = options.maxWidth ?? 1200
  const maxHeight = options.maxHeight ?? 630
  const alphaBits = options.alphaBits ?? 8
  const bandHeight = options.bandHeight ?? 16

  updateHashValue(hash, {
    fonts: resolvedFonts,
    fallbackFonts: resolvedFallbacks,
    background: resolvedBackground?.bytes ?? null,
    fontSlots,
    sprites: options.sprites ?? null,
    codepoints: options.codepoints ?? null,
    alphaBits,
    bandHeight,
    maxWidth,
    maxHeight,
  })

  const digest = hash.digest('hex').slice(0, 16)
  const outDir = path.join(cacheRoot, digest)
  const atlasPath = path.join(outDir, 'atlas.bin')
  const metaPath = path.join(outDir, 'meta.json')
  const templatePath = resolvedBackground
    ? path.join(outDir, 'template.bin')
    : undefined

  if (
    fs.existsSync(atlasPath)
    && fs.existsSync(metaPath)
    && (!templatePath || fs.existsSync(templatePath))
  ) {
    let cachedMeta: CfOgMeta | null = null
    try {
      const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as unknown
      if (
        parsed !== null
        && typeof parsed === 'object'
        && typeof (parsed as CfOgMeta).version === 'number'
        && Array.isArray((parsed as CfOgMeta).fonts)
      ) {
        cachedMeta = parsed as CfOgMeta
      }
    }
    catch {
      cachedMeta = null
    }
    if (cachedMeta) {
      return {
        hash: digest,
        cacheDir: outDir,
        cacheHit: true,
        atlasPath,
        metaPath,
        templatePath,
        meta: cachedMeta,
        maxWidth,
        maxHeight,
        watchFiles: [...watchFiles],
      }
    }
  }

  const { atlas, meta: atlasMeta } = await buildFontAtlas({
    fonts: resolvedFonts,
    fallbackFonts: resolvedFallbacks,
    fontSlots,
    sprites: options.sprites,
    codepoints: options.codepoints,
    alphaBits,
    bandHeight,
  })

  let meta: CfOgMeta = atlasMeta
  fs.mkdirSync(outDir, { recursive: true })

  if (resolvedBackground && templatePath) {
    const bg = await buildBackgroundTemplate({
      svg: resolvedBackground.svg,
      width: maxWidth,
      height: maxHeight,
      bandHeight,
      fonts: resolvedFonts,
      fallbackFonts: resolvedFallbacks,
    })
    writeFileAtomic(templatePath, bg.template)
    meta = {
      ...atlasMeta,
      width: bg.width,
      height: bg.height,
      bandHeight: bg.bandHeight,
      bandCount: bg.bandCount,
      filterMode: bg.filterMode,
      templateDeflateBytes: bg.templateDeflateBytes,
    }
  }

  writeFileAtomic(atlasPath, atlas)
  writeFileAtomic(metaPath, JSON.stringify(meta, null, 2))

  return {
    hash: digest,
    cacheDir: outDir,
    cacheHit: false,
    atlasPath,
    metaPath,
    templatePath,
    meta,
    maxWidth,
    maxHeight,
    watchFiles: [...watchFiles],
  }
}

/**
 * Generate the ESM source for the `virtual:cf-og` module.
 * Shared helper so Vite, Rspack, or other bundlers emit identical exports.
 */
export function generateVirtualModuleSource(
  assets: PreparedCfOgAssets,
  wasmModule: string = DEFAULT_WASM_MODULE,
): string {
  const atlasImport = JSON.stringify(toPosixPath(assets.atlasPath))
  const wasmImport = JSON.stringify(wasmModule)
  const metaLiteral = JSON.stringify(assets.meta, null, 2)
  const templateDeclLine = assets.templatePath
    ? `import template from ${JSON.stringify(toPosixPath(assets.templatePath))};\n`
    : 'const template = undefined;\n'
  const templateOptionLine = assets.templatePath ? '    template,\n' : ''

  return `import wasm from ${wasmImport};
${templateDeclLine}import atlas from ${atlasImport};
import {
  ImageResponse as BaseImageResponse,
  createHtmlRenderer,
} from "cf-og";

export const meta = ${metaLiteral};
export { wasm, template, atlas };

let _htmlRenderer;
function getHtmlRenderer() {
  return (_htmlRenderer ??= createHtmlRenderer({
    wasm,
    atlas,
${templateOptionLine}    meta,
    maxWidth: ${assets.maxWidth},
    maxHeight: ${assets.maxHeight},
  }));
}
export const renderer = {
  memoryBytes: () => getHtmlRenderer().memoryBytes(),
  render: (input, options) => getHtmlRenderer().render(input, options),
};

export class ImageResponse extends BaseImageResponse {
  constructor(input, options = {}) {
    super(input, { renderer: getHtmlRenderer(), ...options });
  }
}
`
}

/**
 * Vite plugin for `cf-og` (zero `vite` runtime dependency, Vite 5/6/7/8 compatible).
 * Builds & caches `atlas.bin` (and optional `template.bin` from `background`) and
 * exposes a pre-bound `virtual:cf-og` module.
 */
export function cfOg(options: CfOgPluginOptions = {}): VitePluginLike {
  const virtualId = options.virtualModuleId ?? DEFAULT_VIRTUAL_MODULE_ID
  const resolvedVirtualId = `\0${virtualId}`
  const wasmModule = options.wasmModule ?? DEFAULT_WASM_MODULE

  let rootDir = process.cwd()
  let assets: PreparedCfOgAssets | null = null
  let lastWatchFiles: string[] = []
  let pending: Promise<PreparedCfOgAssets> | null = null
  let buildGen = 0

  const ensureAssets = (forceRefresh = false): Promise<PreparedCfOgAssets> => {
    if (!forceRefresh && assets)
      return Promise.resolve(assets)
    if (!forceRefresh && pending)
      return pending
    const gen = ++buildGen
    const run = prepareCfOgAssets(options, rootDir).then(
      (res) => {
        if (gen === buildGen) {
          assets = res
          lastWatchFiles = res.watchFiles
          pending = null
        }
        return pending ?? assets ?? res
      },
      (err) => {
        if (gen === buildGen) {
          pending = null
        }
        throw err
      },
    )
    pending = run
    return run
  }

  const registerWatchFiles = (
    ctx: { addWatchFile?: (id: string) => void } | undefined,
    files: string[],
  ): void => {
    if (typeof ctx?.addWatchFile !== 'function')
      return
    for (const file of files) {
      ctx.addWatchFile(file)
    }
  }

  return {
    name: 'cf-og',
    configResolved(config) {
      rootDir = config.root
    },
    async buildStart() {
      const prepared = await ensureAssets()
      registerWatchFiles(this, prepared.watchFiles)
    },
    resolveId(id) {
      if (id === virtualId)
        return resolvedVirtualId
      return null
    },
    async load(id) {
      if (id !== resolvedVirtualId)
        return null
      const prepared = await ensureAssets()
      registerWatchFiles(this, prepared.watchFiles)
      let effectiveWasmModule = wasmModule
      if (!effectiveWasmModule.endsWith('.wasm') && typeof this?.resolve === 'function') {
        const resolved = await this.resolve(wasmModule)
        if (resolved?.id && resolved.id.endsWith('.wasm')) {
          effectiveWasmModule = toPosixPath(resolved.id)
        }
      }
      return generateVirtualModuleSource(prepared, effectiveWasmModule)
    },
    async handleHotUpdate(ctx) {
      const changed = path.resolve(ctx.file)
      if (!lastWatchFiles.includes(changed)) {
        return
      }
      await ensureAssets(true)
      const mod = ctx.server.moduleGraph.getModuleById(resolvedVirtualId)
      if (mod) {
        ctx.server.moduleGraph.invalidateModule(mod as never)
        return [mod]
      }
    },
  }
}
