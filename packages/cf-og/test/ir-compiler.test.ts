import { describe, expect, it } from 'vitest'
import {
  compileHtmlToRuntimeIR,
  compileTreeToIR,
  MANIFEST_MAGIC,
  normalizeVNodeToTree,
  parseBorder,
  parseColorRgba,
  parseFontFamilyList,
  parseInlineStyle,
  parseLinearGradient,
  parseLineHeight,
  parseMargin,
  parsePadding,
  parsePx,
  parseTemplateHtml,
} from '../src/ir-compiler.js'

describe('cSS parsing helpers', () => {
  it('parses hex, short hex, rgba(), and transparent colors (little-endian RGBA)', () => {
    expect(parseColorRgba('#ff0000')).toBe(0xFF0000FF)
    expect(parseColorRgba('#0f0')).toBe(0xFF00FF00)
    expect(parseColorRgba('#11223380')).toBe(0x80332211)
    expect(parseColorRgba('transparent')).toBe(0x00000000)
    expect(parseColorRgba('rgba(255, 0, 128, 0.5)')).toBe(0x808000FF)
  })

  it('parses 2-stop linear gradients', () => {
    const grad = parseLinearGradient('linear-gradient(135deg, #0f172a, #1e3a8a)')
    expect(grad).not.toBeNull()
    expect(grad?.angle).toBe(135)
    expect(grad?.c0).toBe(parseColorRgba('#0f172a'))
    expect(grad?.c1).toBe(parseColorRgba('#1e3a8a'))
    expect(parseLinearGradient('solid red')).toBeNull()
  })

  it('parses pixel and viewport lengths', () => {
    expect(parsePx('42px')).toBe(42)
    expect(parsePx('100vw', 0, { canvasW: 1200, canvasH: 630 })).toBe(1200)
    expect(parsePx('50vh', 0, { canvasW: 1200, canvasH: 630 })).toBe(315)
    expect(parsePx(undefined, 12)).toBe(12)
  })

  it('parses shorthand padding and borders', () => {
    expect(parsePadding({ padding: '10px 20px' })).toEqual({
      top: 10,
      right: 20,
      bottom: 10,
      left: 20,
    })
    expect(parseBorder({ border: '2px solid #ded7ca' })).toEqual({
      width: 2,
      rgba: parseColorRgba('#ded7ca'),
    })
  })

  it('parses inline style declarations into camelCase keys', () => {
    expect(parseInlineStyle('display: flex; flex-direction: column; font-size: 24px;')).toEqual({
      display: 'flex',
      flexDirection: 'column',
      fontSize: '24px',
    })
  })

  it('parses CSS Color Level 4 named keywords and currentColor in borders', () => {
    expect(parseColorRgba('red')).toBe(0xFF0000FF)
    expect(parseColorRgba('blue')).toBe(0xFFFF0000)
    expect(parseColorRgba('green')).toBe(0xFF008000)
    expect(parseColorRgba('rebeccapurple')).toBe(0xFF993366)
    expect(parseColorRgba('cornflowerblue')).toBe(0xFFED9564)
    expect(parseColorRgba('  CRIMSON  ')).toBe(0xFF3C14DC)
    expect(parseColorRgba('grey')).toBe(parseColorRgba('gray'))
    expect(parseBorder({ border: '2px solid rebeccapurple' })).toEqual({
      width: 2,
      rgba: parseColorRgba('rebeccapurple'),
    })
    expect(parseBorder({ border: '3px dashed currentColor' }, 'gold')).toEqual({
      width: 3,
      rgba: parseColorRgba('gold'),
    })
  })

  it('parses shorthand and TRBL margins', () => {
    expect(parseMargin({ margin: '10px' })).toEqual({
      top: 10,
      right: 10,
      bottom: 10,
      left: 10,
    })
    expect(parseMargin({ margin: '10px 20px' })).toEqual({
      top: 10,
      right: 20,
      bottom: 10,
      left: 20,
    })
    expect(parseMargin({ margin: '10px 20px 30px' })).toEqual({
      top: 10,
      right: 20,
      bottom: 30,
      left: 20,
    })
    expect(parseMargin({ margin: '1px 2px 3px 4px', marginTop: '12px' })).toEqual({
      top: 12,
      right: 2,
      bottom: 3,
      left: 4,
    })
    expect(parseMargin({ marginX: '16px', marginY: '8px', marginLeft: '24px' })).toEqual({
      top: 8,
      right: 16,
      bottom: 8,
      left: 24,
    })
    expect(parseMargin({ margin: 'auto' })).toEqual({ top: 0, right: 0, bottom: 0, left: 0 })
  })

  it('handles line-height edge cases', () => {
    expect(parseLineHeight(undefined, 20)).toBe(25)
    expect(parseLineHeight('normal', 20)).toBe(25)
    expect(parseLineHeight('', 20)).toBe(25)
    expect(parseLineHeight('1.5', 20)).toBe(30)
    expect(parseLineHeight('4', 20)).toBe(80)
    expect(parseLineHeight('150%', 20)).toBe(30)
    expect(parseLineHeight('1.2em', 20)).toBe(24)
    expect(parseLineHeight('4em', 20)).toBe(80)
    expect(parseLineHeight('28px', 20)).toBe(28)
    expect(parseLineHeight('2px', 20)).toBe(2)
    expect(parseLineHeight('2PX ', 20)).toBe(2)
    expect(parseLineHeight('0', 20)).toBe(0)
    expect(parseLineHeight('0px', 20)).toBe(0)
    expect(parseLineHeight('-10px', 20)).toBe(25)
    expect(parseLineHeight('-1.5', 20)).toBe(25)
    expect(parseLineHeight('invalid', 20)).toBe(25)
    expect(parseLineHeight(1.5, 20)).toBe(30)
    expect(parseLineHeight(36, 20)).toBe(36)
  })
})

