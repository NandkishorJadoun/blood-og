# JSX Example (`cf-og/vite`)

Minimal Cloudflare Workers + Vite setup passing JSX directly into `new ImageResponse(...)` from `virtual:cf-og`:

- `vite.config.ts` — configures `cfOg({ fonts })` alongside `cloudflare()` from `@cloudflare/vite-plugin`.
- `src/index.tsx` — renders the same card as [`examples/vite`](../vite) using JSX, a stateless function component (`<Badge />`), and camelCase `style` objects.
- `tsconfig.json` — enables `"jsx": "react-jsx"`. Works with your existing React, Preact (`"jsxImportSource": "preact"`), or Hono JSX (`"jsxImportSource": "hono/jsx"`) setup with zero extra `cf-og` runtime dependencies.
- `env.d.ts` — references `cf-og/vite/client` for `virtual:cf-og` types.

To enable the pre-compressed dirty-band fast path, set `background` in `vite.config.ts` to a path to your own SVG file or a raw SVG string.
