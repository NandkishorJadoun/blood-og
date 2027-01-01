# cf-og Design

`cf-og` is a standalone Open Graph PNG renderer with `workers-og`-inspired ergonomics built for Cloudflare Workers' Free-plan **10 ms CPU limit**.

The architecture uses a **Static/Dynamic Split + Mini-Flex Binary IR + Dirty-Band 24-bit RGB Truecolor Compositor**:
- At **build time**, fonts (with optional fallback chains) and curated RGBA sprites are rasterized via `@resvg/resvg-wasm` into a **sorted-codepoint atlas** (`BOGA` v2). When an optional `background` SVG is provided, it is rasterized, sliced into horizontal bands, and pre-encoded into **byte-aligned DEFLATE sync-flush blocks** (`BOGT` v2) with per-band Adler-32 checksums.
- At **request time**, the zero-dependency HTML/CSS parser compiles per-request HTML into a flat, BFS-ordered **Mini-Flex binary IR** (`BOGF` v2) plus request payload (`BOGP`). The zero-import Blood `wasm32` engine runs a non-recursive 2-pass flexbox layout, copies static RGB pixels **only for dirty bands**, composites anti-aliased shapes/sprites/glyphs with exact Porter-Duff `source-over` blending, `memcpy`s clean pre-compressed DEFLATE blocks verbatim, deflates dirty bands with fast LZ77 fixed-Huffman + sync-flush, and combines Adler-32 checksums in **O(1)** via `adler32_combine`.

## Authoring Model

Dynamic per-request HTML/CSS rendering (`new ImageResponse(html, options)`) is the sole public authoring model. An optional `background` SVG in `cfOg({ fonts, background })` pre-rasterizes static chrome into `template.bin` for the dirty-band DEFLATE fast path without changing the request-time call site.

## Explicit Non-Goals

- Full CSS / Yoga layout engine parity (e.g. CSS Grid, floats, arbitrary animations)
- Runtime font decoding (`.woff`/`.ttf`/`.otf`) — fonts are pre-baked into `atlas.bin`
- `format: "svg"` output
- Remote image or emoji fetching at request time
- Full complex text shaping (RTL/bidi/HarfBuzz ligatures)

## Package Exports

- **`cf-og`** (runtime, zero dependencies; Workers/Node/Bun compatible):
  - `new ImageResponse(html, options?)` — `Response` subclass defaulting to `content-type: image/png` and immutable `cache-control` (disabled when `debug: true`).
  - `createHtmlRenderer(config)` — pre-allocates Wasm linear-memory buffers once per isolate with a 256 KB output buffer that grows once only on overflow (automatically uses `template.bin` when request dimensions match `meta.width × meta.height`, overridable via `useTemplate: false`).
  - `compileHtmlToRuntimeIR(html, options?)` — zero-dependency HTML/CSS → `BOGF`/`BOGP` compiler.
- **`cf-og/build`** (build-time, Node/Bun):
  - `buildFontAtlas(spec)` — builds standalone `atlas.bin` + `meta` for dynamic HTML/CSS rendering.
  - `buildBackgroundTemplate(spec)` — pre-rasterizes and pre-deflates a static SVG background into `template.bin` (`BOGT` v2).
  - `loadGoogleFont({ family, weight, text?, cacheDir? })` — disk-cached Google Fonts fetcher.
  - `woffToSfnt`, `parseSfntMetrics`, `DEFAULT_CODEPOINTS`.
- **`cf-og/vite`** (Vite plugin; zero runtime dependency on `vite`):
  - `cfOg(options)` — content-hash caches `atlas.bin` (and optional `template.bin`), watches local font/background files for HMR, and exposes `virtual:cf-og`.
  - Bundler-agnostic helpers: `prepareCfOgAssets`, `generateVirtualModuleSource`.
- **`cf-og/vite/client`** — TypeScript declarations for `virtual:cf-og`.
- **`cf-og/wasm`** — compiled Blood `wasm32` binary (`cf_og.wasm`).

## Binary Asset Formats (v2, little-endian)

1. **`template.bin`** — magic `"BOGT"` (`0x54474F42`), version `2` (optional):
   - Header (32 B): `magic`, `version`, `color_mode` (`0` = 24-bit RGB), `width`, `height`, `band_height` (default `16`), `band_count`, `raw_pixels_off`, `band_table_off`, `deflate_data_off`, `filter_mode` (`0` = None, `1` = Sub).
   - Tight RGB pixel buffer: `width * height * 3` bytes (no filter byte overhead).
   - Band table (`16` B/band): `{ deflate_off: u32, deflate_len: u32, adler32: u32, y_start: u16, y_count: u16 }`.
   - Concatenated pre-compressed band DEFLATE blocks: each band is independently compressed at level 9 with `Z_SYNC_FLUSH`, ending byte-aligned with `00 00 FF FF` (no cross-band LZ77 or filter dependencies).