describe('iR compilation for margin, box-sizing, line-height, and currentColor', () => {
  const readNode = (manifest: Uint8Array, idx: number) => {
    const dv = new DataView(manifest.buffer, manifest.byteOffset, manifest.byteLength)
    const o = 32 + idx * 64
    return {
      kind: manifest[o],
      x: dv.getInt16(o + 16, true),
      y: dv.getInt16(o + 18, true),
      width: dv.getInt16(o + 20, true),
      height: dv.getInt16(o + 22, true),
      maxWidth: dv.getInt16(o + 24, true),
      maxHeight: dv.getInt16(o + 26, true),
      padTop: manifest[o + 28],
      padRight: manifest[o + 29],
      padBottom: manifest[o + 30],
      padLeft: manifest[o + 31],
      flexGrow: manifest[o + 7],
      fgRgba: dv.getUint32(o + 36, true),
      bgRgba: dv.getUint32(o + 40, true),
      borderRgba: dv.getUint32(o + 44, true),
    }
  }

  it('desugars flow margins into wrapper padding and offsets absolute margins', () => {
    const { tree } = parseTemplateHtml(`
      <div style="display:flex;width:400px;height:200px;">
        <div id="flow" style="margin:10px 20px 30px 40px;flex-grow:1;width:100px;height:50px;"></div>
        <div id="abs" style="position:absolute;left:15px;top:25px;margin:5px 0 0 8px;width:40px;height:40px;"></div>
      </div>
    `)
    const ir = compileTreeToIR({ tree, width: 400, height: 200 })
    // root (0), margin wrapper (1), abs (2), inner flow (3)
    expect(ir.nodeCount).toBe(4)
    const wrapper = readNode(ir.manifest, 1)
    expect(wrapper.padTop).toBe(10)
    expect(wrapper.padRight).toBe(20)
    expect(wrapper.padBottom).toBe(30)
    expect(wrapper.padLeft).toBe(40)
    expect(wrapper.flexGrow).toBe(1)

    const flow = readNode(ir.manifest, ir.nodeIndexByName.flow!)
    expect(flow.flexGrow).toBe(0)
    expect(flow.width).toBe(100)
    expect(flow.height).toBe(50)

    const abs = readNode(ir.manifest, ir.nodeIndexByName.abs!)
    expect(abs.x).toBe(23)
    expect(abs.y).toBe(30)
  })

  it('applies box-sizing border-box (default) and content-box', () => {
    const { tree } = parseTemplateHtml(`
      <div style="display:flex;width:800px;height:400px;">
        <div id="bb" style="width:200px;height:100px;padding:10px;border:2px solid navy;"></div>
        <div id="cb" style="box-sizing:content-box;width:200px;height:100px;padding:10px 15px;border:2px solid coral;max-width:250px;max-height:150px;"></div>
      </div>
    `)
    const ir = compileTreeToIR({ tree, width: 800, height: 400 })
    const bb = readNode(ir.manifest, ir.nodeIndexByName.bb!)
    expect(bb.width).toBe(200)
    expect(bb.height).toBe(100)
    expect(bb.borderRgba).toBe(parseColorRgba('navy'))

    const cb = readNode(ir.manifest, ir.nodeIndexByName.cb!)
    expect(cb.width).toBe(234) // 200 + 15 + 15 + 4
    expect(cb.height).toBe(124) // 100 + 10 + 10 + 4
    expect(cb.maxWidth).toBe(284) // 250 + 15 + 15 + 4
    expect(cb.maxHeight).toBe(174) // 150 + 10 + 10 + 4
    expect(cb.borderRgba).toBe(parseColorRgba('coral'))
  })

  it('preserves exact small px line-height without re-multiplying by font-size', () => {
    const { tree } = parseTemplateHtml(`
      <div style="display:flex;width:400px;height:100px;">
        <span style="font-size:20px;line-height:2px;">Tiny</span>
        <span style="font-size:20px;line-height:150%;">Pct</span>
      </div>
    `)
    const ir = compileTreeToIR({
      tree,
      width: 400,
      height: 100,
      fontNames: ['inter'],
    })
    expect(ir.fontSlotList[0]?.lineHeight).toBe(2)
    expect(ir.fontSlotList[1]?.lineHeight).toBe(30)
  })

  it('resolves currentColor for color, background, and border', () => {
    const { tree } = parseTemplateHtml(`
      <div style="display:flex;color:crimson;width:400px;height:100px;">
        <div id="child" style="color:currentColor;background-color:currentColor;border:2px solid currentColor;width:50px;height:50px;"></div>
      </div>
    `)
    const ir = compileTreeToIR({ tree, width: 400, height: 100 })
    const child = readNode(ir.manifest, ir.nodeIndexByName.child!)
    const crimson = parseColorRgba('crimson')
    expect(child.fgRgba).toBe(crimson)
    expect(child.bgRgba).toBe(crimson)
    expect(child.borderRgba).toBe(crimson)
  })
})

