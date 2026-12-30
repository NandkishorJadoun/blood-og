# blood-og

A fast, purpose-built Open Graph (1200×630) indexed-PNG renderer written in [Blood](https://blood-lang.org) and compiled to `wasm32`, designed to stay well inside Cloudflare Workers' Free-plan **10 ms CPU time limit**.

## Architecture

Replaces heavy HTML/SVG pipelines (`workers-og` = Satori + `@resvg/resvg-wasm`, ~1,034 ms avg CPU and ~92% `exceededCpu` on `indian-subreddits`) with a zero-allocation template blitter:

1. **Build time (`scripts/pack-assets.mjs`):**
   - Decodes `Newsreader 600`, `Plus Jakarta Sans 400`, and `IBM Plex Mono 500` `.woff` files to SFNT (exact `hmtx`/`cmap` advance widths).
   - Rasterizes static card chrome (cream `#f7f4ee` page + radial glow, 1080×538 rounded `#fffdf9` card, border, drop shadow, `r/` badge, `"Indian Subreddits"`, footer divider) into `assets/out/template.bin` (`756,630 B`, `6,440 B` gzip, filter byte `0` baked into col 0 of every row).
   - Builds `assets/out/palette.bin` (`768 B`, 256 RGB entries): 8 pre-blended **16-step anti-aliasing ramps** + 7 exact solid tokens + 86 quantized chrome colors.
   - Pre-rasterizes printable ASCII `0x20–0x7E` + `·` + `…` across all 7 font/size slots into 4-bit alpha `assets/out/atlas.bin` (`157,988 B`, `57,204 B` gzip).
2. **Request time (`src/og.blood` → `dist/blood_og.wasm`):**
   - Copies `template.bin` into a reusable `756,630 B` canvas buffer (zero per-request heap allocation).
   - Parses a compact 9-field `u16` LE length-prefixed binary payload (`eyebrow`, `subtitle`, `title`, `description`, `pill0..2`, `statLabel`, `host`).
   - Draws rounded pills and word-wraps/blits 4-bit glyphs via single-instruction 16-entry palette LUT lookups (zero alpha math).
   - Encodes an 8-bit indexed PNG (color type 3, filter type 0, IEEE CRC-32 LUT, chunked Adler-32, fast LZ77 + fixed-Huffman deflate).

## Step 2 Benchmark Results (Real `indian-subreddits` Card)

Built with **Blood `0.0.28`** (`#de7e0ab5`).

| Artifact | Raw | Gzip |
|---|---:|---:|
| `dist/blood_og.wasm` | 19,188 B | 8,281 B |
| `assets/out/template.bin` | 756,630 B | 6,440 B |
| `assets/out/palette.bin` | 768 B | ~587 B |
| `assets/out/atlas.bin` | 157,988 B | 57,204 B |
| **Total Worker Upload** | **917.22 KiB** | **74.55 KiB** |

Linear memory growth across 220 local renders: **0 B** (`3,520 KB` → `3,520 KB`).

### Sample Output PNGs

| Sample | Dimensions | Size | Validation |
|---|---|---:|---|
| `bangalore` (short title, subtitle, 3 pills, 134-char desc) | 1200×630 8-bit indexed | 26,626 B | PASS |
| `long` (wrapping/44px title, no subtitle, 3 pills) | 1200×630 8-bit indexed | 26,991 B | PASS |
| `nsfw` (`18+ · COMMUNITY` eyebrow, 20+ char title, 3 pills) | 1200×630 8-bit indexed | 26,829 B | PASS |

### Local Benchmarks

| Runtime | Cold | Warm Median | p95 | Min | Max |
|---|---:|---:|---:|---:|---:|
| Bun (JSC) | 22.131 ms | 1.010 ms | 1.124 ms | 0.978 ms | 3.587 ms |
| Node (V8) | 4.383 ms | **0.957 ms** | 1.189 ms | 0.930 ms | 1.733 ms |

### Real Cloudflare Workers Benchmark (`blood-og-bench.2006.workers.dev`, Version `a3867595`, FRA)

26 logged requests across 5 dynamic community payloads via `cf o11y telemetry query`:

- **Outcome:** **`26/26 ok`**, **`0 exceededCpu` (0.0%)**
- **Overall CPU:** `min=2 ms`, `median=4 ms`, `p95=12 ms`, `max=13 ms`, `mean=5.27 ms`
- **Warm (`cold=0`, 14 samples):** **`2 ms` median** (10× `2 ms`, 2× `3 ms`, 1× `4 ms`, `wallTimeMs: 2–4 ms`)
- **Cold (`cold=1`, 11+ samples including asset copy + CRC init):** `6–13 ms` CPU (median `8 ms`, all `outcome: ok`)

Step 2 stays comfortably under the 10 ms Free-plan CPU limit on warm requests (**~517× faster** than `workers-og`'s ~1,034 ms avg CPU).

## Step 1 Benchmark History (Blank Card Baseline)

- `0.0.28` local deflate (Node V8): `0.588 ms` warm median (`8,317 B` PNG)
- `0.0.28` Cloudflare Worker deflate: `2–3 ms` warm CPU, `5–10 ms` cold CPU, `12/12 ok`

## Commands

```sh
# Pack static template.bin, palette.bin, atlas.bin
node scripts/pack-assets.mjs

# Typecheck & compile Blood -> wasm32
PATH="/usr/lib/llvm-19/bin:$PATH" ~/.blood/bin/blood check
pnpm run build:wasm

# Verify PNG outputs & benchmark locally
pnpm run bench       # Bun (JSC)
pnpm run bench:node  # Node (V8)

# Cloudflare Workers harness (via cf CLI)
cf dev
cf deploy
```

## Local Toolchain

- `blood` (`~/.blood/bin/blood`, `0.0.28`)
- `wasm-ld` (`/usr/lib/llvm-19/bin/wasm-ld` or `/usr/bin/wasm-ld-19`)
- `cf` CLI (`v1.4.0`)
