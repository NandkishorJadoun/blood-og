# cf-og

Fast, standalone Open Graph PNG renderer for Cloudflare Workers with [`workers-og`](https://github.com/kvnang/workers-og)-like ergonomics, powered by a zero-import [Blood](https://blood-lang.org) → `wasm32` engine.

- Zero runtime dependencies (runs on Cloudflare Workers, Node, and Bun)
- Zero Wasm linear-memory growth on normal renders (256 KB output buffer grows once only on overflow)
- Dynamic per-request HTML or JSX with an optional pre-rasterized SVG `background` fast path for Cloudflare Workers Free's **10 ms CPU limit**

See [docs/DESIGN.md](https://github.com/NandkishorJadoun/cf-og/blob/main/docs/DESIGN.md) for the architecture and binary format, and [examples/vite](https://github.com/NandkishorJadoun/cf-og/tree/main/examples/vite) for a starter project.

## Install

```sh
pnpm add cf-og
```

`cf-og/vite` targets Vite projects using [`@cloudflare/vite-plugin`](https://developers.cloudflare.com/workers/vite-plugin/) (which handles the `.bin` asset and `.wasm` module rules used by `virtual:cf-og`). `@resvg/resvg-wasm` is an optional dependency loaded only when `background` or build-time SVG rasterization is used.

## Setup

```ts
// vite.config.ts
import { cloudflare } from '@cloudflare/vite-plugin'
import { cfOg } from 'cf-og/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [
    // Zero-config uses bundled Bitter 600 Latin WOFF under "serif".
    // Passing `fonts` replaces it completely.
    cfOg({
      fonts: {
        sans: './fonts/inter-regular.woff',
        mono: './fonts/ibm-plex-mono.woff',
      },
      // Optional: pre-rasterize & pre-deflate a static SVG background
      // (file path, raw SVG string, or UTF-8 bytes) for the dirty-band fast path.
      background: './og-bg.svg',
    }),
    cloudflare(),
  ],
})
```

Add the virtual module types to `env.d.ts`:

```ts
/// <reference types="cf-og/vite/client" />
```

Render PNGs from your Worker:

```ts
// src/index.ts
import { ImageResponse } from 'virtual:cf-og'

export default {
  async fetch() {
    return new ImageResponse(
      `<div style="display:flex;flex-direction:column;justify-content:center;width:100vw;height:100vh;padding:72px;gap:20px;background:linear-gradient(180deg,#0f172a,#1e293b);">
         <h1 style="font-family:sans;font-size:44px;color:#f8fafc;-webkit-line-clamp:2;text-overflow:ellipsis;">Hello from cf-og</h1>
       </div>`,
      { width: 1200, height: 630 },
    )
  },
}
```

You can also pass JSX directly (React, Preact, or Hono JSX — no extra runtime dependencies required). See [`examples/jsx/`](https://github.com/NandkishorJadoun/cf-og/tree/main/examples/jsx).

When `background` is configured, requests whose `width × height` match the background dimensions automatically use the pre-compressed dirty-band fast path (pass `useTemplate: false` to bypass it).

## `virtual:cf-og` Exports

- `ImageResponse(input, options?)` — `Response` subclass accepting an HTML string or JSX element and returning `content-type: image/png` with `cache-control: public, immutable, no-transform, max-age=31536000` (switched to `no-cache, no-store` when `debug: true`, unless overridden).
- `renderer` — pre-bound `HtmlOgRenderer` with `render(input, options?)` and `memoryBytes()`.
- `wasm`, `atlas`, `meta` — generated assets; `template` is also exported when `background` is configured.

`ImageResponse` options: `width`, `height`, `debug`, `debugColor`, `useTemplate`, `timingHeaders` (sets `x-cf-og-*` / `x-cf-og-*-ms` and `Server-Timing`), `status`, `statusText`, `headers`.

## `cfOg()` Options

| Option | Default | Description |
|---|---|---|
| `fonts` | bundled Bitter 600 as `serif` | Map of family name → file path, `Uint8Array`, `ArrayBuffer`, or `{ src, weight?, sizes?, lineHeight?, letterSpacing? }` (default sizes: `16/20/24/32/44/60px`). Passing it replaces the default font. |
| `background` | — | SVG file path, raw SVG string, or UTF-8 bytes pre-rasterized into the dirty-band fast path. |
| `fallbackFonts` | — | Extra fonts for glyphs missing from primary fonts (e.g. `₹`, accented Latin). |
| `sprites` | — | Map of sprite name → SVG string, `{ svg, width }`, or raw RGBA image data. |
| `codepoints` | ASCII + currency + Latin-1 | Explicit Unicode codepoints to bake into the font atlas. |
| `alphaBits` | `8` | Glyph alpha precision (`4` or `8`). |
| `bandHeight` | `16` | Dirty-band DEFLATE height in pixels. |
| `maxWidth` / `maxHeight` | `1200` / `630` | Pre-allocated canvas bounds; requests cannot exceed these dimensions. |
| `virtualModuleId` | `'virtual:cf-og'` | Virtual module specifier exposed to app code. |
| `wasmModule` | `'cf-og/wasm'` | Module specifier used to import the Wasm binary. |
| `cacheDir` | `'node_modules/.cache/cf-og/vite'` | Content-hashed asset cache directory (watched inputs invalidate via HMR). |

## Supported HTML & CSS

The runtime compiler (`compileHtmlToRuntimeIR`) supports a focused, fast subset tailored for OG cards:

### Layout & Box Model
- `display: flex` (default for boxes), `flex-direction` (`row` / `column`), `flex-wrap` (`nowrap` / `wrap`)
- `gap`, `row-gap`, `column-gap`, `flex-grow`
- `align-items` (`start`, `flex-start`, `center`, `end`, `flex-end`, `stretch`)
- `justify-content` (`start`, `flex-start`, `center`, `end`, `flex-end`, `space-between`)
- `position` (`relative`, `absolute`), `left`, `top`, `width`, `height`, `max-width`, `max-height` (units: `px`, `%`, `em`, `rem`, `vw`, `vh`)
- `padding` and `margin` (1–4 value shorthands, `top`/`right`/`bottom`/`left`), `box-sizing` (`border-box` default, `content-box`)

### Visuals & Typography
- `background-color`, `background` (root-level 2-stop `linear-gradient` with angle or `to <side/corner>`)
- `color`, `opacity`, `border` (including `border-top` / `border-right` / `border-bottom` / `border-left` with per-side width, color, and style; omitted colors default to `currentColor`, transparent borders collapse to `0px`), `border-width` (1–4 values), `border-color` (1–4 values), `border-style`, `border-radius`
- Colors: `#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb()`, `rgba()`, `hsl()`, `hsla()`, `transparent`, `currentColor`, and all CSS Color Level 4 named keywords
- `font-family` (including fallback lists like `"Inter", sans-serif`), `font-size` (snaps to nearest pre-baked slot with deduplicated warnings when unbaked), `font-weight`, `line-height` (uses pre-baked font slot `lineHeight`; configure via `cfOg({ fonts })`, warns once if overridden at runtime), `letter-spacing` (`px` / `em` / `rem` / `normal`; non-zero values override baked slot default)
- `text-align` (`left`, `center`, `right`), `text-transform` (`none`, `uppercase`), `text-overflow: ellipsis`, `-webkit-line-clamp`

### Tags & Attributes
- Standard HTML tags only: `<div>`, `<span>`, `<p>`, `<h1>`–`<h3>`, `<text>`, `<br>`, `<img>`
- No custom `data-*` attributes — use standard CSS (`-webkit-line-clamp`, `text-overflow: ellipsis`, `text-transform: uppercase`, flex-wrap `<div>` + `<span>` pills)

### Current Limitations
- `linear-gradient` is supported on the root element only when no `background` SVG is active
- No runtime font decoding, remote image fetching, or RTL/complex shaping

## License

MIT