describe('font-family fallback lists and unbaked size warnings', () => {
  const catalog = [
    {
      font: 'newsreader',
      size: 44,
      weight: 600,
      lineHeight: 48,
    },
    {
      font: 'newsreader',
      size: 60,
      weight: 600,
      lineHeight: 66,
    },
    {
      font: 'jakarta',
      size: 24,
      weight: 400,
      lineHeight: 30,
    },
    {
      font: 'ibm-plex-mono',
      size: 16,
      weight: 500,
      lineHeight: 22,
    },
  ]

  it('parses quoted and unquoted font-family fallback lists', () => {
    expect(parseFontFamilyList('"Inter", \'Plus Jakarta Sans\', sans-serif')).toEqual([
      'Inter',
      'Plus Jakarta Sans',
      'sans-serif',
    ])
    expect(parseFontFamilyList('  \'Font, With Comma\' , monospace  ')).toEqual([
      'Font, With Comma',
      'monospace',
    ])
  })

  it('selects the first matching family in order and respects generic fallbacks', () => {
    const readFontSlot = (manifest: Uint8Array, idx: number) =>
      new DataView(manifest.buffer, manifest.byteOffset, manifest.byteLength).getUint16(32 + idx * 64 + 14, true)

    const { tree } = parseTemplateHtml(`
      <div style="display:flex;flex-direction:column;width:600px;height:300px;font-family:'Unknown', 'jakarta', sans-serif;">
        <p id="inherited" style="font-size:24px;">Inherited</p>
        <span id="mono" style="font-family:'JetBrains Mono', monospace;font-size:16px;">Code</span>
        <h1 id="serif" style="font-family:'Missing', serif;font-size:60px;">Title</h1>
        <h2 id="first" style="font-family:'newsreader', 'jakarta';font-size:24px;">First wins</h2>
      </div>
    `)
    const warnings: string[] = []
    const ir = compileTreeToIR({
      tree,
      width: 600,
      height: 300,
      fontCatalog: catalog,
      onWarning: msg => warnings.push(msg),
    })

    expect(readFontSlot(ir.manifest, ir.nodeIndexByName.inherited!)).toBe(2) // jakarta 24
    expect(readFontSlot(ir.manifest, ir.nodeIndexByName.mono!)).toBe(3) // ibm-plex-mono 16
    expect(readFontSlot(ir.manifest, ir.nodeIndexByName.serif!)).toBe(1) // newsreader 60
    expect(readFontSlot(ir.manifest, ir.nodeIndexByName.first!)).toBe(0) // newsreader 44 (first matching family wins!)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('font-size 24px for "newsreader" is not baked')
    expect(warnings[0]).toContain('snapped to 44px')
    expect(warnings[0]).toContain('44, 60px')
  })

  it('deduplicates warnings and warns when no font-family matches', () => {
    const { tree } = parseTemplateHtml(`
      <div style="display:flex;flex-direction:column;width:600px;height:200px;">
        <p style="font-family:'DoesNotExist';font-size:32px;">One</p>
        <p style="font-family:'DoesNotExist';font-size:32px;">Two</p>
      </div>
    `)
    const seen: string[] = []
    const ir = compileTreeToIR({
      tree,
      width: 600,
      height: 200,
      fontCatalog: catalog,
      onWarning: msg => seen.push(msg),
    })

    expect(ir.warnings).toHaveLength(2)
    expect(seen).toEqual(ir.warnings)
    expect(ir.warnings[0]).toContain('matched no baked font')
    expect(ir.warnings[0]).toContain('newsreader, jakarta, ibm-plex-mono')
    expect(ir.warnings[1]).toContain('font-size 32px')
  })

  it('resolves font-family fallback lists at build time', () => {
    const { tree } = parseTemplateHtml(`
      <div style="display:flex;width:400px;height:100px;">
        <p style="font-family:'Inter', 'Newsreader', serif;font-size:24px;">Hello</p>
      </div>
    `)
    const ir = compileTreeToIR({
      tree,
      width: 400,
      height: 100,
      fontNames: ['jakarta', 'newsreader'],
    })
    expect(ir.fontSlotList[0]?.font).toBe('newsreader')
  })
})

