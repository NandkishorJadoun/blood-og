# Vite Example (`cf-og/vite`)

Minimal Cloudflare Workers + Vite setup using `virtual:cf-og`:

- `vite.config.ts` — configures `cfOg({ fonts })` alongside `cloudflare()` from `@cloudflare/vite-plugin` (defaults to `16/20/24/32/44/60px` font slots, content-hashed cache in `node_modules/.cache/cf-og/vite`, and HMR invalidation on font/background edits).
- `src/index.ts` — imports `{ ImageResponse } from "virtual:cf-og"` and renders dynamic HTML/CSS per request.
- `env.d.ts` — references `cf-og/vite/client` for `virtual:cf-og` types.

To enable the pre-compressed dirty-band fast path with the same `new ImageResponse(html, { width, height })` call site, set `background` in `vite.config.ts` to a path to your own SVG file or a raw SVG string.
