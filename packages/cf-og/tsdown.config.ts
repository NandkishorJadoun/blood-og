import { defineConfig } from 'tsdown'
import { StaleGuardRecorder } from 'tsdown-stale-guard'

const shared = {
  format: ['esm'] as const,
  dts: true,
  sourcemap: true,
  clean: false,
  fixedExtension: false,
  target: 'es2024',
  platform: 'neutral' as const,
  plugins: [
    StaleGuardRecorder(),
  ],
}

export default defineConfig([
  {
    ...shared,
    entry: {
      index: 'src/index.ts',
      build: 'src/build.ts',
    },
    deps: {
      neverBundle: ['@resvg/resvg-wasm', /^node:/],
    },
  },
  {
    ...shared,
    entry: {
      vite: 'src/vite.ts',
    },
    // Keep ./build.js external so rolldown-plugin-dts leaves build.d.ts self-contained.
    deps: {
      neverBundle: [
        '@resvg/resvg-wasm',
        /^node:/,
        './build.js',
        './index.js',
      ],
    },
  },
])
