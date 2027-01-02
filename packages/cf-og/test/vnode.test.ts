import type { OgVNode } from '../src/index.js'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { createHtmlRenderer, ImageResponse } from '../dist/index.js'
import {
  compileHtmlToRuntimeIR,
  compileVNodeToRuntimeIR,
  normalizeVNodeToElementNode,
} from '../src/ir-compiler.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const wasmPath = path.resolve(__dirname, '../dist/cf_og.wasm')
const outDir = path.resolve(__dirname, '../../../assets/fixtures')

const wasmModule = new WebAssembly.Module(fs.readFileSync(wasmPath))
const atlas = fs.readFileSync(path.join(outDir, 'atlas.bin'))
const meta = JSON.parse(fs.readFileSync(path.join(outDir, 'meta.json'), 'utf8'))

const Fragment = Symbol.for('react.fragment')

describe('jSX / VNode normalizer', () => {
  it('normalizes basic tags, nested flex layouts, img, and br', () => {
    const node = normalizeVNodeToElementNode({
      type: 'div',
      props: {
        style: {
          'display': 'flex',
          'flexDirection': 'column',
          'background-color': '#0f172a',
          'padding': '48px',
        },
        children: [
          {
            type: 'h1',
            props: {
              style: 'font-size: 44px; color: #f8fafc;',
              children: [
                'Line 1',
                { type: 'br', props: {} },
                'Line 2',
              ],
            },
          },
          {
            type: 'span',
            props: {
              style: {
                textTransform: 'uppercase',
                WebkitLineClamp: 2,
                textOverflow: 'ellipsis',
              },
              children: 'Badge',
            },
          },
          {
            type: 'img',
            props: {
              width: 48,
              height: 48,
            },
          },
        ],
      },
    })

    expect(node.type).toBe('box')
    expect(node.props.style).toEqual({
      display: 'flex',
      flexDirection: 'column',
      backgroundColor: '#0f172a',
      padding: '48px',
    })
    expect(node.children).toHaveLength(3)

    const h1 = node.children[0] as typeof node
    expect(h1.type).toBe('text')
    expect(h1.props.style).toEqual({ fontSize: '44px', color: '#f8fafc' })
    expect(h1.children).toEqual(['Line 1', '\n', 'Line 2'])

    const badge = node.children[1] as typeof node
    expect(badge.type).toBe('text')
    expect(badge.props.style).toEqual({
      textTransform: 'uppercase',
      WebkitLineClamp: 2,
      textOverflow: 'ellipsis',
    })

    const img = node.children[2] as typeof node
    expect(img.type).toBe('image')
    expect(img.props.width).toBe(48)
    expect(img.props.height).toBe(48)
  })

  it('invokes stateless function components and flattens React fragments', () => {
    const Pill = ({ label }: { label: string }): OgVNode => ({
      type: 'span',
      props: { children: label },
    })

    const Card = ({ tags }: { tags: string[] }): OgVNode => ({
      type: 'div',
      props: {
        children: {
          type: Fragment,
          props: {
            children: tags.map(tag => ({
              type: Pill,
              props: { label: tag },
            })),
          },
        },
      },
    })

    const node = normalizeVNodeToElementNode({
      type: Card,
      props: {
        tags: ['cf-og', 'wasm'],
      },
    })

    expect(node.type).toBe('box')
    expect(node.children).toHaveLength(2)
    expect(node.children[0]).toMatchObject({
      type: 'text',
      children: ['cf-og'],
    })
    expect(node.children[1]).toMatchObject({
      type: 'text',
      children: ['wasm'],
    })
  })

  it('flattens nested arrays, converts numbers, preserves spaces, and skips null/bool/undefined', () => {
    const node = normalizeVNodeToElementNode({
      type: 'div',
      props: {
        children: [
          null,
          undefined,
          false,
          true,
          [
            'Hello ',
            [42, ' ', null, false],
          ],
          'world',
        ],
      },
    })

    // All-text div is promoted to a text node just like HTML parsing
    expect(node.type).toBe('text')
    expect(node.children).toEqual(['Hello ', '42', ' ', 'world'])
  })

  it('supports empty-string fragment type', () => {
    const node = normalizeVNodeToElementNode({
      type: '',
      props: {
        children: [
          {
            type: 'span',
            props: { children: 'A' },
          },
          {
            type: 'span',
            props: { children: 'B' },
          },
        ],
      },
    })

    expect(node.type).toBe('box')
    expect(node.children).toHaveLength(2)
  })

  it('throws clear errors for async components and invalid inputs', () => {
    async function AsyncCard(): Promise<OgVNode> {
      return {
        type: 'div',
        props: { children: 'hi' },
      }
    }

    expect(() =>
      normalizeVNodeToElementNode({ type: AsyncCard, props: {} })).toThrow(/async component "AsyncCard" returning a Promise is not supported/i)

    expect(() =>
      normalizeVNodeToElementNode({} as unknown as OgVNode)).toThrow(/expected an HTML string or a JSX\/VNode element object/i)

    expect(() =>
      normalizeVNodeToElementNode({ type: 123 as unknown as string, props: {} })).toThrow(/unsupported JSX\/VNode element type/i)

    expect(() =>
      normalizeVNodeToElementNode(Promise.resolve({ type: 'div' }) as unknown as OgVNode)).toThrow(/async components returning a Promise are not supported/i)
  })
})

