# cf-og v2 Design

`cf-og` is a standalone, reusable Open Graph PNG renderer with `workers-og`-inspired authoring ergonomics built for Cloudflare Workers' Free-plan **10 ms CPU limit**.

The v2 architecture uses a **Static/Dynamic Split + Mini-Flex Binary IR + Dirty-Band 24-bit RGB Truecolor Compositor**:
- At **build time**, static backgrounds, linear/radial gradients, shadows, SVG logos, and fixed chrome are rasterized via `@resvg/resvg-wasm`, sliced into horizontal bands, and pre-encoded into **byte-aligned DEFLATE sync-flush blocks** with per-band Adler-32 checksums. Dynamic elements authored as inline HTML+CSS (`templateHtml`) are compiled into a flat, BFS-ordered **Mini-Flex binary IR** (`BOGF`), and fonts (with fallback chains) plus curated RGBA sprites are compiled into a **sorted-codepoint atlas** (`BOGA` v2).
- At **request time**, the zero-import Blood `wasm32` engine performs a non-recursive 2-pass flexbox layout, copies static RGB pixels **only for dirty bands**, composites anti-aliased shapes/sprites/glyphs with exact Porter-Duff `source-over` blending (zero halos over gradients or glows), `memcpy`s clean pre-compressed DEFLATE blocks verbatim, deflates dirty bands with fast LZ77 fixed-Huffman + sync-flush, and combines Adler-32 checksums in **O(1)** via `adler32_combine`.

## Architecture

`cf-og` uses **dynamic per-request HTML/CSS rendering** (`new ImageResponse(html, options)`) as its single authoring model. An optional `background` SVG in `cfOg({ fonts, background })` pre-rasterizes static chrome into `template.bin` for the dirty-band DEFLATE fast path without changing the request-time call site.

## Explicit Non-Goals (Out of Scope)

- Full CSS / Yoga layout engine parity (e.g., CSS Grid, floats, arbitrary animations)
- Runtime font decoding (`.woff`/`.ttf`/`.otf`) — fonts are pre-baked into `atlas.bin`
- `format: "svg"` output
- Remote image or emoji fetching at request time
- Full complex text shaping (RTL/bidi/HarfBuzz ligatures)

## Package Exports

- **`cf-og`** (runtime, zero Node dependencies, Workers/Node/Bun compatible):
  - `new ImageResponse(html, options?)` — single `workers-og`-style API. Extends Web `Response`, defaults to `content-type: image/png` and immutable `cache-control` (disabled when `debug: true`).
  - `createHtmlRenderer(config)` — allocates all Wasm linear-memory buffers once per isolate for dynamic HTML/CSS rendering (with optional `template.bin` background reuse when dimensions match `meta.width × meta.height`, overridable via `useTemplate: false`).
- **`cf-og/build`** (build-time, Node/Bun, bundler-agnostic internal helpers):
  - `buildFontAtlas(spec)` — builds a standalone reusable `atlas.bin` + `meta` for dynamic HTML/CSS mode (no `template.bin` required).
  - `buildBackgroundTemplate(spec)` — pre-rasterizes and pre-deflates a static SVG background into a dirty-band `template.bin` (`"BOGT"` v2) for `createHtmlRenderer({ template })`.
  - `loadGoogleFont({ family, weight, text?, cacheDir? })` — disk-cached Google Fonts fetcher using legacy `User-Agent` to obtain `.ttf`/`.woff`.
  - `woffToSfnt`, `parseSfntMetrics`, `DEFAULT_CODEPOINTS`.
- **`cf-og/vite`** (public Vite plugin; zero runtime dependency on `vite`):
  - `cfOg(options)` — builds & content-hash caches `atlas.bin` (and optional `template.bin` from `background`), watches local font/background files for HMR, and exposes `virtual:cf-og` (`ImageResponse`, `renderer`, `wasm`, `atlas`, `meta`, and optional `template`).
  - Bundler-agnostic helpers (`prepareCfOgAssets`, `generateVirtualModuleSource`) shared so Rspack / esbuild adapters can be added as thin wrappers.

## Binary Asset Format (v2, all little-endian)

A compiled template produces three flat binary assets plus `meta.json`:

