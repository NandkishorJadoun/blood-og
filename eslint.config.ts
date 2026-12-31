// @ts-check
import antfu from '@antfu/eslint-config'

export default antfu(
  {
    type: 'lib',
    pnpm: true,
    ignores: [
      'core/**',
      'assets/**',
      'docs/**',
      'examples/**',
      '**/*.wasm',
      '**/dist/**',
      '**/.cache/**',
      '**/.cloudflare/**',
      '**/.wrangler/**',
      '**/__snapshots__/**',
    ],
  },
  {
    files: ['bench/**/*.ts'],
    rules: {
      'antfu/no-import-dist': 'off',
      'antfu/no-top-level-await': 'off',
      'no-console': 'off',
    },
  },
  {
    files: ['packages/*/test/**/*.ts'],
    rules: {
      'antfu/no-import-dist': 'off',
    },
  },
)
