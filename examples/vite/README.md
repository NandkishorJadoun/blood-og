# Vite example (`cf-og/vite`)

Shows the zero-boilerplate Vite setup using `virtual:cf-og`:

- `vite.config.ts` — configures `cfOg({ fonts })` (uses default `16/20/24/32/44/60px` font slots, content-hashed cache in `.cache/cf-og/vite`, and HMR invalidation on font/config edits).
- `src/index.ts` — imports `{ ImageResponse } from "virtual:cf-og"` and renders dynamic HTML/CSS directly.
- `env.d.ts` — references built-in `cf-og/vite/client` types for `virtual:cf-og`.

To also export `compiled` and `templateRenderer` for the pre-compiled `<6 ms` fast path, pass a `config` path (e.g. `config: "./og.config.mjs"`) or inline `template` spec in `vite.config.ts`.
