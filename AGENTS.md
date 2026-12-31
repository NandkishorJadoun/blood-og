# AGENTS.md

Non-obvious conventions and gotchas for the `cf-og` monorepo.

- **Dynamic HTML is the sole public authoring model**: `cf-og/vite` exposes `cfOg({ fonts, background })` and `virtual:cf-og` (`ImageResponse`, `renderer`, `wasm`, `atlas`, `meta`, and optional `template`). `background` is purely an optional pre-rasterized SVG dirty-band fast path — do not re-introduce slot-based `config` / `template` / `compiled` / `templateRenderer` APIs.
- **Bundler-agnostic internals**: Keep `createHtmlRenderer`, `buildFontAtlas`, `buildBackgroundTemplate`, `prepareCfOgAssets`, and `generateVirtualModuleSource` bundler-agnostic so other adapters can wrap them thinly.
- **Runtime stays zero-dependency**: `packages/cf-og/src/index.ts` and `ir-compiler.ts` must not import Node built-ins or external packages (must run directly on Cloudflare Workers, Node, and Bun).
- **Build-only deps stay optional**: `@resvg/resvg-wasm` lives in `optionalDependencies` and is lazy-loaded inside `ensureResvg()` in `packages/cf-og/src/build.ts`.
- **Keep `packages/cf-og/dist/cf_og.wasm` safe**: `packages/cf-og/tsdown.config.ts` sets `clean: false` so running `build:ts` alone never wipes the compiled Wasm binary.
- **Cloudflare config**: `playground/` uses `cloudflare.config.ts` with the unified `cf` CLI (not `wrangler.jsonc`).
- **Blood edits**: After changing `core/src/og.blood`, run `pnpm run check`, `cd core && ~/.blood/bin/blood lint --dead`, `pnpm run build:wasm`, and `pnpm run test` / `pnpm run bench:node` to verify `0 B` Wasm memory growth.
- **Tests**: Add focused tests under `packages/cf-og/test/` rather than expanding `bench/bench.ts`.
