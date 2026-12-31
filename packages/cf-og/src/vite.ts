import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  buildFontAtlas,
  compileTemplate,
  type FontSlotSpec,
  type SpriteInput,
  type TemplateSpec,
} from "./build.js";
import type { CompiledTemplateMeta } from "./index.js";

export type FontInput = string | Uint8Array | ArrayBuffer;

export const DEFAULT_VIRTUAL_MODULE_ID = "virtual:cf-og";
export const DEFAULT_WASM_MODULE = "cf-og/wasm";
export const DEFAULT_CACHE_DIR = ".cache/cf-og/vite";
export const DEFAULT_FONT_SIZES = [16, 20, 24, 32, 44, 60] as const;

export interface CfOgPluginOptions {
  /** Font map for dynamic HTML/CSS mode: family name -> file path or raw font bytes. */
  fonts?: Record<string, FontInput>;
  /** Optional explicit font slots. Defaults to 16/20/24/32/44/60px per font family. */
  fontSlots?: Record<string, FontSlotSpec>;
  /** Optional fallback font file paths or raw bytes (e.g. for ₹, accented Latin). */
  fallbackFonts?: FontInput[];
  /** Optional pre-baked SVG or RGBA sprites for atlas.bin. */
  sprites?: Record<string, SpriteInput>;
  /** Optional custom Unicode codepoints list. */
  codepoints?: number[];
  /** Glyph alpha precision in atlas.bin (default: 8). */
  alphaBits?: 4 | 8;
  /** Band height for dirty-band DEFLATE (default: 16). */
  bandHeight?: number;
  /** Max canvas width pre-allocated for the HtmlOgRenderer (default: 1200). */
  maxWidth?: number;
  /** Max canvas height pre-allocated for the HtmlOgRenderer (default: 630). */
  maxHeight?: number;
  /** Optional path to a `.mjs` config file exporting a TemplateSpec (enables template mode). */
  config?: string;
  /** Optional inline TemplateSpec (enables compiled-template fast-path mode). */
  template?: TemplateSpec;
  /** Virtual module specifier exposed to app code (default: "virtual:cf-og"). */
  virtualModuleId?: string;
  /** Module specifier used to import the Blood Wasm binary (default: "cf-og/wasm"). */
  wasmModule?: string;
  /** Cache directory for content-hashed binary assets (default: ".cache/cf-og/vite"). */
  cacheDir?: string;
}

export interface PreparedCfOgAssets {
  mode: "atlas" | "template";
  hash: string;
  cacheDir: string;
  cacheHit: boolean;
  atlasPath: string;
  metaPath: string;
  templatePath?: string;
  manifestPath?: string;
  meta: Partial<CompiledTemplateMeta>;
  maxWidth: number;
  maxHeight: number;
  watchFiles: string[];
}

export interface ViteHotUpdateContext {
  file: string;
  server: {
    moduleGraph: {
      getModuleById(id: string): unknown;
      invalidateModule(mod: never): void;
    };
  };
}

/**
 * Minimal structural subset of a Vite 5/6/7/8 plugin so `cf-og/vite` has
 * zero runtime or peer dependency on `vite`.
 */
export interface VitePluginLike {
  name: string;
  configResolved?: (config: { root: string }) => void;
  buildStart?: () => Promise<void> | void;
  resolveId?: (id: string) => string | null | undefined;
  load?: (
    this: { resolve?: (source: string) => Promise<{ id: string } | null> },
    id: string,
  ) => Promise<string | null | undefined> | string | null | undefined;
  handleHotUpdate?: (ctx: ViteHotUpdateContext) => Promise<unknown[] | void> | unknown[] | void;
}

function toBytes(input: Uint8Array | ArrayBuffer): Uint8Array {
  return input instanceof Uint8Array ? input : new Uint8Array(input);
}

function resolveFontInput(
  input: FontInput,
  rootDir: string,
  watchFiles: Set<string>,
): Uint8Array {
  if (typeof input === "string") {
    const abs = path.resolve(rootDir, input);
    watchFiles.add(abs);
    return new Uint8Array(fs.readFileSync(abs));
  }
  return toBytes(input);
}

