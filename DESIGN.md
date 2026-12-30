# blood-og Library Design

`blood-og` is a standalone, reusable Open Graph PNG renderer with `workers-og`-inspired ergonomics built for Cloudflare Workers' Free-plan **10 ms CPU limit**.

To keep warm render time at **~2 ms CPU on Workers Free** (~0.95 ms locally on V8) with **zero per-request heap allocations**, all HTML/SVG chrome rendering, font decoding, and glyph rasterization run **at build time**. At request time, the Blood `wasm32` engine is a pure data-driven binary blitter + fast LZ77 fixed-Huffman PNG encoder.

## Explicit Non-Goals (Out of Scope)

- Arbitrary runtime HTML/CSS/SVG layout or parsing
- Runtime font decoding (`.woff`/`.ttf`/`.otf`)
- `format: "svg"` output
- Remote emoji fetching at request time
- Per-request dynamic multi-color gradients

## Package Exports

- **`blood-og`** (runtime, zero Node dependencies, Workers-compatible):
  - `new ImageResponse(compiledTemplate, values, options?)` — extends Web `Response`, sets `Content-Type: image/png`, supports `{ status, headers, debug }`.
  - `createRenderer(compiledTemplate)` — creates/caches a reusable Wasm instance + static buffers once per isolate.
- **`blood-og/build`** (build-time, Node/Bun):
  - `loadGoogleFont({ family, weight, text?, cacheDir? })` — fetches Google Fonts via legacy `User-Agent` to obtain `.ttf`/`.woff` bytes and caches them on disk.
  - `compileTemplate(input)` — accepts a template definition (background SVG chrome, palette theme, fonts, groups, and named slots) and emits `template.bin`, `palette.bin`, `atlas.bin`, `manifest.bin`, and optional JS/TS wrapper files.
- **`blood-og` CLI** (`bin/blood-og.mjs`):
  - `blood-og compile <config.mjs> --out <dir>`

## Binary Asset Format

A compiled template produces four flat binary assets (all little-endian integers):

1. **`template.bin`** — `height * (1 + width)` bytes. Pre-baked 8-bit indexed card chrome with PNG filter byte `0` (`None`) at column 0 of every row.
2. **`palette.bin`** — `768` bytes (`256 × 3` RGB triplets):
   - Indices `0..127`: 8 pre-blended **16-step anti-aliasing ramps** (single-instruction LUT lookup at runtime, zero alpha math)
   - Indices `128..134`: exact solid theme tokens (`page`, `surface`, `line`, `lineSoft`, `accent`, `accentSoft`, `onAccent`)
   - Indices `135..255`: quantized static chrome colors (radial glow, drop shadow, badges)
3. **`atlas.bin`** — magic `"BOGA"` (`0x41474F42`), font table (16 B/slot), glyph table (12 B/glyph with exact SFNT `hmtx` advances), and tightly cropped 4-bit alpha bitmaps (2 pixels/byte).
4. **`manifest.bin`** — magic `"BOGM"` (`0x4D474F42`), version `1`:
   - Header (24 B): `magic`, `version`, `width`, `height`, `slot_count`, `group_count`, `debug_ramp_base`, `debug_line_idx`, `reserved`
   - Group table (`12` B each): `{ x: i16, y_min: i16, y_max: i16, align: u8, pad: u8, reserved: u32 }` — enables vertical auto-centering of stacked slots (e.g. optional subtitle + wrapping title + description)
   - Slot table (`40` B each):
     - `kind`: `0 = TEXT`, `1 = PILL_TEXT`, `2 = PILL_LIST`, `3 = RECT`
     - `flags`: bit 0 `UPPERCASE`, bit 1 `HAS_BORDER`, bit 2 `HIDE_IF_EMPTY`, bit 3 `FLOW_VERTICAL`
     - `align`: `0 = left`, `1 = center`, `2 = right`
     - `max_lines`, `group_id`, `font_slot`, `ramp_base`, `bg_idx`, `bg_aa_ramp`, `border_idx`, `border_aa_ramp`, `radius`
     - `x`, `y`, `max_width`, `height`, `pad_x`, `gap`, `letter_spacing_q8`, `baseline_offset`
     - `alt_font_1`, `alt_font_2`, `alt_len_1`, `alt_len_2` (dynamic font-size stepping for long titles)

## Dynamic Request Payload

Passed to exported `og_render(raw, template, palette, atlas, manifest, payload, out, crc_table, hash) -> u32`:

- `flags: u8` (bit 0 = `debug`, draws crisp bounding-box outlines around active slots)
- `slot_count: u8`
- For each slot `0..slot_count`: `len: u16 LE` + UTF-8 bytes (`PILL_LIST` items separated by ASCII `0x1F`)

Zero JSON parsing, zero heap allocations, zero app-specific coordinates or colors hardcoded in Blood.

## Runtime Invariants

- Wasm exports zero imports; all buffers are allocated once per isolate via `blood_alloc`.
- Linear memory growth after isolate initialization is **0 B**.
- Output is a valid 8-bit indexed PNG (color type 3, filter type 0, IEEE CRC-32 LUT, chunked Adler-32, fast LZ77 + fixed-Huffman deflate).
