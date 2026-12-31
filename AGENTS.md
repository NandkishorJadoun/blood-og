# AGENTS.md

Guidelines for coding agents working in the `cf-og` monorepo.

## Repository Layout

```text
core/                 # Blood wasm32 rendering engine (package.blood, src/og.blood)
packages/cf-og/       # Published npm package (`cf-og`)
  bin/cf-og.mjs       # CLI (`cf-og compile <config.mjs> [--out <dir>]`)
  src/                # TypeScript source (index.ts, build.ts, ir-compiler.ts)
  test/               # Vitest unit & integration tests
  dist/               # Built ESM JS, .d.ts, sourcemaps, and cf_og.wasm (gitignored)
  tsdown.config.ts    # Bundler config (keep `clean: false` so cf_og.wasm is preserved)
playground/           # Private demo Cloudflare Worker (`@cf-og/playground`) using `cf` CLI
bench/bench.mjs       # End-to-end latency, memory-growth, and PNG verification benchmark
examples/             # Example template compiler configs
assets/               # Sample fonts and compiled template output (template/atlas/manifest.bin)
docs/DESIGN.md        # Binary format (`BOGT`/`BOGA`/`BOGF`/`BOGP`), Mini-Flex IR, and pipeline spec
```

## Common Commands

- Install deps: `pnpm install`
- Check Blood engine: `pnpm run check` (or `cd core && ~/.blood/bin/blood lint --dead`)
- Build Blood Wasm: `pnpm run build:wasm` (outputs `packages/cf-og/dist/cf_og.wasm`)
- Build TS package: `pnpm run build:ts` (runs `tsdown` in `packages/cf-og/`)
- Build all: `pnpm run build`
- Typecheck: `pnpm run typecheck`
- Tests: `pnpm run test` (Vitest)
- Full CI check: `pnpm run ci`
- Benchmark: `pnpm run bench:node` (or `pnpm run bench` with Bun)
- Dry-run npm tarball: `pnpm --filter cf-og pack --dry-run`
- Local Worker dev: `pnpm run dev` (`cf dev` in `playground/`)

## Architecture & Conventions

- **Runtime stays zero-dependency**: `packages/cf-og/src/index.ts` and `ir-compiler.ts` must not import Node built-ins or external packages so `cf-og` runs directly on Cloudflare Workers, Node, and Bun.
- **Build-only deps stay optional**: `@resvg/resvg-wasm` is in `optionalDependencies` and lazy-loaded inside `ensureResvg()` in `packages/cf-og/src/build.ts`.
- **Keep `packages/cf-og/dist/cf_og.wasm` safe**: `tsdown.config.ts` uses `clean: false` so running `build:ts` alone never wipes the compiled Wasm binary.
- **Cloudflare config**: `playground/` uses `cloudflare.config.ts` with the unified `cf` CLI (not `wrangler.jsonc`).
- **Blood checks**: After editing `core/src/og.blood`, run `blood check`, `blood lint --dead`, `pnpm run build:wasm`, and `pnpm run test` / `pnpm run bench:node` to verify `0 B` Wasm memory growth.
- **Tests**: Prefer adding focused tests under `packages/cf-og/test/` rather than expanding `bench/bench.mjs`.
