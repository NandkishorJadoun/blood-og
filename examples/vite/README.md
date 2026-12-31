# Vite example (`cf-og/vite`)

Shows the zero-boilerplate Cloudflare Vite setup using `virtual:cf-og`:

- `vite.config.ts` — configures `cfOg({ fonts })` alongside `cloudflare()` from `@cloudflare/vite-plugin` (uses default `16/20/24/32/44/60px` font slots, content-hashed cache in `.cache/cf-og/vite`, and HMR invalidation on font/background edits).
- `src/index.ts` — imports `{ ImageResponse } from "virtual:cf-og"` and renders dynamic HTML/CSS directly.
- `env.d.ts` — references built-in `cf-og/vite/client` types for `virtual:cf-og`.

To use the pre-compressed dirty-band `<6 ms` fast path with the exact same `new ImageResponse(html, { width, height })` call site, pass `background: "./og-bg.svg"` (or a raw SVG string) in `cfOg({ ... })`.