function updateHashValue(hash: crypto.Hash, value: unknown): void {
  if (value == null) {
    hash.update(String(value));
    return;
  }
  if (value instanceof Uint8Array) {
    hash.update(value);
    return;
  }
  if (value instanceof ArrayBuffer) {
    hash.update(new Uint8Array(value));
    return;
  }
  if (Array.isArray(value)) {
    hash.update("[");
    for (const item of value) {
      updateHashValue(hash, item);
      hash.update(",");
    }
    hash.update("]");
    return;
  }
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
      a.localeCompare(b),
    );
    hash.update("{");
    for (const [k, v] of entries) {
      hash.update(k);
      hash.update(":");
      updateHashValue(hash, v);
      hash.update(";");
    }
    hash.update("}");
    return;
  }
  hash.update(String(value));
}

function buildDefaultFontSlots(fontNames: string[]): Record<string, FontSlotSpec> {
  const slots: Record<string, FontSlotSpec> = {};
  for (const font of fontNames) {
    for (const size of DEFAULT_FONT_SIZES) {
      slots[`${font}_${size}`] = {
        font,
        size,
        weight: 400,
        lineHeight: Math.round(size * 1.25),
      };
    }
  }
  return slots;
}

function toPosixPath(p: string): string {
  return p.replace(/\\/g, "/");
}

function loadConfigModule(absConfigPath: string, bustCache: boolean): Promise<TemplateSpec> {
  const url = pathToFileURL(absConfigPath);
  if (bustCache) url.searchParams.set("t", String(Date.now()));
  return import(url.href).then(async (mod: { default?: TemplateSpec | (() => TemplateSpec | Promise<TemplateSpec>) }) => {
    const raw = mod.default;
    if (!raw) {
      throw new Error(`cf-og/vite: config "${absConfigPath}" must have a default export`);
    }
    return typeof raw === "function" ? await raw() : raw;
  });
}

/**
 * Prepare and content-hash `cf-og` binary assets into `options.cacheDir`.
 * Designed as a standalone helper so Rspack or other bundlers can reuse it.
 */
