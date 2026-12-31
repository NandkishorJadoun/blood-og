# cf-og Follow-up Roadmap

Planned follow-up PRs to bring `cf-og` closer to [`workers-og`](https://github.com/kvnang/workers-og) while staying within Cloudflare Workers' Free-plan **10 ms CPU limit**. See [DESIGN.md](./DESIGN.md) for the current binary format and rendering architecture.

## Next PR — CSS/HTML parity in `ir-compiler.ts`

Biggest step closer to `workers-og` authoring ergonomics:

- [ ] `margin` support (TRBL + shorthands)
- [ ] Full CSS named colors + `hsl()` / `hsla()`
- [ ] Directional borders (`border-top`, `border-bottom`, `border-left`, `border-right`) for dividers
- [ ] Mixed inline text (`<div>Hello <span>world</span></div>`)
- [ ] Element-level `linear-gradient` (currently root-only in template-less mode)

## Follow-up — Dynamic HTML CPU budget on Workers Free (10 ms)

- [ ] Cache generated background bands inside `createHtmlRenderer` keyed by `(width, height, bgColor, gradient)` so `1200×630` diagonal gradients don't re-encode all 40 bands on every request

## Later / Separate PRs

- [ ] Scaled glyph rendering (high-res or SDF/MSDF atlas) so arbitrary `font-size` values don't snap to the nearest pre-baked slot
- [ ] Opt-in `<img src="data:image/png;base64,...">` / image decoding helper beyond `data-sprite`
- [ ] Optional `cf-og/jsx-runtime` (wrapping internal `h()`) if JSX syntax is desired
- [ ] Optional `cf-og/rspack` adapter reusing `prepareCfOgAssets()` and `generateVirtualModuleSource()` from `cf-og/vite`
