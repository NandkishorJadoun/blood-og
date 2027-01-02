import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildFontAtlas } from '../src/build/atlas.js'
import {
  cfOg,
  DEFAULT_FONT_FAMILY,
  DEFAULT_FONT_SIZES,
  generateVirtualModuleSource,
  prepareCfOgAssets,
} from '../src/vite.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const monoFontPath = path.resolve(
  __dirname,
  '../../../assets/fonts/ibm-plex-mono-latin-500-normal.woff',
)
const tmpDirs: string[] = []

function makeTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-og-vite-test-'))
  tmpDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true })
  }
})

describe('cf-og/vite', () => {
  it('falls back to bundled Bitter 600 default font when fonts is omitted or empty', async () => {
    const root = makeTmpDir()
    const cacheDir = path.join(root, 'cache')

    const omitted = await prepareCfOgAssets({
      cacheDir,
      codepoints: [0x20, 0x41, 0x42],
    }, root)
    expect(omitted.cacheHit).toBe(false)
    expect(omitted.watchFiles).toHaveLength(0)
    expect(omitted.meta.fonts).toHaveLength(DEFAULT_FONT_SIZES.length)
    expect(omitted.meta.fonts?.every(f => f.font === DEFAULT_FONT_FAMILY)).toBe(true)
    expect(fs.existsSync(omitted.atlasPath)).toBe(true)
    expect(fs.statSync(omitted.atlasPath).size).toBeGreaterThan(0)

    const empty = await prepareCfOgAssets(
      {
        fonts: {},
        cacheDir,
        codepoints: [0x20, 0x41, 0x42],
      },
      root,
    )
    expect(empty.cacheHit).toBe(true)
    expect(empty.hash).toBe(omitted.hash)

    // Zero-arg cfOg() should work out of the box
    const plugin = cfOg()
    plugin.configResolved?.({ root })
    expect(plugin.resolveId?.('virtual:cf-og')).toBe('\0virtual:cf-og')
    const loaded = await plugin.load?.call({}, '\0virtual:cf-og')
    expect(loaded).toContain('import wasm from "cf-og/wasm";')
    expect(loaded).toContain(`"font": "${DEFAULT_FONT_FAMILY}"`)
    expect(loaded).toContain('export class ImageResponse extends BaseImageResponse')
  })

  it('resolves virtual:cf-og, builds atlas with default sizes, reuses cache, and omits template when background is absent', async () => {
    const root = makeTmpDir()
    const cacheDir = path.join(root, 'cache')
    const plugin = cfOg({
      fonts: { mono: monoFontPath },
      cacheDir,
    })

    plugin.configResolved?.({ root })
    expect(plugin.resolveId?.('virtual:cf-og')).toBe('\0virtual:cf-og')
    expect(plugin.resolveId?.('other-module')).toBeNull()

    const first = await prepareCfOgAssets(
      {
        fonts: { mono: monoFontPath },
        cacheDir,
        codepoints: [0x20, 0x41, 0x42],
      },
      root,
    )
    expect(first.cacheHit).toBe(false)
    expect(first.templatePath).toBeUndefined()
    expect(first.meta.fonts).toHaveLength(DEFAULT_FONT_SIZES.length)
    expect(first.meta.fonts?.map(f => f.size)).toEqual([...DEFAULT_FONT_SIZES])
    expect(first.meta.fonts?.every(f => f.font === 'mono')).toBe(true)
    expect(fs.existsSync(first.atlasPath)).toBe(true)
    expect(fs.existsSync(first.metaPath)).toBe(true)

    const second = await prepareCfOgAssets(
      {
        fonts: { mono: monoFontPath },
        cacheDir,
        codepoints: [0x20, 0x41, 0x42],
      },
      root,
    )
    expect(second.cacheHit).toBe(true)
    expect(second.hash).toBe(first.hash)

    const code = generateVirtualModuleSource(first)
    expect(code).toContain('import wasm from "cf-og/wasm";')
    expect(code).toContain('const template = undefined;')
    expect(code).toContain('export { wasm, template, atlas };')
    expect(code).toContain('export const renderer = {')
    expect(code).toContain('createHtmlRenderer(')
    expect(code).not.toMatch(/createHtmlRenderer\(\{[\s\S]*template,[\s\S]*\}\)/)
    expect(code).not.toContain('manifest')
    expect(code).not.toContain('compiled')
    expect(code).toContain('export class ImageResponse extends BaseImageResponse')

    // Verify plugin load() emits valid virtual module source
    const loaded = await plugin.load?.call({}, '\0virtual:cf-og')
    expect(loaded).toContain('import wasm from "cf-og/wasm";')
    expect(loaded).toContain('export const meta =')

    // Verify plugin load() rewrites non-.wasm specifiers when bundler resolves them to a .wasm file
    const loadedResolved = await plugin.load?.call(
      {
        resolve: async (src: string) =>
          src === 'cf-og/wasm'
            ? { id: '/abs/path/to/cf_og.wasm' }
            : null,
      },
      '\0virtual:cf-og',
    )
    expect(loadedResolved).toContain('import wasm from "/abs/path/to/cf_og.wasm";')
  })

  it('supports custom virtualModuleId and wasmModule', async () => {
    const root = makeTmpDir()
    const cacheDir = path.join(root, 'cache')

    const plugin = cfOg({
      virtualModuleId: 'virtual:my-og',
      wasmModule: './custom/cf_og.wasm',
      cacheDir,
      fonts: { mono: monoFontPath },
      codepoints: [0x20, 0x41, 0x42],
    })

    plugin.configResolved?.({ root })
    expect(plugin.resolveId?.('virtual:cf-og')).toBeNull()
    expect(plugin.resolveId?.('virtual:my-og')).toBe('\0virtual:my-og')

    const code = await plugin.load?.call({}, '\0virtual:my-og')
    expect(code).toContain('import wasm from "./custom/cf_og.wasm";')
    expect(code).toContain('const template = undefined;')
    expect(code).toContain('export { wasm, template, atlas };')
    expect(code).toContain('export const renderer = {')
    expect(code).toContain('createHtmlRenderer(')
    expect(code).not.toContain('manifest')
    expect(code).not.toContain('compiled')
    expect(code).not.toContain('templateRenderer')
    expect(code).toContain('export class ImageResponse extends BaseImageResponse')
  })

  it('invalidates the virtual module on handleHotUpdate only for watched files', async () => {
    const root = makeTmpDir()
    const cacheDir = path.join(root, 'cache')
    const localFont = path.join(root, 'mono.woff')
    fs.copyFileSync(monoFontPath, localFont)

    const plugin = cfOg({
      fonts: { mono: localFont },
      codepoints: [0x20, 0x41],
      cacheDir,
    })
    plugin.configResolved?.({ root })
    await plugin.buildStart?.()

    const invalidated: unknown[] = []
    const fakeMod = { id: '\0virtual:cf-og' }
    const server = {
      moduleGraph: {
        getModuleById: (id: string) => (id === '\0virtual:cf-og'
          ? fakeMod
          : undefined),
        invalidateModule: (mod: unknown) => {
          invalidated.push(mod)
        },
      },
    }

    const ignored = await plugin.handleHotUpdate?.({
      file: path.join(root, 'unrelated.ts'),
      server: server as never,
    })
    expect(ignored).toBeUndefined()
    expect(invalidated).toHaveLength(0)

    const updated = await plugin.handleHotUpdate?.({
      file: localFont,
      server: server as never,
    })
    expect(updated).toEqual([fakeMod])
    expect(invalidated).toEqual([fakeMod])
  })

  it('pre-rasterizes background SVG (raw string & file path), caches it, passes template into createHtmlRenderer, and watches it for HMR', async () => {
    const root = makeTmpDir()
    const cacheDir = path.join(root, 'cache')
    const rawSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200" viewBox="0 0 400 200"><rect width="400" height="200" fill="#0f172a"/></svg>`

    const first = await prepareCfOgAssets(
      {
        fonts: { mono: monoFontPath },
        background: rawSvg,
        maxWidth: 400,
        maxHeight: 200,
        codepoints: [0x20, 0x41],
        cacheDir,
      },
      root,
    )
    expect(first.cacheHit).toBe(false)
    expect(first.templatePath).toBeTruthy()
    expect(fs.existsSync(first.templatePath!)).toBe(true)
    expect(first.meta.width).toBe(400)
    expect(first.meta.height).toBe(200)
    expect(first.meta.templateDeflateBytes).toBeGreaterThan(0)

    const second = await prepareCfOgAssets(
      {
        fonts: { mono: monoFontPath },
        background: rawSvg,
        maxWidth: 400,
        maxHeight: 200,
        codepoints: [0x20, 0x41],
        cacheDir,
      },
      root,
    )
    expect(second.cacheHit).toBe(true)
    expect(second.hash).toBe(first.hash)

    const bgCode = generateVirtualModuleSource(first)
    expect(bgCode).toContain('export { wasm, template, atlas };')
    expect(bgCode).toMatch(/createHtmlRenderer\(\{[\s\S]*template,[\s\S]*\}\)/)
    expect(bgCode).not.toContain('manifest')
    expect(bgCode).not.toContain('compiled')
    expect(bgCode).not.toContain('templateRenderer')

    // Verify file-path background is added to watchFiles and triggers HMR invalidation
    const bgFile = path.join(root, 'bg.svg')
    fs.writeFileSync(bgFile, rawSvg, 'utf8')
    const plugin = cfOg({
      fonts: { mono: monoFontPath },
      background: bgFile,
      maxWidth: 400,
      maxHeight: 200,
      codepoints: [0x20, 0x41],
      cacheDir,
    })
    plugin.configResolved?.({ root })
    await plugin.buildStart?.()

    const invalidated: unknown[] = []
    const fakeMod = { id: '\0virtual:cf-og' }
    const server = {
      moduleGraph: {
        getModuleById: (id: string) => (id === '\0virtual:cf-og'
          ? fakeMod
          : undefined),
        invalidateModule: (mod: unknown) => {
          invalidated.push(mod)
        },
      },
    }

    const updated = await plugin.handleHotUpdate?.({
      file: bgFile,
      server: server as never,
    })
    expect(updated).toEqual([fakeMod])
    expect(invalidated).toEqual([fakeMod])
  })

  it('supports compact per-font sizes shorthand and logs atlas breakdown only on rebuild', async () => {
    const root = makeTmpDir()
    const cacheDir = path.join(root, 'cache')
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {})

    try {
      const first = await prepareCfOgAssets(
        {
          fonts: {
            mono: {
              src: monoFontPath,
              weight: 500,
              sizes: [16, 32],
              lineHeight: size => Math.round(size * 1.4),
              letterSpacing: -0.02,
            },
          },
          cacheDir,
          codepoints: [0x20, 0x41, 0x42],
        },
        root,
      )
      expect(first.cacheHit).toBe(false)
      expect(first.meta.fonts).toEqual([
        {
          font: 'mono',
          size: 16,
          weight: 500,
          lineHeight: 22,
          letterSpacing: -0.02,
        },
        {
          font: 'mono',
          size: 32,
          weight: 500,
          lineHeight: 45,
          letterSpacing: -0.02,
        },
      ])
      expect(infoSpy).toHaveBeenCalledTimes(1)
      const logOutput = String(infoSpy.mock.calls[0]?.[0] ?? '')
      expect(logOutput).toContain('[cf-og] atlas.bin:')
      expect(logOutput).toContain('raw /')
      expect(logOutput).toContain('gzip')
      expect(logOutput).toContain('mono 32px w500:')
      expect(logOutput).toContain('mono 16px w500:')
      expect(logOutput.indexOf('mono 32px w500:')).toBeLessThan(logOutput.indexOf('mono 16px w500:'))

      infoSpy.mockClear()
      const second = await prepareCfOgAssets(
        {
          fonts: {
            mono: {
              src: monoFontPath,
              weight: 500,
              sizes: [16, 32],
              lineHeight: size => Math.round(size * 1.4),
              letterSpacing: -0.02,
            },
          },
          cacheDir,
          codepoints: [0x20, 0x41, 0x42],
        },
        root,
      )
      expect(second.cacheHit).toBe(true)
      expect(second.hash).toBe(first.hash)
      expect(infoSpy).not.toHaveBeenCalled()
    }
    finally {
      infoSpy.mockRestore()
    }
  })

  it('does not drop back-to-back handleHotUpdate calls while a rebuild is in flight', async () => {
    const root = makeTmpDir()
    const cacheDir = path.join(root, 'cache')
    const localFont = path.join(root, 'mono.woff')
    fs.copyFileSync(monoFontPath, localFont)

    const plugin = cfOg({
      fonts: { mono: localFont },
      codepoints: [0x20, 0x41],
      cacheDir,
    })
    plugin.configResolved?.({ root })
    await plugin.buildStart?.()

    const invalidated: unknown[] = []
    const fakeMod = { id: '\0virtual:cf-og' }
    const server = {
      moduleGraph: {
        getModuleById: (id: string) => (id === '\0virtual:cf-og'
          ? fakeMod
          : undefined),
        invalidateModule: (mod: unknown) => {
          invalidated.push(mod)
        },
      },
    }

    const [firstUpdate, secondUpdate] = await Promise.all([
      plugin.handleHotUpdate?.({ file: localFont, server: server as never }),
      plugin.handleHotUpdate?.({ file: localFont, server: server as never }),
    ])
    expect(firstUpdate).toEqual([fakeMod])
    expect(secondUpdate).toEqual([fakeMod])
    expect(invalidated).toHaveLength(2)
  })

  it('validates sprite entries before recording spritesMeta indices', async () => {
    const fontBytes = fs.readFileSync(monoFontPath)
    await expect(buildFontAtlas({
      fonts: { mono: fontBytes },
      fontSlots: {
        body: { font: 'mono', size: 16 },
      },
      codepoints: [0x20, 0x41],
      sprites: {
        bad: {
          width: 2,
          height: 2,
          data: new Uint8Array(4),
        },
      },
    })).rejects.toThrow(/RGBA buffer length \(4\) does not match 2x2x4 \(16\)/)

    await expect(buildFontAtlas({
      fonts: { mono: fontBytes },
      fontSlots: {
        body: { font: 'mono', size: 16 },
      },
      codepoints: [0x20, 0x41],
      sprites: {
        bad: {
          width: 0,
          height: 2,
          data: new Uint8Array(0),
        },
      },
    })).rejects.toThrow(/positive integer width and height/)

    const { meta } = await buildFontAtlas({
      fonts: { mono: fontBytes },
      fontSlots: {
        body: { font: 'mono', size: 16 },
      },
      codepoints: [0x20, 0x41],
      sprites: {
        first: {
          width: 1,
          height: 1,
          data: new Uint8Array([255, 0, 0, 255]),
        },
        second: '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4" fill="#0f0"/></svg>',
      },
    })
    expect(meta.sprites).toEqual({
      first: 0,
      second: 1,
    })
  })

  it('registers external font and background watch files via this.addWatchFile in buildStart and load', async () => {
    const root = makeTmpDir()
    const externalDir = makeTmpDir()
    const cacheDir = path.join(root, 'cache')
    const extFont = path.join(externalDir, 'mono.woff')
    const extBg = path.join(externalDir, 'bg.svg')
    fs.copyFileSync(monoFontPath, extFont)
    fs.writeFileSync(
      extBg,
      '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="#111"/></svg>',
      'utf8',
    )

    const plugin = cfOg({
      fonts: {
        mono: path.relative(root, extFont),
      },
      background: path.relative(root, extBg),
      maxWidth: 200,
      maxHeight: 100,
      codepoints: [0x20, 0x41],
      cacheDir,
    })
    plugin.configResolved?.({ root })

    const buildWatchFiles: string[] = []
    await plugin.buildStart?.call({
      addWatchFile: (id: string) => buildWatchFiles.push(id),
    })
    expect(buildWatchFiles).toContain(path.resolve(extFont))
    expect(buildWatchFiles).toContain(path.resolve(extBg))

    const loadWatchFiles: string[] = []
    await plugin.load?.call(
      {
        addWatchFile: (id: string) => loadWatchFiles.push(id),
      },
      '\0virtual:cf-og',
    )
    expect(loadWatchFiles).toContain(path.resolve(extFont))
    expect(loadWatchFiles).toContain(path.resolve(extBg))
  })
})
