import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ImageResponse, createHtmlRenderer } from "../dist/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const wasmPath = path.resolve(__dirname, "../dist/cf_og.wasm");
const outDir = path.resolve(__dirname, "../../../assets/out");

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function readIhdr(png: Uint8Array) {
  for (let i = 0; i < PNG_SIG.length; i++) {
    expect(png[i]).toBe(PNG_SIG[i]);
  }
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  return {
    width: view.getUint32(16, false),
    height: view.getUint32(20, false),
    bitDepth: png[24],
    colorType: png[25],
  };
}

const wasmModule = new WebAssembly.Module(fs.readFileSync(wasmPath));
const template = fs.readFileSync(path.join(outDir, "template.bin"));
const atlas = fs.readFileSync(path.join(outDir, "atlas.bin"));
const meta = JSON.parse(fs.readFileSync(path.join(outDir, "meta.json"), "utf8"));

describe("ImageResponse & Wasm renderer", () => {
  it("renders dynamic per-request HTML/CSS with custom dimensions", async () => {
    const htmlRenderer = createHtmlRenderer({
      wasm: wasmModule,
      atlas,
      meta,
      maxWidth: 1200,
      maxHeight: 630,
    });

    const html = `
      <div style="display:flex;flex-direction:column;justify-content:center;width:100vw;height:100vh;padding:48px;background:linear-gradient(135deg, #0f172a, #1e3a8a);">
        <h1 style="font-family:newsreader;font-size:48px;color:#f8fafc;">Dynamic Card</h1>
        <p style="font-family:jakarta;font-size:24px;color:#cbd5e1;">No template.bin needed.</p>
      </div>
    `;

    const res = new ImageResponse(html, {
      renderer: htmlRenderer,
      width: 800,
      height: 420,
      timingHeaders: true,
    });

    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("x-cf-og-cold")).toBe("1");
    expect(Number(res.headers.get("x-cf-og-bytes"))).toBeGreaterThan(0);
    const png = new Uint8Array(await res.arrayBuffer());
    expect(readIhdr(png)).toEqual({
      width: 800,
      height: 420,
      bitDepth: 8,
      colorType: 2,
    });
  });

  it("renders dynamic HTML over a pre-rasterized background template.bin when useTemplate is true", async () => {
    const htmlRenderer = createHtmlRenderer({
      wasm: wasmModule,
      atlas,
      template,
      meta,
      maxWidth: meta.width,
      maxHeight: meta.height,
    });

    const html = `
      <div style="display:flex;flex-direction:column;justify-content:center;width:100vw;height:100vh;padding:72px;">
        <h1 style="font-family:newsreader;font-size:48px;color:#181615;">Background Fast Path</h1>
      </div>
    `;

    const res = new ImageResponse(html, {
      renderer: htmlRenderer,
      width: meta.width,
      height: meta.height,
      useTemplate: true,
      timingHeaders: true,
    });

    expect(res.headers.get("content-type")).toBe("image/png");
    const png = new Uint8Array(await res.arrayBuffer());
    expect(readIhdr(png)).toEqual({
      width: meta.width,
      height: meta.height,
      bitDepth: 8,
      colorType: 2,
    });
  });
});