2. **`atlas.bin`** — magic `"BOGA"` (`0x41474F42`), version `2`:
   - Header (32 B): `magic`, `version`, `font_count`, `total_glyphs`, `font_table_off`, `glyph_table_off`, `sprite_count`, `sprite_table_off`, `pixel_data_off`.
   - Font table (`20` B/slot): `size`, `line_height`, `ascent`, `descent`, `space_adv_q4`, `letter_spacing_q8`, `first_glyph`, `glyph_count`.
   - Glyph table (`16` B/glyph, sorted ascending by `codepoint: u32` for **O(log N) binary search** in Wasm): `codepoint`, `pix_off`, `w`, `h`, `bx`, `by`, `adv_q4`, `flags` (bit 0 = 8-bit alpha, else 4-bit packed).
   - Sprite table (`16` B/sprite): `id`, `pix_off`, `w`, `h`, straight RGBA8 pixels.

3. **Runtime IR manifest** — magic `"BOGF"` (`0x46474F42`), version `2`:
   - Generated per request by `compileHtmlToRuntimeIR` directly into Wasm linear memory (no static `manifest.bin` required).
   - Header (32 B): `magic`, `version`, `color_mode`, `width`, `height`, `node_count`, `slot_count`, `root_count`, `band_height`, `debug_color_rgba`, `nodes_off`, `flags`.
   - Flat BFS-ordered node array (`64` B/node): guarantees `parent_index < child_index` and contiguous direct children `[first_child .. first_child + child_count)`. Supports `BOX` (`0`), `TEXT` (`1`), `PILL_LIST` (`2`), `IMAGE` (`3`).
   - Layout properties: `flexDirection` (`row`/`column`), `flexWrap`, `gap_main`/`gap_cross`, `padding` (TRBL), `alignItems` (`start`/`center`/`end`/`stretch`), `justifyContent` (`start`/`center`/`end`/`space-between`), `flexGrow`, `flexShrink`, `position: absolute`, `width`/`height`/`maxWidth`/`maxHeight`, `borderWidth`, `borderRadius`, `fg_rgba`/`bg_rgba`/`border_rgba`, `opacity`, `maxLines`, explicit `\n`, ellipsis truncation (`…`), width-measured font-size stepping (`alt_font_1`/`alt_font_2`), `uppercase`, and `hideIfEmpty`.
   - Static UTF-8 string table appended immediately after nodes.

## Request Payload (`BOGP`)

Passed to exported `og_render(raw, template, atlas, manifest, payload, out, crc_table, hash, scratch, band_buf) -> u32` (returns `0` on invalid input, `0xFFFFFFFF` if `out` overflows):

- Header (12 B): `magic = "BOGP"`, `flags` (bit 0 = `debug`), `reserved`, `slot_count: u16`, `override_count: u16`, `reserved`.
- Slots (`slot_count` entries): `kind: u8` (`0` = text, `1` = `0x1F`-delimited list, `2` = inline RGBA image `w:u16, h:u16, pixels`, `3` = atlas sprite index `u16`), `len: u32 LE`, `data`.
- Per-node style overrides (`override_count` × 8 B): `node_idx: u16`, `prop: u8` (`visible`, `fg_rgba`, `bg_rgba`, `border_rgba`, `opacity`, `sprite`), `val: 4 B`.

## Dirty-Band PNG Encoding & Runtime Invariants

- Clean bands are copied directly as pre-compressed byte-aligned DEFLATE blocks (`00 00 FF FF` sync-flush).
- Dirty bands are filtered (`None` or `Sub`), scanned for Adler-32, and compressed with fast LZ77 (`row_stride` + `dist=3`/`dist=1` + 8K hash4) + fixed-Huffman deflate ending in `00 00 FF FF`.
- After the final band, a 5-byte empty `BFINAL=1` stored block (`01 00 00 FF FF`) closes the zlib stream, followed by the big-endian Adler-32 combined in **O(1)** via `adler32_combine`.
- The Wasm module has **zero imports**. Linear memory growth on normal renders is **0 B** (the output buffer starts at 256 KB and grows once to the worst-case cap only if a rendered PNG overflows it).
