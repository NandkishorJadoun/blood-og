import { describe, expect, it } from 'vitest'
import { ensureResvg } from '../src/build/resvg.js'

describe('ensureResvg', () => {
  it('initializes resvg-wasm once under concurrent calls', async () => {
    const [a, b, c] = await Promise.all([
      ensureResvg(),
      ensureResvg(),
      ensureResvg(),
    ])
    expect(a).toBe(b)
    expect(b).toBe(c)
  })
})