describe('vNode IR & Wasm render parity', () => {
  it('produces identical BOGF IR and PNG output as HTML with 0 B Wasm memory growth', async () => {
    const html = `
      <div style="display:flex;flex-direction:column;justify-content:center;width:100vw;height:100vh;padding:48px;background:linear-gradient(135deg, #0f172a, #1e3a8a);">
        <h1 style="font-family:newsreader;font-size:48px;color:#f8fafc;">Parity Card</h1>
        <p style="font-family:jakarta;font-size:24px;color:#cbd5e1;">HTML vs VNode</p>
      </div>
    `

    const vnode: OgVNode = {
      type: 'div',
      props: {
        style: {
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          width: '100vw',
          height: '100vh',
          padding: '48px',
          background: 'linear-gradient(135deg, #0f172a, #1e3a8a)',
        },
        children: [
          {
            type: 'h1',
            props: {
              style: {
                fontFamily: 'newsreader',
                fontSize: '48px',
                color: '#f8fafc',
              },
              children: 'Parity Card',
            },
          },
          {
            type: 'p',
            props: {
              style: {
                fontFamily: 'jakarta',
                fontSize: '24px',
                color: '#cbd5e1',
              },
              children: 'HTML vs VNode',
            },
          },
        ],
      },
    }

    const htmlIR = compileHtmlToRuntimeIR(html, { meta, width: 800, height: 420 })
    const vnodeIR = compileVNodeToRuntimeIR(vnode, { meta, width: 800, height: 420 })

    expect(vnodeIR.nodeCount).toBe(htmlIR.nodeCount)
    expect(vnodeIR.slotCount).toBe(htmlIR.slotCount)
    expect(vnodeIR.manifest).toEqual(htmlIR.manifest)
    expect(vnodeIR.payload).toEqual(htmlIR.payload)

    const renderer = createHtmlRenderer({
      wasm: wasmModule,
      atlas,
      meta,
      maxWidth: 1200,
      maxHeight: 630,
    })

    const memBefore = renderer.memoryBytes()
    const htmlRes = renderer.render(html, { width: 800, height: 420 })
    const vnodeRes = renderer.render(vnode, { width: 800, height: 420 })
    const memAfter = renderer.memoryBytes()

    expect(vnodeRes.png).toEqual(htmlRes.png)
    expect(memAfter - memBefore).toBe(0)

    const httpRes = new ImageResponse(vnode, {
      renderer,
      width: 800,
      height: 420,
      timingHeaders: true,
    })
    expect(httpRes.headers.get('content-type')).toBe('image/png')
    expect(new Uint8Array(await httpRes.arrayBuffer())).toEqual(htmlRes.png)
    expect(renderer.memoryBytes() - memBefore).toBe(0)
  })

  it('keeps a text-only root div VNode with linear-gradient unpromoted', () => {
    const node = normalizeVNodeToElementNode({
      type: 'div',
      props: {
        style: {
          width: '100vw',
          height: '100vh',
          color: '#f8fafc',
          background: 'linear-gradient(135deg, #0f172a, #1e3a8a)',
        },
        children: 'Hello',
      },
    })

    expect(node.type).toBe('box')
    expect(node.children).toHaveLength(1)
    const child = node.children[0]
    expect(typeof child).toBe('object')
    if (typeof child === 'object') {
      expect(child.type).toBe('text')
      expect(child.children).toEqual(['Hello'])
      expect(child.props.style?.color).toBe('#f8fafc')
    }
  })

  it('promotes text-only fragment roots and preserves mixed text/element children in VNodes', () => {
    const fragText = normalizeVNodeToElementNode({
      type: Fragment,
      props: {
        children: ['Hello ', 'world'],
      },
    })
    expect(fragText.type).toBe('text')
    expect(fragText.children).toEqual(['Hello ', 'world'])

    const mixedDiv = normalizeVNodeToElementNode({
      type: 'div',
      props: {
        style: { color: '#fff', fontSize: '18px' },
        children: [
          'Hello ',
          {
            type: 'span',
            props: { children: 'World' },
          },
          ' ',
          {
            type: 'strong',
            props: { children: '!' },
          },
        ],
      },
    })
    expect(mixedDiv.type).toBe('box')
    expect(mixedDiv.children).toHaveLength(3)
    expect(mixedDiv.children[0]).toMatchObject({
      type: 'text',
      props: {
        style: { color: '#fff', fontSize: '18px' },
      },
      children: ['Hello '],
    })
    expect(mixedDiv.children[1]).toMatchObject({
      type: 'text',
      children: ['World'],
    })
    expect(mixedDiv.children[2]).toMatchObject({
      type: 'text',
      children: ['!'],
    })

    const nestedText = normalizeVNodeToElementNode({
      type: 'p',
      props: {
        children: [
          'Hi ',
          {
            type: 'strong',
            props: { children: 'there' },
          },
        ],
      },
    })
    expect(nestedText.type).toBe('text')
    expect(nestedText.children).toEqual(['Hi ', 'there'])
  })
})