describe('vNode / JSX object normalization', () => {
  it('normalizes React/Satori-style VNodes, function components, fragments, and text-only divs', () => {
    const Badge = (props: Record<string, unknown>) => ({
      type: 'div',
      props: {
        style: { padding: '4px 8px', backgroundColor: 'navy', color: 'white' },
        children: props.label as string,
      },
    })

    const tree = normalizeVNodeToTree({
      type: 'div',
      props: {
        style: {
          display: 'flex',
          flexDirection: 'column',
          width: 600,
          height: 300,
        },
        children: [
          {
            type: Badge,
            props: { label: 'NEW' },
          },
          false,
          null,
          {
            type: Symbol.for('react.fragment'),
            props: {
              children: [
                {
                  type: 'h1',
                  props: {
                    style: { fontSize: 44 },
                    children: ['Hello', ' ', 2026],
                  },
                },
                { type: 'br' },
              ],
            },
          },
          {
            type: 'p',
            props: {
              style: { WebkitLineClamp: 2 },
              children: 'Subtitle',
            },
          },
        ],
      },
    })

    expect(tree.type).toBe('box')
    expect(tree.children).toHaveLength(4)
    expect((tree.children[0] as { type: string }).type).toBe('text')
    expect((tree.children[1] as { type: string, children: string[] }).type).toBe('text')
    expect((tree.children[1] as { children: string[] }).children).toEqual(['Hello', ' ', '2026'])
    expect(tree.children[2]).toBe('\n')
    expect((tree.children[3] as { props: { style?: { WebkitLineClamp?: number } } }).props.style?.WebkitLineClamp).toBe(2)
  })

  it('resolves <img src="sprite:<name>" /> without custom data-sprite attribute', () => {
    const res = compileHtmlToRuntimeIR(
      '<div style="display:flex;width:100px;height:100px;"><img src="sprite:verified" style="width:24px;height:24px;" /></div>',
      {
        meta: {
          width: 100,
          height: 100,
          sprites: { verified: 3 },
        },
      },
    )
    expect(res.manifest[32 + 64 + 51]).toBe(3)
  })

  it('compiles VNode input directly via compileHtmlToRuntimeIR', () => {
    const res = compileHtmlToRuntimeIR(
      {
        type: 'div',
        props: {
          style: {
            display: 'flex',
            width: 400,
            height: 200,
            backgroundColor: '#0f172a',
          },
          children: {
            type: 'h1',
            props: {
              style: { fontFamily: 'newsreader', fontSize: 44, color: 'white' },
              children: 'From VNode',
            },
          },
        },
      },
      {
        meta: {
          width: 400,
          height: 200,
          fonts: [
            {
              font: 'newsreader',
              size: 44,
              weight: 600,
              lineHeight: 48,
            },
          ],
        },
      },
    )

    expect(res.nodeCount).toBe(2)
    expect(res.width).toBe(400)
    expect(res.height).toBe(200)
    expect(res.warnings).toEqual([])
  })
})

describe('hTML template parsing', () => {
  it('separates static <svg> chrome from the layout tree', () => {
    const { tree, staticSvgs } = parseTemplateHtml(`
      <svg width="1200" height="630"><rect width="1200" height="630" fill="#000"/></svg>
      <div style="display:flex;width:1200px;height:630px;">
        <h1 style="font-size:48px;">Hello &amp; World</h1>
      </div>
    `)

    expect(staticSvgs).toHaveLength(1)
    expect(staticSvgs[0]).toContain('<svg')
    expect(tree.type).toBe('box')
    expect(MANIFEST_MAGIC).toBe(0x46474F42)
  })
})
