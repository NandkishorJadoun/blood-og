# cf-og Roadmap

Planned follow-ups to bring `cf-og` closer to [`workers-og`](https://github.com/kvnang/workers-og) while staying within Cloudflare Workers' Free-plan **10 ms CPU limit**. See [DESIGN.md](./DESIGN.md) for the current architecture and binary formats.

## CSS/HTML Parity in `ir-compiler.ts`

- [x] `margin` support (TRBL + shorthands)
- [x] Full CSS named colors
- [ ] `hsl()` / `hsla()`
- [ ] Directional borders (`border-top`, `border-bottom`, `border-left`, `border-right`)
- [ ] Mixed inline text (`<div>Hello <span>world</span></div>`)
- [ ] Element-level `linear-gradient` (currently root-only when no `background` SVG is active)

## Dynamic HTML CPU Budget on Workers Free (10 ms)

- [ ] Cache generated background bands inside `createHtmlRenderer` keyed by `(width, height, bgColor, gradient)` so `1200×630` diagonal gradients don't re-encode all 40 bands on every request

## Later

- [ ] Scaled glyph rendering (high-res or SDF/MSDF atlas) so arbitrary `font-size` values don't snap to the nearest pre-baked slot
- [ ] Opt-in `<img src="data:image/png;base64,...">` decoding helper beyond `data-sprite`
- [ ] Optional `cf-og/jsx-runtime` subpath (React/Preact/Hono JSX input already works in `ImageResponse`)
- [ ] Optional `cf-og/rspack` adapter reusing `prepareCfOgAssets()` and `generateVirtualModuleSource()` from `cf-og/vite`
