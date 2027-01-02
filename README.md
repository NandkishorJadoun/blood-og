# cf-og

Fast Open Graph PNG renderer with [`workers-og`](https://github.com/kvnang/workers-og)-like ergonomics, built for Cloudflare Workers' Free-plan **10 ms CPU limit** using a zero-import [Blood](https://blood-lang.org) → `wasm32` engine.

- **Dynamic HTML or JSX per request**: `new ImageResponse(input, { width, height })` accepts HTML strings or JSX elements (React, Preact, Hono JSX) and compiles directly to a flat Mini-Flex binary IR with zero runtime dependencies.
- **Optional `background` fast path**: pre-rasterize a static SVG once at build time into pre-compressed dirty-band DEFLATE so request-time rendering only composites and re-encodes changed bands.
- **Zero Wasm imports, 0 B steady-state growth**: linear-memory buffers are allocated once per isolate (with a 256 KB output buffer that grows once only if a PNG overflows it).

See [packages/cf-og/README.md](./packages/cf-og/README.md) for full package usage, options, and supported HTML/CSS. See [docs/DESIGN.md](./docs/DESIGN.md) for the binary format and rendering pipeline, and [docs/ROADMAP.md](./docs/ROADMAP.md) for planned follow-ups.

## Quick Start

```sh
pnpm add cf-og
```

Configure `cfOg()` alongside [`@cloudflare/vite-plugin`](https://developers.cloudflare.com/workers/vite-plugin/) in `vite.config.ts`:

```ts
import { cloudflare } from '@cloudflare/vite-plugin'
import { cfOg } from 'cf-og/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [
    cfOg({
      fonts: {
        sans: './fonts/inter-regular.woff',
        mono: './fonts/ibm-plex-mono.woff',
      },
      // Optional: pre-rasterize & pre-deflate a static SVG for the dirty-band fast path
      background: './og-bg.svg',
    }),
    cloudflare(),
  ],
})
```

```ts
import { ImageResponse } from 'virtual:cf-og'

export default {
  async fetch() {
    return new ImageResponse(
      `<div style="display:flex;width:100vw;height:100vh;padding:72px;background:linear-gradient(180deg,#0f172a,#1e293b);">
         <h1 style="font-family:sans;font-size:44px;color:#f8fafc;">Hello from cf-og</h1>
       </div>`,
      { width: 1200, height: 630 },
    )
  },
}
```

See [examples/vite/](./examples/vite/) (HTML), [examples/jsx/](./examples/jsx/) (JSX), and [playground/](./playground/) for a live Cloudflare Worker demo.

## Benchmarks

Built with **Blood `0.0.30`** (`wasm32`, **zero Wasm imports**, **0 B** linear-memory growth after init).

### Cloudflare Workers Observability (SIN)

40 logged invocations (`40/40 ok`, `0 exceededCpu`), Worker upload `163.32 KiB` gzip, startup `0 ms`:

| Route | Mode | Size | Median CPU | Mean CPU |
|---|---|---:|---:|---:|
| `GET /` | Dynamic HTML + `background` fast path | `1200×630` | `7 ms` | `7.57 ms`\* |
| `GET /html?tpl=compact` | Dynamic HTML, vertical gradient | `800×420` | `5.5 ms` | `6.88 ms` |
| `POST /html` | Dynamic raw HTML body, vertical gradient | `1200×630` | `12 ms` | `14.13 ms` |
| `GET /html?tpl=hero` | Dynamic HTML, 135° diagonal gradient | `1200×630` | `15.5 ms` | `15.50 ms` |
| `GET /html?tpl=split` | Dynamic HTML, 2-col `flexGrow` + 135° diag | `1200×630` | `14.5 ms` | `19.25 ms` |

\* Warm mean across 7 requests; including the cold first request (`28 ms`), all-8 mean is `10.13 ms` (median stays `7 ms`).

Use the `background` fast path for `1200×630` diagonal gradients and complex static chrome to stay comfortably under the Workers Free `10 ms` CPU limit.

### Local (Node V8 & Bun JSC)

- **Wasm binary**: `49,676 B` raw / `20,208 B` gzip (zero imports)
- **Linear-memory growth**: `0 B` (`9,024 KB → 9,024 KB` with background; `6,848 KB → 6,848 KB` without)
- **Node V8 mixed warm**: **`2.987 ms`** (`p95 3.744 ms`) with background; **`6.072 ms`** (`p95 8.139 ms`) dynamic HTML only
- **Bun JSC mixed warm**: **`3.173 ms`** (`p95 4.029 ms`) with background; **`6.433 ms`** (`p95 7.956 ms`) dynamic HTML only

## Monorepo Development

```sh
pnpm run ci          # check, lint, build:ts, typecheck, knip, build:wasm, publint, test
pnpm run check       # Type-check Blood engine
pnpm run build       # Build TypeScript package + Blood Wasm
pnpm run test        # Run Vitest suite
pnpm run bench:node  # Node (V8) verification & benchmark
pnpm run bench       # Bun (JSC) verification & benchmark
pnpm run dev         # Local Workers dev server (playground)
```

## License

MIT
