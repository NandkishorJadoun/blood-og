import { defineConfig } from 'tsdown'
import { StaleGuardRecorder } from 'tsdown-stale-guard'

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    build: 'src/build.ts',
    vite: 'src/vite.ts',
  },
  format: ['esm'],
  dts: true,
  sourcemap: true,
  clean: false,
  fixedExtension: false,
  target: 'es2024',
  platform: 'neutral',
  publint: true,
  deps: {
    neverBundle: ['@resvg/resvg-wasm', /^node:/],
  },
  plugins: [
    StaleGuardRecorder(),
  ],
})
