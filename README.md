# blood-og

A fast, purpose-built Open Graph (1200×630) indexed-PNG renderer written in [Blood](https://blood-lang.org) and compiled to `wasm32`, designed to stay within Cloudflare Workers' Free-plan **10 ms CPU time limit**.

## Goal

Replace heavy HTML/SVG pipelines (`workers-og` = Satori + `@resvg/resvg-wasm`, ~1,034 ms avg CPU in production on `indian-subreddits`) with a minimal template blitter:

1. **Build time:** Pre-bake static card chrome to an 8-bit indexed palette (`template.bin`, 756 KB) and rasterize only required Latin glyphs to a 4-bit alpha atlas (`atlas.bin`, ~100 KB).
2. **Request time (Blood → `wasm32`):**
   - `memcpy` `template.bin` into a reusable canvas buffer (no per-request heap allocations)
   - Blit rounded pill boxes and pre-rasterized glyphs via 16-entry palette LUTs
   - Encode an 8-bit indexed PNG (filter=0, CRC32, Adler-32, fast LZ77/deflate)
   - Return `(ptr, len)` straight from Wasm linear memory

## Milestone 1: PNG Encoder Benchmark

Before building templates or glyph blitting, verify the encoder floor inside a real Cloudflare Workers Free-plan isolate:

- Minimal Blood → `wasm32` module generating a 1200×630 8-bit indexed PNG (stored zlib blocks first, then fast LZ77/fixed-Huffman deflate)
- Measure cold & warm CPU time in Cloudflare Observability (target: **≤ 2–3 ms warm**)

## Local Toolchain

- `blood` (`~/.blood/bin/blood`)
- `wasm-ld` (`/usr/lib/llvm-19/bin/wasm-ld` or `/usr/bin/wasm-ld-19`)
