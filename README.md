# blood-og

A standalone Open Graph PNG renderer with [`workers-og`](https://github.com/kvnang/workers-og)-like ergonomics, powered by a **Static/Dynamic Split + Mini-Flex Binary IR + Dirty-Band Truecolor Compositor** compiled from [Blood](https://blood-lang.org) → `wasm32`.

Designed for Cloudflare Workers' Free-plan **10 ms CPU time limit** (**`3 ms` warm median CPU** in production Observability with **0% `exceededCpu`**, **`~2.2 ms` warm median** on Node V8, **0 B** Wasm linear-memory growth after init, zero Wasm imports).

See [DESIGN.md](./DESIGN.md) for the v2 binary format (`BOGT` / `BOGA` / `BOGF` / `BOGP`), Mini-Flex IR specification, and dirty-band DEFLATE sync-flush pipeline.

## What's in v2

- **`workers-og`-style authoring at build time**: declarative flex element trees (`Box`, `Text`, `PillList`, `Image`) or inline HTML+CSS+`<svg>` (`templateHtml`).
- **24-bit RGB truecolor compositing**: real Porter-Duff `source-over` alpha blending for text, rounded rects, borders, dynamic colors/opacity, and RGBA sprites/avatars — zero AA halos over gradients, glows, or drop shadows.
- **Mini-Flex IR runtime layout** (zero recursion): `row`/`column`/`wrap`, `gap`/`rowGap`/`columnGap`, `padding`, `alignItems`, `justifyContent`, `flexGrow`, `position: absolute`, explicit `\n`, word wrap, ellipsis truncation (`…`), width-measured font-size stepping, conditional `hideIfEmpty`, and wrapping `PillList`.
- **Sorted-codepoint Atlas v2 (`BOGA`)**: O(log N) binary search across full 1–4 byte UTF-8, build-time `fallbackFonts` (e.g. `₹` + accented Latin + smart quotes + `€`/`£`/`·`/`…`), 8-bit or 4-bit alpha, and curated RGBA SVG sprites.
- **Per-request dynamic styling & images**: override any named node's `color`, `backgroundColor`, `borderColor`, `opacity`, `visible`, or `sprite`, and pass inline pre-decoded RGBA avatars.
- **Dirty-band PNG encoding**: clean bands are `memcpy`'d as pre-compressed byte-aligned DEFLATE sync-flush blocks; dirty bands are LZ77 fixed-Huffman encoded on the fly; Adler-32 combines across all bands in O(1) via `adler32_combine`.

## Usage

### 1. Compile a template at build time (`blood-og/build` or CLI)

```sh
node bin/blood-og.mjs compile examples/indian-subreddits.config.mjs --out assets/out
```

See both examples:
- [examples/indian-subreddits.config.mjs](./examples/indian-subreddits.config.mjs) — declarative flex tree + static SVG chrome + fallback fonts + sprites + avatar slot.
- [examples/html-template.config.mjs](./examples/html-template.config.mjs) — inline HTML + CSS + embedded `<svg>` chrome compiled via `templateHtml`.

### 2. Render in a Cloudflare Worker (`blood-og`)

```js
import wasm from "./dist/blood_og.wasm";
import { bindWasm } from "./assets/out/index.js";
import { ImageResponse } from "blood-og";

const compiled = bindWasm(wasm);

export default {
  async fetch(request) {
    return new ImageResponse(
      compiled,
      {
        eyebrow: "COMMUNITY DOSSIER",
        badge: "verified",
        subtitle: "Bangalore · Karnataka",
        title: "r/bangalore",
        description: "News, café guides, and daily discussion — from ₹120 filter coffee to tech & transit.",
        pills: ["Karnataka", "City", "English", "Bengaluru"],
        statLabel: "820K members",
        host: "indiansubreddits.com",
      },
      {
        debug: false,
        timingHeaders: true,
        styles: {
          eyebrowBox: { backgroundColor: "#dbeafe", borderColor: "#93c5fd" },
          eyebrow: { color: "#1d4ed8" },
        },
      },
    );
  },
};
```

`ImageResponse` defaults to `content-type: image/png` and `cache-control: public, immutable, no-transform, max-age=31536000` (switched to `no-cache, no-store` when `debug: true` unless overridden).

## Benchmarks (`blood-og` v2)

Built with **Blood `0.0.28`** (`#de7e0ab5`), **zero Wasm imports**.

| Artifact | Raw | Gzip |
|---|---:|---:|
| `dist/blood_og.wasm` | 45,225 B | 18,703 B (Node) / 18,572 B (Bun) |
| `assets/out/template.bin` (40 bands @ 16px, 17,099 B pre-deflated) | 2,285,771 B | 27,511 B (Node) / 25,494 B (Bun) |
| `assets/out/atlas.bin` (7 font slots, 8-bit alpha, 2 sprites) | 580,200 B | 98,679 B (Node) / 91,590 B (Bun) |
| `assets/out/manifest.bin` (16 IR nodes, 9 slots) | 1,056 B | — |
| **Total upload (gzip)** | — | **141.82 KiB** (Node) / **132.80 KiB** (Bun) / **146.42 KiB** (Wrangler Worker) |

Linear memory growth across 260+ renders: **0 B** (`9,024 KB` → `9,024 KB`).

### Real Cloudflare Workers Observability (`blood-og-bench.2006.workers.dev`, Version `a92536cb`, FRA)

25 logged invocations across 5 dynamic payloads (default card, empty-subtitle + custom accent/sprite, Unicode stress test, `debug=1`, alternate city):

- **Worker upload:** `2,857.70 KiB` raw / **`146.42 KiB` gzip**
- **`$workers.outcome`:** **`25/25 ok`**, **`0 exceededCpu` (0.0%)**
- **CPU time (all 25):** `min=2 ms`, **`median=3 ms`**, **`p95=4 ms`**, `max=11 ms` (cold #1), `mean=3.28 ms`
- **Warm requests (`24/25`):** 4× `2 ms`, 17× `3 ms`, 3× `4 ms` (`mean=2.96 ms`, `median=3 ms`, `p95=4 ms`)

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

## Commands

```sh
pnpm run check             # Type-check Blood code
pnpm run build:wasm        # Compile Blood -> dist/blood_og.wasm
pnpm run compile:example   # Compile examples/indian-subreddits.config.mjs -> assets/out
pnpm run bench             # Bun (JSC) verification & benchmark
pnpm run bench:node        # Node (V8) verification & benchmark
pnpm run dev               # Local Workers dev server
pnpm run deploy            # Deploy blood-og-bench test Worker
```
