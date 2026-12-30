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

## Step 1 Benchmark Results

Built with **Blood `0.0.28`** (`#de7e0ab5`) → `dist/blood_og.wasm` (**16,838 B raw / 6,707 B gzip**, zero Wasm imports).
Worker upload size: **18.76 KiB / 7.76 KiB gzip**.
Canvas: `1200×630` 8-bit indexed PNG (color type 3, filter type 0 None, contiguous `630 × 1201 = 756,630 B` scanline buffer).
Linear memory growth across 440 local renders: **0 B** (buffers allocated once at isolate init via `blood_alloc`).

### Local Benchmarks

| Compiler | Mode | Runtime | Output PNG | Cold | Warm Median | p95 | Min | Max |
|---|---|---|---:|---:|---:|---:|---:|---:|
| `0.0.23` | `stored` | Bun (JSC) | 756,777 B | 24.505 ms | 1.697 ms | 1.877 ms | 1.663 ms | 7.862 ms |
| `0.0.23` | `deflate` | Bun (JSC) | 8,317 B (1.10%) | 6.909 ms | 0.720 ms | 0.773 ms | 0.657 ms | 1.162 ms |
| `0.0.23` | `stored` | Node (V8) | 756,777 B | 5.645 ms | 1.699 ms | 1.798 ms | 1.661 ms | 1.869 ms |
| `0.0.23` | `deflate` | Node (V8) | 8,317 B (1.10%) | 3.490 ms | 0.592 ms | 0.634 ms | 0.565 ms | 0.751 ms |
| `0.0.28` | `stored` | Bun (JSC) | 756,777 B | 3.527 ms | 1.684 ms | 1.765 ms | 1.664 ms | 2.564 ms |
| `0.0.28` | `deflate` | Bun (JSC) | 8,317 B (1.10%) | 2.027 ms | **0.623 ms** | 0.702 ms | 0.616 ms | 0.728 ms |
| `0.0.28` | `stored` | Node (V8) | 756,777 B | 3.385 ms | 1.671 ms | 1.697 ms | 1.657 ms | 1.786 ms |
| `0.0.28` | `deflate` | Node (V8) | 8,317 B (1.10%) | 3.525 ms | **0.588 ms** | 0.606 ms | 0.572 ms | 0.715 ms |

### Real Cloudflare Workers Benchmark (`blood-og-bench.2006.workers.dev`, FRA)

Measured via Cloudflare Observability (`cf o11y telemetry query`, `$workers.cpuTimeMs` and `$workers.outcome`):

| Mode | State | Samples | `$workers.cpuTimeMs` | `$workers.wallTimeMs` | `$workers.outcome` |
|---|---|---:|---|---|---|
| `deflate` | Warm (`cold=0`) | 2 | **2 ms, 3 ms** | 2 ms, 3 ms | `ok` (2/2) |
| `deflate` | Cold (`cold=1`) | 7 | 5, 6, 7, 9, 10, 10, 10 ms | 6–12 ms | `ok` (7/7) |
| `stored` | Warm (`cold=0`) | 2 | 4 ms, 7 ms | 6 ms, 9 ms | `ok` (2/2) |
| `stored` | Cold (`cold=1`) | 1 | 6 ms | 7 ms | `ok` (1/1) |

Warm `deflate` lands right on the **2–3 ms CPU** target (~345–517× faster than `workers-og`'s ~1,034 ms avg CPU), with **0% `exceededCpu`** across all 12 recorded invocations.

## Commands

```sh
# Typecheck & compile Blood -> wasm32
PATH="/usr/lib/llvm-19/bin:$PATH" ~/.blood/bin/blood check
pnpm run build:wasm

# Verify PNG output & benchmark locally
pnpm run bench       # Bun (JSC)
pnpm run bench:node  # Node (V8)

# Cloudflare Workers harness (via cf CLI)
cf dev
cf deploy
```

Query params on the test Worker:
- `/` or `/?mode=deflate` (default): fast LZ77 + fixed-Huffman deflate
- `/?mode=stored`: uncompressed zlib baseline

## Local Toolchain

- `blood` (`~/.blood/bin/blood`, `0.0.28`)
- `wasm-ld` (`/usr/lib/llvm-19/bin/wasm-ld` or `/usr/bin/wasm-ld-19`)
- `cf` CLI (`v1.4.0`)
