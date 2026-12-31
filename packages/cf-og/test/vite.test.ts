import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_FONT_SIZES,
  cfOg,
  generateVirtualModuleSource,
  prepareCfOgAssets,
} from "../src/vite.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const monoFontPath = path.resolve(
  __dirname,
  "../../../assets/fonts/ibm-plex-mono-latin-500-normal.woff",
);
const tmpDirs: string[] = [];

function makeTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cf-og-vite-test-"));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
  }
});

describe("cf-og/vite", () => {
  it("throws a clear error when neither fonts, config, nor template is provided", async () => {
    await expect(prepareCfOgAssets({})).rejects.toThrow(/fonts.*config.*template/i);
    await expect(prepareCfOgAssets({ fonts: {} })).rejects.toThrow(/fonts.*config.*template/i);
  });

  it("resolves virtual:cf-og, builds atlas with default sizes, reuses cache, and emits expected exports", async () => {
    const root = makeTmpDir();
    const cacheDir = path.join(root, "cache");
    const plugin = cfOg({
      fonts: { mono: monoFontPath },
      cacheDir,
    });

    plugin.configResolved?.({ root });
    expect(plugin.resolveId?.("virtual:cf-og")).toBe("\0virtual:cf-og");
    expect(plugin.resolveId?.("other-module")).toBeNull();

    const first = await prepareCfOgAssets(
      { fonts: { mono: monoFontPath }, cacheDir, codepoints: [0x20, 0x41, 0x42] },
      root,
    );
    expect(first.mode).toBe("atlas");
    expect(first.cacheHit).toBe(false);
    expect(first.meta.fonts).toHaveLength(DEFAULT_FONT_SIZES.length);
    expect(first.meta.fonts?.map((f) => f.size)).toEqual([...DEFAULT_FONT_SIZES]);
    expect(fs.existsSync(first.atlasPath)).toBe(true);
    expect(fs.existsSync(first.metaPath)).toBe(true);

    const second = await prepareCfOgAssets(
      { fonts: { mono: monoFontPath }, cacheDir, codepoints: [0x20, 0x41, 0x42] },
      root,
    );
    expect(second.cacheHit).toBe(true);
    expect(second.hash).toBe(first.hash);

    const code = generateVirtualModuleSource(first);
    expect(code).toContain('import wasm from "cf-og/wasm";');
    expect(code).toContain("export { wasm, atlas };");
    expect(code).toContain("export const renderer = {");
    expect(code).toContain("createHtmlRenderer(");
    expect(code).toContain("export class ImageResponse extends BaseImageResponse");
    expect(code).not.toContain("export const templateRenderer");

    // Verify plugin load() emits valid virtual module source
    const loaded = await plugin.load?.call({}, "\0virtual:cf-og");
    expect(loaded).toContain('import wasm from "cf-og/wasm";');
    expect(loaded).toContain("export const meta =");

    // Verify plugin load() rewrites non-.wasm specifiers when bundler resolves them to a .wasm file
    const loadedResolved = await plugin.load?.call(
      {
        resolve: async (src: string) =>
          src === "cf-og/wasm" ? { id: "/abs/path/to/cf_og.wasm" } : null,
      },
      "\0virtual:cf-og",
    );
    expect(loadedResolved).toContain('import wasm from "/abs/path/to/cf_og.wasm";');
  });

  it("supports custom virtualModuleId, wasmModule, and template-mode exports", async () => {
    const root = makeTmpDir();
    const cacheDir = path.join(root, "cache");
    const fontBytes = fs.readFileSync(monoFontPath);

    const plugin = cfOg({
      virtualModuleId: "virtual:my-og",
      wasmModule: "./custom/cf_og.wasm",
      cacheDir,
      template: {
        width: 400,
        height: 200,
        codepoints: [0x20, 0x41, 0x42, 0x69],
        templateHtml: `<div style="display:flex;width:400px;height:200px;"><slot name="title" style="font-family:mono;font-size:24px;color:#fff;" /></div>`,
        fonts: { mono: fontBytes },
      },
    });

    plugin.configResolved?.({ root });
    expect(plugin.resolveId?.("virtual:cf-og")).toBeNull();
    expect(plugin.resolveId?.("virtual:my-og")).toBe("\0virtual:my-og");

    const code = await plugin.load?.call({}, "\0virtual:my-og");
    expect(code).toContain('import wasm from "./custom/cf_og.wasm";');
    expect(code).toContain("export { wasm, template, atlas, manifest };");
    expect(code).toContain("export const compiled = { wasm, template, atlas, manifest, meta };");
    expect(code).toContain("export const templateRenderer = {");
    expect(code).toContain("createRenderer(compiled)");
    expect(code).toContain("export const renderer = {");
    expect(code).toContain("createHtmlRenderer(");
    expect(code).toContain("export class ImageResponse extends BaseImageResponse");
  });

  it("invalidates the virtual module on handleHotUpdate only for watched files", async () => {
    const root = makeTmpDir();
    const cacheDir = path.join(root, "cache");
    const localFont = path.join(root, "mono.woff");
    fs.copyFileSync(monoFontPath, localFont);

    const plugin = cfOg({
      fonts: { mono: localFont },
      codepoints: [0x20, 0x41],
      cacheDir,
    });
    plugin.configResolved?.({ root });
    await plugin.buildStart?.();

    const invalidated: unknown[] = [];
    const fakeMod = { id: "\0virtual:cf-og" };
    const server = {
      moduleGraph: {
        getModuleById: (id: string) => (id === "\0virtual:cf-og" ? fakeMod : undefined),
        invalidateModule: (mod: unknown) => {
          invalidated.push(mod);
        },
      },
    };

    const ignored = await plugin.handleHotUpdate?.({
      file: path.join(root, "unrelated.ts"),
      server: server as never,
    });
    expect(ignored).toBeUndefined();
    expect(invalidated).toHaveLength(0);

    const updated = await plugin.handleHotUpdate?.({
      file: localFont,
      server: server as never,
    });
    expect(updated).toEqual([fakeMod]);
    expect(invalidated).toEqual([fakeMod]);
  });
});