export async function prepareCfOgAssets(
  options: CfOgPluginOptions,
  rootDir: string = process.cwd(),
  internal?: { bustConfigCache?: boolean },
): Promise<PreparedCfOgAssets> {
  const hasFonts = Boolean(options.fonts && Object.keys(options.fonts).length > 0);
  const hasConfig = Boolean(options.config);
  const hasTemplate = Boolean(options.template);

  if (!hasFonts && !hasConfig && !hasTemplate) {
    throw new Error(
      'cf-og/vite: expected at least one of "fonts", "config", or "template" in plugin options',
    );
  }

  const cacheRoot = path.resolve(rootDir, options.cacheDir ?? DEFAULT_CACHE_DIR);
  const watchFiles = new Set<string>();
  const hash = crypto.createHash("sha256");
  hash.update("cf-og-vite-v2:");

  if (hasConfig || hasTemplate) {
    let spec: TemplateSpec;
    if (options.config) {
      const absConfig = path.resolve(rootDir, options.config);
      watchFiles.add(absConfig);
      hash.update("config:");
      hash.update(fs.readFileSync(absConfig));
      spec = await loadConfigModule(absConfig, Boolean(internal?.bustConfigCache));
    } else {
      spec = options.template!;
    }

    const maxWidth = options.maxWidth ?? spec.width ?? 1200;
    const maxHeight = options.maxHeight ?? spec.height ?? 630;
    updateHashValue(hash, {
      mode: "template",
      spec,
      maxWidth,
      maxHeight,
    });

    const digest = hash.digest("hex").slice(0, 16);
    const outDir = path.join(cacheRoot, digest);
    const templatePath = path.join(outDir, "template.bin");
    const atlasPath = path.join(outDir, "atlas.bin");
    const manifestPath = path.join(outDir, "manifest.bin");
    const metaPath = path.join(outDir, "meta.json");

    if (
      fs.existsSync(templatePath) &&
      fs.existsSync(atlasPath) &&
      fs.existsSync(manifestPath) &&
      fs.existsSync(metaPath)
    ) {
      const meta = JSON.parse(fs.readFileSync(metaPath, "utf8")) as CompiledTemplateMeta;
      return {
        mode: "template",
        hash: digest,
        cacheDir: outDir,
        cacheHit: true,
        atlasPath,
        metaPath,
        templatePath,
        manifestPath,
        meta,
        maxWidth,
        maxHeight,
        watchFiles: [...watchFiles],
      };
    }

    const compiled = await compileTemplate(spec);
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(templatePath, compiled.template);
    fs.writeFileSync(atlasPath, compiled.atlas);
    fs.writeFileSync(manifestPath, compiled.manifest);
    fs.writeFileSync(metaPath, JSON.stringify(compiled.meta, null, 2));

    return {
      mode: "template",
      hash: digest,
      cacheDir: outDir,
      cacheHit: false,
      atlasPath,
      metaPath,
      templatePath,
      manifestPath,
      meta: compiled.meta,
      maxWidth,
      maxHeight,
      watchFiles: [...watchFiles],
    };
  }

  // Dynamic HTML/CSS atlas mode
  const resolvedFonts: Record<string, Uint8Array> = {};
  for (const [name, input] of Object.entries(options.fonts!)) {
    resolvedFonts[name] = resolveFontInput(input, rootDir, watchFiles);
  }
  const resolvedFallbacks = (options.fallbackFonts ?? []).map((fb) =>
    resolveFontInput(fb, rootDir, watchFiles),
  );
  const fontSlots =
    options.fontSlots && Object.keys(options.fontSlots).length > 0
      ? options.fontSlots
      : buildDefaultFontSlots(Object.keys(resolvedFonts));
  const maxWidth = options.maxWidth ?? 1200;
  const maxHeight = options.maxHeight ?? 630;
  const alphaBits = options.alphaBits ?? 8;
  const bandHeight = options.bandHeight ?? 16;

  updateHashValue(hash, {
    mode: "atlas",
    fonts: resolvedFonts,
    fallbackFonts: resolvedFallbacks,
    fontSlots,
    sprites: options.sprites ?? null,
    codepoints: options.codepoints ?? null,
    alphaBits,
    bandHeight,
    maxWidth,
    maxHeight,
  });

  const digest = hash.digest("hex").slice(0, 16);
  const outDir = path.join(cacheRoot, digest);
  const atlasPath = path.join(outDir, "atlas.bin");
  const metaPath = path.join(outDir, "meta.json");

  if (fs.existsSync(atlasPath) && fs.existsSync(metaPath)) {
    const meta = JSON.parse(fs.readFileSync(metaPath, "utf8")) as Partial<CompiledTemplateMeta>;
    return {
      mode: "atlas",
      hash: digest,
      cacheDir: outDir,
      cacheHit: true,
      atlasPath,
      metaPath,
      meta,
      maxWidth,
      maxHeight,
      watchFiles: [...watchFiles],
    };
  }

  const { atlas, meta } = await buildFontAtlas({
    fonts: resolvedFonts,
    fallbackFonts: resolvedFallbacks,
    fontSlots,
    sprites: options.sprites,
    codepoints: options.codepoints,
    alphaBits,
    bandHeight,
  });

  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(atlasPath, atlas);
  fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2));

  return {
    mode: "atlas",
    hash: digest,
    cacheDir: outDir,
    cacheHit: false,
    atlasPath,
    metaPath,
    meta,
    maxWidth,
    maxHeight,
    watchFiles: [...watchFiles],
  };
}

/**
 * Generate the ESM source for the `virtual:cf-og` module.
 * Shared helper so Vite, Rspack, or other bundlers emit identical exports.
 */
