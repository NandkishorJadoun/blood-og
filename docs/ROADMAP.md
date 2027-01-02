# cf-og Roadmap

Planned follow-ups to bring `cf-og` closer to [`workers-og`](https://github.com/kvnang/workers-og) while staying within Cloudflare Workers' Free-plan **10 ms CPU limit**. See [DESIGN.md](./DESIGN.md) for the current architecture and binary formats.

## CSS/HTML Parity in `ir-compiler.ts`

- [x] `margin` support (TRBL + shorthands)
- [x] Full CSS named colors
- [x] `hsl()` / `hsla()`
- [x] Directional borders (`border-top`, `border-bottom`, `border-left`, `border-right`)
- [x] Mixed inline text (`<div>Hello <span>world</span></div>`) *(string runs in boxes become implicit `text` children; nested elements inside text tags flatten to plain text)*
- [ ] Element-level `linear-gradient` (currently root-only when no `background` SVG is active)

## Dynamic HTML CPU Budget on Workers Free (10 ms)

- [ ] Cache generated background bands inside `createHtmlRenderer` keyed by `(width, height, bgColor, gradient)` so `1200×630` diagonal gradients don't re-encode all 40 bands on every request

## Later

- [ ] Scaled glyph rendering (high-res or SDF/MSDF atlas) so arbitrary `font-size` values don't snap to the nearest pre-baked slot
- [ ] Opt-in `<img src="data:image/png;base64,...">` decoding helper
- [ ] Optional `cf-og/jsx-runtime` subpath (React/Preact/Hono JSX input already works in `ImageResponse`)
- [ ] Optional `cf-og/rspack` adapter reusing `prepareCfOgAssets()` and `generateVirtualModuleSource()` from `cf-og/vite`
- [ ] Optional Tailwind support (zero runtime cost on Workers): map a `tw` / `class` utility subset to inline styles, and optionally integrate with `tailwindcss` / `@tailwindcss/vite` at build time to resolve theme tokens (warning/ignoring unsupported classes like `grid`, shadows, radial gradients, or responsive breakpoints)