1. **`template.bin`** — magic `"BOGT"` (`0x54474F42`), version `2`:
   - Header (32 B): `magic`, `version`, `color_mode` (`0` = 24-bit RGB), `width`, `height`, `band_height` (default `16`), `band_count`, `raw_pixels_off`, `band_table_off`, `deflate_data_off`, `filter_mode` (`0` = None, `1` = Sub).
   - Tight RGB pixel buffer: `width * height * 3` bytes (no filter byte overhead).
   - Band table (`16` B/band): `{ deflate_off: u32, deflate_len: u32, adler32: u32, y_start: u16, y_count: u16 }`.
   - Concatenated pre-compressed band DEFLATE blocks: each band is independently compressed at level 9 with `Z_SYNC_FLUSH`, ending byte-aligned with `00 00 FF FF` (zero cross-band LZ77 or filter dependencies).

2. **`atlas.bin`** — magic `"BOGA"` (`0x41474F42`), version `2`:
   - Header (32 B): `magic`, `version`, `font_count`, `total_glyphs`, `font_table_off`, `glyph_table_off`, `sprite_count`, `sprite_table_off`, `pixel_data_off`.
   - Font table (`20` B/slot): `size`, `line_height`, `ascent`, `descent`, `space_adv_q4`, `letter_spacing_q8`, `first_glyph`, `glyph_count`.
   - Glyph table (`16` B/glyph, sorted ascending by `codepoint: u32` for **O(log N) binary search** in Wasm): `codepoint`, `pix_off`, `w`, `h`, `bx`, `by`, `adv_q4`, `flags` (bit 0 = 8-bit alpha, else 4-bit packed).
   - Sprite table (`16` B/sprite): `id`, `pix_off`, `w`, `h`, straight RGBA8 pixels.

3. **`manifest.bin`** — magic `"BOGF"` (`0x46474F42`), version `2`:
   - Header (32 B): `magic`, `version`, `color_mode`, `width`, `height`, `node_count`, `slot_count`, `root_count`, `band_height`, `debug_color_rgba`, `nodes_off`.
   - Flat BFS-ordered node array (`64` B/node): guarantees `parent_index < child_index` for all descendants AND contiguous direct children `[first_child .. first_child + child_count)`. Supports `BOX` (`0`), `TEXT` (`1`), `PILL_LIST` (`2`), `IMAGE` (`3`).
   - Layout properties: `flexDirection` (`row`/`column`), `flexWrap`, `gap_main`/`gap_cross`, `padding` (TRBL), `alignItems` (`start`/`center`/`end`/`stretch`), `justifyContent` (`start`/`center`/`end`/`space-between`), `flexGrow`, `position: absolute`, `width`/`height`/`maxWidth`/`maxHeight`, `borderWidth`, `borderRadius`, `fg_rgba`/`bg_rgba`/`border_rgba`, `opacity`, `maxLines`, explicit `\n`, ellipsis truncation (`…`), width-measured font-size stepping (`alt_font_1`/`alt_font_2`), `uppercase`, and `hideIfEmpty`.
   - Static UTF-8 string table appended immediately after nodes for JSX/HTML string literals.

## Dynamic Request Payload (`BOGP`)

Passed to exported `og_render(raw, template, atlas, manifest, payload, out, crc_table, hash, scratch, band_buf) -> u32`:

- Header (12 B): `magic = "BOGP"`, `flags` (bit 0 = `debug`), `reserved`, `slot_count: u16`, `override_count: u16`, `reserved`.
- Slots (`slot_count` entries): `kind: u8` (`0` = text, `1` = `0x1F`-delimited list, `2` = inline RGBA image `w:u16, h:u16, pixels`, `3` = atlas sprite index `u16`), `len: u32 LE`, `data`.
- Per-node style overrides (`override_count` × 8 B): `node_idx: u16`, `prop: u8` (`visible`, `fg_rgba`, `bg_rgba`, `border_rgba`, `opacity`, `sprite`), `val: 4 B`.

## Dirty-Band PNG Encoding & Runtime Invariants

- Clean bands are copied directly as pre-compressed byte-aligned DEFLATE blocks (`00 00 FF FF` sync-flush).
- Dirty bands are filtered (`None` or `Sub`), scanned for Adler-32, and compressed with fast LZ77 (`row_stride` + `dist=3`/`dist=1` + 8K hash4) + fixed-Huffman deflate ending in `00 00 FF FF`.
- After the final band, a 5-byte empty `BFINAL=1` stored block (`01 00 00 FF FF`) closes the zlib stream, followed by the big-endian Adler-32 combined in **O(1)** via `adler32_combine`.
- Wasm module has **zero imports**. Linear memory growth after isolate init is **0 B**.
