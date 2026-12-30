# blood-og

A standalone, reusable Open Graph (`1200×630`) indexed-PNG library with [`workers-og`](https://github.com/kvnang/workers-og)-inspired ergonomics, powered by a data-driven [Blood](https://blood-lang.org) → `wasm32` blitter and fast LZ77 PNG encoder.

Designed to stay well inside Cloudflare Workers' Free-plan **10 ms CPU time limit** (**`2 ms` warm median CPU** in production Observability vs. `~1,034 ms` avg CPU / `~92%` `exceededCpu` for `workers-og`).

See [DESIGN.md](./DESIGN.md) for the binary manifest/asset format and explicit non-goals.

## Usage

### 1. Compile a template at build time (`blood-og/build` or CLI)

```sh
node bin/blood-og.mjs compile examples/indian-subreddits.config.mjs --out assets/out
```

Or programmatically with `loadGoogleFont` + `compileTemplate`:

```js
import { compileTemplate, loadGoogleFont } from "blood-og/build";

const font = await loadGoogleFont({ family: "Newsreader", weight: 600 });
const assets = await compileTemplate({
  width: 1200,
  height: 630,
  templateSvg: "<svg ...>...</svg>",
  fonts: { newsreader: font },
  fontSlots: { title: { font: "newsreader", size: 60, weight: 600, lineHeight: 65 } },
  ramps: { inkOnSurface: { fg: "#181615", bg: "#fffdf9" } },
  solids: { surface: "#fffdf9", accent: "#c8431a" },
  slots: [
    { name: "title", kind: "text", font: "title", ramp: "inkOnSurface", x: 108, y: 200, maxWidth: 984, maxLines: 2 },
  ],
});
assets.writeTo("assets/out"); // template.bin, palette.bin, atlas.bin, manifest.bin, meta.json, index.js, index.d.ts
```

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
        subtitle: "Bangalore",
        title: "r/bangalore",
        description: "News, city questions, local recommendations, and daily discussion.",
        pills: ["Karnataka", "City", "English"],
        statLabel: "820K members",
        host: "indiansubreddits.com",
      },
      {
        debug: false,
        timingHeaders: true,
        headers: { "cache-control": "public, max-age=3600, s-maxage=86400" },
      },
    );
  },
};
```

## Benchmarks (Generic Manifest-Driven Library)

Built with **Blood `0.0.28`** (`#de7e0ab5`).

| Artifact | Raw | Gzip |
|---|---:|---:|
| `dist/blood_og.wasm` | 26,048 B | 10,909 B |
| `assets/out/template.bin` | 756,630 B | 6,440 B |
| `assets/out/palette.bin` | 768 B | ~587 B |
| `assets/out/atlas.bin` | 157,988 B | 57,204 B |
| `assets/out/manifest.bin` | 316 B | ~200 B |
| **Total Worker Upload** | **926.90 KiB** | **78.51 KiB** |

Linear memory growth across 220 local renders: **0 B** (`3,520 KB` → `3,520 KB`).

### Local Benchmarks (`indian-subreddits` fixture via `ImageResponse`)

| Runtime | Cold | Warm Median | p95 | Min | Max |
|---|---:|---:|---:|---:|---:|
| Bun (JSC) | 22.334 ms | 1.031 ms | 1.218 ms | 0.969 ms | 2.458 ms |
| Node (V8) | 8.171 ms | **0.987 ms** | 1.093 ms | 0.938 ms | 2.345 ms |

Sample PNGs: `bangalore` (`26,631 B`), `long` (`26,990 B`), `nsfw` (`26,833 B`), `debug` (`26,600 B`).

### Real Cloudflare Workers Observability (`blood-og-bench.2006.workers.dev`, Version `f0e76cdc`, FRA)

23 logged invocations across 5 dynamic community payloads (including `debug=1`):

- **`$workers.outcome`:** **`23/23 ok`**, **`0 exceededCpu` (0.0%)**
- **CPU time:** **`min=1 ms`**, **`median=2 ms`**, **`p95=5 ms`**, `max=14 ms` (cold #1), **`mean=2.91 ms`**
- **Warm requests (`22/23`):** 1× `1 ms`, 14× `2 ms`, 3× `3 ms`, 2× `4 ms`, 1× `5 ms`

### Comparison vs. Previous Milestones

| Milestone | Wasm (raw) | Node V8 warm median | Worker warm CPU median | `exceededCpu` |
|---|---:|---:|---:|---:|
| Step 1 (blank card baseline) | 16,838 B | 0.588 ms | 2–3 ms | 0% |
| Step 2 (hardcoded `indian-subreddits`) | 19,188 B | 0.957 ms | 2 ms | 0% |
| **Step 3 (generic manifest library)** | **26,048 B** | **0.987 ms** | **2 ms** | **0%** |

## Commands

```sh
pnpm run compile:example   # Compile examples/indian-subreddits.config.mjs -> assets/out
pnpm run build:wasm        # Compile Blood -> dist/blood_og.wasm
pnpm run bench             # Bun (JSC) local verification & benchmark
pnpm run bench:node        # Node (V8) local verification & benchmark
cf dev                     # Local Workers dev server
cf deploy                  # Deploy blood-og-bench test Worker
```
