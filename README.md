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

## Step 1 Benchmark Results (Local)

Module: `dist/blood_og.wasm` — **15,953 B raw / 6,319 B gzip** (zero Wasm imports).
Canvas: `1200×630` 8-bit indexed PNG (color type 3, filter type 0 None, contiguous `630 × 1201 = 756,630 B` scanline buffer).
Linear memory growth across 440 renders: **0 B** (buffers allocated once at isolate init via `blood_alloc`).

| Mode | Runtime | Output PNG | Cold | Warm Median | p95 | Min | Max |
|---|---|---:|---:|---:|---:|---:|---:|
| `stored` (uncompressed zlib) | Bun (JSC) | 756,777 B | 24.505 ms | 1.697 ms | 1.877 ms | 1.663 ms | 7.862 ms |
| `deflate` (LZ77 + fixed Huffman) | Bun (JSC) | 8,317 B (1.10%) | 6.909 ms | **0.720 ms** | 0.773 ms | 0.657 ms | 1.162 ms |
| `stored` (uncompressed zlib) | Node (V8) | 756,777 B | 5.645 ms | 1.699 ms | 1.798 ms | 1.661 ms | 1.869 ms |
| `deflate` (LZ77 + fixed Huffman) | Node (V8) | 8,317 B (1.10%) | 3.490 ms | **0.592 ms** | 0.634 ms | 0.565 ms | 0.751 ms |

Deflate is **~2.4–2.9× faster** than stored because CRC-32 runs over 8 KB instead of 756 KB.

## Commands

```sh
# Typecheck & compile Blood -> wasm32
PATH="/usr/lib/llvm-19/bin:$PATH" ~/.blood/bin/blood check
pnpm run build:wasm

# Verify PNG output & benchmark locally
pnpm run bench       # Bun (JSC)
pnpm run bench:node  # Node (V8)

# Cloudflare Workers harness (throwaway test Worker)
pnpm run worker:dev
pnpm run worker:deploy
```

Query params on the test Worker:
- `/` or `/?mode=deflate` (default): fast LZ77 + fixed-Huffman deflate
- `/?mode=stored`: uncompressed zlib baseline

## Local Toolchain

- `blood` (`~/.blood/bin/blood`, `0.0.23`)
- `wasm-ld` (`/usr/lib/llvm-19/bin/wasm-ld` or `/usr/bin/wasm-ld-19`)
