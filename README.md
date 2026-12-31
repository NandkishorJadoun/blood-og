# cf-og

A standalone Open Graph PNG renderer with [`workers-og`](https://github.com/kvnang/workers-og)-like ergonomics, powered by a **Static/Dynamic Split + Mini-Flex Binary IR + Dirty-Band Truecolor Compositor** compiled from [Blood](https://blood-lang.org) → `wasm32`.

Designed for Cloudflare Workers' Free-plan **10 ms CPU time limit** (**`3 ms` warm median CPU** in production Observability with **0% `exceededCpu`**, **`~2.2 ms` warm median** on Node V8, **0 B** Wasm linear-memory growth after init, zero Wasm imports).

See [docs/DESIGN.md](./docs/DESIGN.md) for the v2 binary format (`BOGT` / `BOGA` / `BOGF` / `BOGP`), Mini-Flex IR specification, and dirty-band DEFLATE sync-flush pipeline.

## What's in v2

- **Dynamic per-request HTML/CSS mode (sole authoring model)**: `new ImageResponse(html, { width, height })` — zero-dependency HTML/CSS parser (`packages/cf-og/src/ir-compiler.ts`) compiles arbitrary per-request HTML trees directly into `BOGF` Mini-Flex IR with solid / 2-stop CSS `linear-gradient` fills and per-request `width`/`height` (up to `maxWidth × maxHeight`), with `0 B` Wasm memory growth.
- **Optional `background` fast path (`template.bin`)**: pass an SVG file path, raw SVG string, or UTF-8 bytes in `cfOg({ fonts, background })` to pre-rasterize static chrome and pre-compress dirty-band DEFLATE — keeping the exact same `new ImageResponse(html, { width, height })` call site while staying comfortably under Workers Free's 10 ms CPU limit.
- **24-bit RGB truecolor compositing**: real Porter-Duff `source-over` alpha blending for text, rounded rects, borders, dynamic colors/opacity, and RGBA sprites/avatars — zero AA halos over gradients, glows, or drop shadows.
- **Mini-Flex IR runtime layout** (zero recursion): `row`/`column`/`wrap`, `gap`/`rowGap`/`columnGap`, `padding`, `alignItems`, `justifyContent`, `flexGrow`, `position: absolute`, explicit `\n`, word wrap, ellipsis truncation (`…`), width-measured font-size stepping, conditional `hideIfEmpty`, and wrapping `<pill-list>`.
- **Sorted-codepoint Atlas v2 (`BOGA`)**: O(log N) binary search across full 1–4 byte UTF-8, build-time `fallbackFonts` (e.g. `₹` + accented Latin + smart quotes + `€`/`£`/`·`/`…`), 8-bit or 4-bit alpha, and curated RGBA SVG sprites.
- **Dirty-band PNG encoding**: clean bands are `memcpy`'d as pre-compressed byte-aligned DEFLATE sync-flush blocks; dirty bands are LZ77 fixed-Huffman encoded on the fly; Adler-32 combines across all bands in O(1) via `adler32_combine`.

## Install

```sh
pnpm add cf-og
```

`cf-og/vite` targets Cloudflare Workers projects built with Vite and [`@cloudflare/vite-plugin`](https://developers.cloudflare.com/workers/vite-plugin/) (the plugin supplies the `.bin` asset and `.wasm` module rules used by `virtual:cf-og`). `@resvg/resvg-wasm` is an optional dependency loaded only when `background` is configured.

## Usage

### Vite-first DX (`cf-og/vite`)

`cf-og` is Vite-only as the public package story today (with Rspack / esbuild / other bundler adapters planned as thin layers over the shared internal helpers: `createHtmlRenderer`, `buildFontAtlas`, `prepareCfOgAssets`, and `generateVirtualModuleSource`).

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

When `background` is set, `cf-og/vite` pre-rasterizes and pre-deflates the SVG into a cached `template.bin` (watching file paths for HMR invalidation) and passes it to `createHtmlRenderer`. Calls to `new ImageResponse(html, { width, height })` automatically use the pre-compressed dirty-band fast path whenever `width × height` matches the background dimensions (pass `useTemplate: false` to override).

When `fontSlots` is omitted, `cf-og/vite` generates slots at `16`, `20`, `24`, `32`, `44`, and `60px` per font family. Add `/// <reference types="cf-og/vite/client" />` to your `env.d.ts` for `virtual:cf-og` TypeScript types. See [examples/vite/](./examples/vite/) for a complete starter template.

`ImageResponse` defaults to `content-type: image/png` and `cache-control: public, immutable, no-transform, max-age=31536000` (switched to `no-cache, no-store` when `debug: true` unless overridden).

## Benchmarks (`cf-og` v2)

Built with **Blood `0.0.28`** (`#de7e0ab5`), **zero Wasm imports**.

| Artifact | Raw | Gzip |
|---|---:|---:|
| `dist/cf_og.wasm` | 45,225 B | 18,703 B (Node) / 18,572 B (Bun) |
| `assets/out/template.bin` (40 bands @ 16px, 17,099 B pre-deflated) | 2,285,771 B | 27,511 B (Node) / 25,494 B (Bun) |
| `assets/out/atlas.bin` (7 font slots, 8-bit alpha, 2 sprites) | 580,200 B | 98,679 B (Node) / 91,590 B (Bun) |
| `assets/out/manifest.bin` (16 IR nodes, 9 slots) | 1,056 B | — |
| **Total upload (gzip)** | — | **141.82 KiB** (Node) / **132.80 KiB** (Bun) / **146.42 KiB** (Wrangler Worker) |

Linear memory growth across 260+ renders: **0 B** (`9,024 KB` → `9,024 KB`).

### Real Cloudflare Workers Observability (`blood-og-bench.2006.workers.dev`, Version `1c4535c7`, FRA)

30 logged invocations (`30/30 ok`, `0 exceededCpu`) across compiled `/` and dynamic HTML `/html` (`compact`, `hero`, `split`, `POST /html`). Worker upload: `2,907.14 KiB` raw / **`158.02 KiB` gzip** (`Worker Startup Time: 1 ms`).

| Route | Mode | Size | Live Workers CPU | Mean |
|---|---|---:|---:|---:|
| `GET /` | Compiled (`template.bin`) | `1200×630` | `4, 5, 5, 6, 6, 15 ms` (med `6 ms`) | `6.83 ms` |
| `GET /html?tpl=compact` | Dynamic HTML, vertical gradient | `800×420` | `4, 4, 4, 5, 5, 7 ms` (med `5 ms`) | `4.83 ms` |
| `POST /html` | Dynamic raw HTML body, vertical gradient | `1200×630` | `7, 8, 9, 9, 9, 10 ms` (med `9 ms`) | `8.67 ms` |
| `GET /html?tpl=hero` | Dynamic HTML, 135° diagonal gradient | `1200×630` | `11, 12, 12, 13, 14, 15 ms` (med `13 ms`) | `12.83 ms` |
| `GET /html?tpl=split` | Dynamic HTML, 2-col `flexGrow` + 135° diag | `1200×630` | `11, 14, 14, 15, 16, 19 ms` (med `15 ms`) | `14.83 ms` |

Previous single-mode deploy (`a92536cb`, compiled `/` only, 25 requests): `25/25 ok`, `0 exceededCpu`, warm `median=3 ms`, `p95=4 ms`, `max=11 ms` (cold #1).

Takeaway: **compiled mode**, **`800×420` dynamic HTML**, and **`1200×630` solid/vertical-gradient dynamic HTML** stay under `10 ms` CPU; for `1200×630` diagonal gradients, pair dynamic HTML with a reusable `template.bin` (`useTemplate: true`) to avoid re-encoding all 40 gradient bands on every request.

### Local Benchmarks (`cf-og` v2, Node V8 & Bun JSC)

- `dist/cf_og.wasm`: **`47,438 B` raw / `19,129 B` gzip** (zero imports)
- Linear memory growth: **0 B** (compiled `9,024 KB → 9,024 KB`; dynamic HTML `6,848 KB → 6,848 KB`)
- Node V8 single-card medians: compiled `bangalore` **`1.701 ms`**, `compact 800×420` **`1.474 ms`**, `solid 1200×630` **`3.199 ms`**, `vert 1200×630` **`3.406 ms`**, `diag 1200×630` **`4.559 ms`**
- Node V8 mixed warm: compiled **`2.987 ms`** (`p95 3.744 ms`, dense **`3.196 ms`**), dynamic HTML **`6.072 ms`** (`p95 8.139 ms`)
- Bun JSC mixed warm: compiled **`3.173 ms`** (`p95 4.029 ms`, dense **`3.354 ms`**), dynamic HTML **`6.433 ms`** (`p95 7.956 ms`)

### Local Benchmarks (`indian-subreddits` v2 fixture via `ImageResponse`)

| Runtime | Cold | Mixed Warm Median | p95 | Min | Max | Worst-Case Dense Median (p95) |
|---|---:|---:|---:|---:|---:|---:|
| Node (V8) | 12.524 ms | **2.196 ms** | 2.495 ms | 1.528 ms | 3.677 ms | **2.356 ms** (2.413 ms) |
| Bun (JSC) | 58.954 ms | **2.337 ms** | 2.694 ms | 1.660 ms | 3.380 ms | **2.616 ms** (2.815 ms) |

Sample 24-bit RGB PNGs (all verified for PNG signature, IHDR, chunk CRCs, full zlib inflation, and exact Adler-32 match):
- `dist/v2-bangalore.png` (`51,578 B`)
- `dist/v2-long.png` (`63,582 B`)
- `dist/v2-worstcase.png` (`70,131 B`)
- `dist/v2-bangalore-debug.png` (`57,184 B`)
- `dist/v2-html-template.png` (`116,496 B` Node / `116,984 B` Bun)

### Filter & Atlas Alpha Comparison (dense card, Bun)

| `filterMode` | `alphaBits` | Atlas (gzip) | Template Pre-Deflate | PNG Size | Dense Median |
|---|---|---:|---:|---:|---:|
| `none` (default) | `8` (default) | 91,590 B | 17,164 B | 67,046 B | **2.474 ms** |
| `sub` | `8` | 91,590 B | 18,016 B | 74,862 B | 2.577 ms |
| `none` | `4` | 87,256 B | 17,164 B | 65,174 B | 2.493 ms |

## Monorepo development

```sh
pnpm run ci                # Full check + build + test pipeline
pnpm run check             # Type-check Blood code
pnpm run build:ts          # Build TypeScript package (cf-og)
pnpm run build:wasm        # Compile Blood -> packages/cf-og/dist/cf_og.wasm
pnpm run bench             # Bun (JSC) verification & benchmark
pnpm run bench:node        # Node (V8) verification & benchmark
pnpm run dev               # Local Workers dev server
pnpm run deploy            # Deploy cf-og-bench test Worker
```