export function generateVirtualModuleSource(
  assets: PreparedCfOgAssets,
  wasmModule: string = DEFAULT_WASM_MODULE,
): string {
  const atlasImport = JSON.stringify(toPosixPath(assets.atlasPath));
  const wasmImport = JSON.stringify(wasmModule);
  const metaLiteral = JSON.stringify(assets.meta, null, 2);

  if (assets.mode === "template" && assets.templatePath && assets.manifestPath) {
    const templateImport = JSON.stringify(toPosixPath(assets.templatePath));
    const manifestImport = JSON.stringify(toPosixPath(assets.manifestPath));
    return `import wasm from ${wasmImport};
import template from ${templateImport};
import atlas from ${atlasImport};
import manifest from ${manifestImport};
import {
  ImageResponse as BaseImageResponse,
  createHtmlRenderer,
  createRenderer,
} from "cf-og";

export const meta = ${metaLiteral};
export { wasm, template, atlas, manifest };
export const compiled = { wasm, template, atlas, manifest, meta };

let _templateRenderer;
function getTemplateRenderer() {
  return (_templateRenderer ??= createRenderer(compiled));
}
export const templateRenderer = {
  memoryBytes: () => getTemplateRenderer().memoryBytes(),
  render: (values, options) => getTemplateRenderer().render(values, options),
};

let _htmlRenderer;
function getHtmlRenderer() {
  return (_htmlRenderer ??= createHtmlRenderer({
    wasm,
    atlas,
    meta,
    maxWidth: ${assets.maxWidth},
    maxHeight: ${assets.maxHeight},
  }));
}
export const renderer = {
  memoryBytes: () => getHtmlRenderer().memoryBytes(),
  render: (html, options) => getHtmlRenderer().render(html, options),
};

export class ImageResponse extends BaseImageResponse {
  constructor(input, valuesOrOptions = {}, maybeOptions) {
    if (typeof input === "string") {
      if (valuesOrOptions?.useTemplate) {
        super(input, { compiled, ...valuesOrOptions });
      } else {
        super(input, { renderer: getHtmlRenderer(), ...valuesOrOptions });
      }
    } else {
      super(input, valuesOrOptions, {
        renderer: maybeOptions?.renderer ?? getTemplateRenderer(),
        ...maybeOptions,
      });
    }
  }
}
`;
  }

  return `import wasm from ${wasmImport};
import atlas from ${atlasImport};
import {
  ImageResponse as BaseImageResponse,
  createHtmlRenderer,
} from "cf-og";

export const meta = ${metaLiteral};
export { wasm, atlas };

let _htmlRenderer;
function getHtmlRenderer() {
  return (_htmlRenderer ??= createHtmlRenderer({
    wasm,
    atlas,
    meta,
    maxWidth: ${assets.maxWidth},
    maxHeight: ${assets.maxHeight},
  }));
}
export const renderer = {
  memoryBytes: () => getHtmlRenderer().memoryBytes(),
  render: (html, options) => getHtmlRenderer().render(html, options),
};

export class ImageResponse extends BaseImageResponse {
  constructor(html, options = {}) {
    super(html, { renderer: getHtmlRenderer(), ...options });
  }
}
`;
}

/**
 * Vite plugin for `cf-og` (zero `vite` runtime dependency, Vite 5/6/7/8 compatible).
 * Builds & caches `atlas.bin` (and optional `template.bin`/`manifest.bin`) and exposes
 * a pre-bound `virtual:cf-og` module.
 */
export function cfOg(options: CfOgPluginOptions): VitePluginLike {
  const virtualId = options.virtualModuleId ?? DEFAULT_VIRTUAL_MODULE_ID;
  const resolvedVirtualId = `\0${virtualId}`;
  const wasmModule = options.wasmModule ?? DEFAULT_WASM_MODULE;

  let rootDir = process.cwd();
  let assets: PreparedCfOgAssets | null = null;
  let pending: Promise<PreparedCfOgAssets> | null = null;

  const ensureAssets = async (bustConfigCache = false): Promise<PreparedCfOgAssets> => {
    if (bustConfigCache) {
      pending = null;
      assets = null;
    }
    if (assets) return assets;
    if (!pending) {
      pending = prepareCfOgAssets(options, rootDir, { bustConfigCache }).then(
        (res) => {
          assets = res;
          return res;
        },
        (err) => {
          pending = null;
          throw err;
        },
      );
    }
    return pending;
  };

  return {
    name: "cf-og",
    configResolved(config) {
      rootDir = config.root;
    },
    async buildStart() {
      await ensureAssets();
    },
    resolveId(id) {
      if (id === virtualId) return resolvedVirtualId;
      return null;
    },
    async load(id) {
      if (id !== resolvedVirtualId) return null;
      const prepared = await ensureAssets();
      let effectiveWasmModule = wasmModule;
      if (!effectiveWasmModule.endsWith(".wasm") && typeof this?.resolve === "function") {
        const resolved = await this.resolve(wasmModule);
        if (resolved?.id && resolved.id.endsWith(".wasm")) {
          effectiveWasmModule = toPosixPath(resolved.id);
        }
      }
      return generateVirtualModuleSource(prepared, effectiveWasmModule);
    },
    async handleHotUpdate(ctx) {
      const changed = path.resolve(ctx.file);
      const current = assets;
      if (!current || !current.watchFiles.includes(changed)) {
        return;
      }
      await ensureAssets(true);
      const mod = ctx.server.moduleGraph.getModuleById(resolvedVirtualId);
      if (mod) {
        ctx.server.moduleGraph.invalidateModule(mod as never);
        return [mod];
      }
    },
  };
}
