# cf-og

A standalone Open Graph PNG renderer with [`workers-og`](https://github.com/kvnang/workers-og)-like ergonomics, powered by a **Static/Dynamic Split + Mini-Flex Binary IR + Dirty-Band Truecolor Compositor** compiled from [Blood](https://blood-lang.org) → `wasm32`.

Designed for Cloudflare Workers' Free-plan **10 ms CPU time limit** (**`3 ms` warm median CPU** in production Observability with **0% `exceededCpu`**, **`~2.2 ms` warm median** on Node V8, **0 B** Wasm linear-memory growth after init, zero Wasm imports).

See [docs/DESIGN.md](https://github.com/NandkishorJadoun/blood-og/blob/main/docs/DESIGN.md) for the v2 binary format (`BOGT` / `BOGA` / `BOGF` / `BOGP`), Mini-Flex IR specification, and dirty-band DEFLATE sync-flush pipeline.

## Install

```sh
pnpm add cf-og
```

`cf-og/vite` targets Cloudflare Workers projects built with Vite and [`@cloudflare/vite-plugin`](https://developers.cloudflare.com/workers/vite-plugin/) (the plugin supplies the `.bin` asset and `.wasm` module rules used by `virtual:cf-og`). `@resvg/resvg-wasm` is an optional dependency loaded only when `background` is configured.

## Usage

### Vite-first DX (`cf-og/vite`)

`cf-og` is Vite-only as the public package story today (Rspack / esbuild adapters can be added later as thin layers over the internal helpers: `createHtmlRenderer`, `buildFontAtlas`, `prepareCfOgAssets`, and `generateVirtualModuleSource`).

Configure `cfOg()` (or `cfOg({ ... })`) alongside `cloudflare()` in `vite.config.ts` and import `{ ImageResponse }` from `"virtual:cf-og"`:

```js
// vite.config.ts
import { cloudflare } from "@cloudflare/vite-plugin";
import { cfOg } from "cf-og/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [
    // Zero-config: uses bundled Bitter 600 Latin WOFF under "serif".
    // Passing `fonts` replaces it completely (zero default font overhead).
    cfOg({
      fonts: {
        sans: "./fonts/inter-regular.woff",
        mono: "./fonts/ibm-plex-mono.woff",
      },
      // Optional: pre-rasterize & pre-deflate a static SVG background into template.bin
      // (file path, raw SVG string, or UTF-8 bytes) for the dirty-band fast path.
      background: "./og-bg.svg",
    }),
    cloudflare(),
  ],
});
```

```js
// src/index.ts
import { ImageResponse } from "virtual:cf-og";

export default {
  async fetch() {
    return new ImageResponse(
      `<div style="display:flex;width:100vw;height:100vh;padding:72px;color:#f8fafc;">
         <h1 style="font-family:sans;font-size:44px;">Hello from Vite + cf-og</h1>
       </div>`,
      { width: 1200, height: 630 },
    );
  },
};
```

Add `/// <reference types="cf-og/vite/client" />` to your `env.d.ts` for `virtual:cf-og` TypeScript types. See [examples/vite](https://github.com/NandkishorJadoun/blood-og/tree/main/examples/vite) for a complete starter template and the [playground](https://github.com/NandkishorJadoun/blood-og/tree/main/playground) for a full Cloudflare Worker setup.

### What `virtual:cf-og` exports

- `ImageResponse(html, options?)` — `Response` subclass returning a PNG (`content-type: image/png`, default `cache-control: public, immutable, no-transform, max-age=31536000`; switched to `no-cache, no-store` when `debug: true` unless overridden).
- `renderer` — pre-bound `HtmlOgRenderer` with `render(html, options?)` and `memoryBytes()`.
- `wasm`, `atlas`, `meta` — generated artifacts; `template` is also exported when `background` is configured.

### Authoring model

- **Dynamic per-request HTML/CSS mode**: `new ImageResponse(html, { width, height })` — the zero-dependency HTML/CSS parser compiles arbitrary per-request HTML trees into `BOGF` Mini-Flex IR with solid / 2-stop CSS `linear-gradient` fills and per-request `width`/`height` (up to `maxWidth × maxHeight`), with `0 B` Wasm memory growth.
- **Optional `background` fast path (`template.bin`)**: pass an SVG file path, raw SVG string, or UTF-8 bytes in `cfOg({ background })` to pre-rasterize static chrome and pre-compress dirty-band DEFLATE — keeping the exact same `new ImageResponse(html, { width, height })` call site. Requests matching the background dimensions automatically use the fast path (pass `useTemplate: false` to override).
- **Supported layout/CSS**: `row`/`column`/`wrap`, `gap`/`rowGap`/`columnGap`, `padding`, `alignItems`, `justifyContent`, `flexGrow`, `position: absolute`, explicit `\n`, word wrap, ellipsis truncation (`…`), `data-max-lines`, `data-ellipsis`, width-measured font-size stepping, conditional `hideIfEmpty`, and `<pill-list>`.
- **24-bit RGB truecolor compositing**: Porter-Duff `source-over` alpha blending for text, rounded rects, borders, dynamic colors/opacity, and RGBA sprites/avatars.
- **Sorted-codepoint Atlas v2 (`BOGA`)**: O(log N) binary search across full 1–4 byte UTF-8, build-time `fallbackFonts`, 8-bit or 4-bit alpha, and curated RGBA SVG sprites.

### `cfOg()` options

| Option | Default | Description |
|---|---|---|
| `fonts` | bundled Bitter 600 as `serif` | Map of font family → file path / `Uint8Array` / `ArrayBuffer`. Passing it replaces the default font entirely. |
| `background` | — | SVG path, raw SVG string, or UTF-8 bytes pre-rasterized into `template.bin`. |
| `fontSlots` | `16/20/24/32/44/60px` per family | Explicit `{ font, size, weight, lineHeight }` slots. |
| `fallbackFonts` | — | Extra font inputs for glyphs missing from the primary font (e.g. `₹`, accented Latin). |
| `sprites` | — | Map of sprite name → pre-baked SVG or RGBA image. |
| `codepoints` | — | Explicit Unicode codepoints to include in the atlas. |
| `alphaBits` | `8` | Glyph alpha precision (`4` or `8`). |
| `bandHeight` | `16` | Dirty-band DEFLATE band height. |
| `maxWidth` / `maxHeight` | `1200` / `630` | Pre-allocated canvas bounds; `ImageResponse` dimensions cannot exceed these. |
| `virtualModuleId` | `virtual:cf-og` | Virtual module specifier exposed to app code. |
| `wasmModule` | `cf-og/wasm` | Module specifier used to import the Wasm binary. |
| `cacheDir` | `.cache/cf-og/vite` | Content-hashed binary asset cache directory (watched inputs invalidate via HMR). |

## Benchmarks (`cf-og` v2)

Built with **Blood `0.0.28`** (`#de7e0ab5`), **zero Wasm imports**.

| Artifact | Raw | Gzip |
|---|---:|---:|
| `dist/cf_og.wasm` | 45,225 B | 18,703 B (Node) / 18,572 B (Bun) |
| `template.bin` (40 bands @ 16px, 17,099 B pre-deflated) | 2,285,771 B | 27,511 B (Node) / 25,494 B (Bun) |
| `atlas.bin` (7 font slots, 8-bit alpha, 2 sprites) | 580,200 B | 98,679 B (Node) / 91,590 B (Bun) |
| `manifest.bin` (16 IR nodes, 9 slots) | 1,056 B | — |

Linear memory growth across 260+ renders: **0 B** (`9,024 KB` → `9,024 KB`).

### Real Cloudflare Workers Observability (FRA)

30 logged invocations (`30/30 ok`, `0 exceededCpu`), Worker upload `158.02 KiB` gzip, startup `1 ms`:

| Route | Mode | Size | Live Workers CPU | Mean |
|---|---|---:|---:|---:|
| `GET /` | Compiled (`template.bin`) | `1200×630` | med `6 ms` | `6.83 ms` |
| `GET /html?tpl=compact` | Dynamic HTML, vertical gradient | `800×420` | med `5 ms` | `4.83 ms` |
| `POST /html` | Dynamic raw HTML body, vertical gradient | `1200×630` | med `9 ms` | `8.67 ms` |
| `GET /html?tpl=hero` | Dynamic HTML, 135° diagonal gradient | `1200×630` | med `13 ms` | `12.83 ms` |
| `GET /html?tpl=split` | Dynamic HTML, 2-col `flexGrow` + 135° diag | `1200×630` | med `15 ms` | `14.83 ms` |

Compiled mode, `800×420` dynamic HTML, and `1200×630` solid/vertical-gradient dynamic HTML stay under the Workers Free `10 ms` CPU limit; for `1200×630` diagonal gradients, pair dynamic HTML with a reusable `template.bin`.

### Local Benchmarks (`cf-og` v2, Node V8 & Bun JSC)

- Linear memory growth: **0 B** (compiled `9,024 KB → 9,024 KB`; dynamic HTML `6,848 KB → 6,848 KB`)
- Node V8 single-card medians: compiled `bangalore` **`1.701 ms`**, `compact 800×420` **`1.474 ms`**, `solid 1200×630` **`3.199 ms`**, `vert 1200×630` **`3.406 ms`**, `diag 1200×630` **`4.559 ms`**
- Node V8 mixed warm: compiled **`2.987 ms`** (`p95 3.744 ms`), dynamic HTML **`6.072 ms`** (`p95 8.139 ms`)
- Bun JSC mixed warm: compiled **`3.173 ms`** (`p95 4.029 ms`), dynamic HTML **`6.433 ms`** (`p95 7.956 ms`)

## License

MIT
