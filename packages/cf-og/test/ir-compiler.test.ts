import { describe, expect, it } from 'vitest'
import {
  compileHtmlToRuntimeIR,
  compileTreeToIR,
  parseBorder,
  parseColorRgba,
  parseFontFamilyList,
  parseInlineStyle,
  parseLinearGradient,
  parseMargin,
  parsePadding,
  parsePx,
  parseTemplateHtml,
} from '../src/ir-compiler.js'
import {
  FLAG_HAS_BG,
  MFLAG_ROOT_GRAD,
  NODE_BOX,
  NODE_IMAGE,
  NODE_TEXT,
} from '../src/ir/constants.js'
import { matchPrebakedFont } from '../src/ir/font-match.js'

describe('cSS parsing helpers', () => {
  it('parses hex, short hex, rgba(), and transparent colors (little-endian RGBA)', () => {
    expect(parseColorRgba('#ff0000')).toBe(0xFF0000FF)
    expect(parseColorRgba('#0f0')).toBe(0xFF00FF00)
    expect(parseColorRgba('#11223380')).toBe(0x80332211)
    expect(parseColorRgba('transparent')).toBe(0x00000000)
    expect(parseColorRgba('rgba(255, 0, 128, 0.5)')).toBe(0x808000FF)
  })

  it('parses hsl() and hsla() colors with angle units, space/slash syntax, gradients, and borders', () => {
    expect(parseColorRgba('hsl(0, 100%, 50%)')).toBe(0xFF0000FF)
    expect(parseColorRgba('hsl(120, 100%, 50%)')).toBe(0xFF00FF00)
    expect(parseColorRgba('hsl(240, 100%, 50%)')).toBe(0xFFFF0000)
    expect(parseColorRgba('hsl(360, 100%, 50%)')).toBe(0xFF0000FF)
    expect(parseColorRgba('hsl(-120, 100%, 50%)')).toBe(0xFFFF0000)
    expect(parseColorRgba('hsl(0.5turn, 100%, 50%)')).toBe(0xFFFFFF00)
    expect(parseColorRgba('hsl(100grad, 100%, 50%)')).toBe(0xFF00FF80)
    expect(parseColorRgba('hsl(2.094395102rad, 100%, 50%)')).toBe(0xFF00FF00)
    expect(parseColorRgba('hsl(0, 0%, 50%)')).toBe(0xFF808080)
    expect(parseColorRgba('hsla(0, 100%, 50%, 0.5)')).toBe(0x800000FF)
    expect(parseColorRgba('hsl(240 100% 50% / 50%)')).toBe(0x80FF0000)
    expect(parseColorRgba('HSL(120DEG 100% 50%)')).toBe(0xFF00FF00)
    expect(parseColorRgba('hsl(0, 150%, -10%)')).toBe(0xFF000000)
    expect(parseColorRgba('hsl(0 0 100)')).toBe(0xFFFFFFFF)
    expect(() => parseColorRgba('hsl(0, 0, 100)')).toThrow(/Unsupported color value/)
    expect(() => parseColorRgba('hsl(120, 50%)')).toThrow(/Unsupported color value/)
    expect(() => parseColorRgba('hsl(120px, 50%, 50%)')).toThrow(/Unsupported color value/)
    expect(() => parseColorRgba('hsl(120, 50%, 50%, 0.5, 1)')).toThrow(/Unsupported color value/)
    expect(() => parseColorRgba('rgb(50px%, 0%, 0%)')).toThrow(/Unsupported color value/)
    expect(() => parseColorRgba('rgba(255, 0, 0, 0.5, garbage)')).toThrow(/Unsupported color value/)
    expect(() => parseColorRgba('rgb(255/0/0)')).toThrow(/Unsupported color value/)
    expect(() => parseColorRgba('__proto__')).toThrow(/Unsupported color value/)
    expect(parseBorder({ border: '2px solid __proto__' })).toEqual({
      top: { width: 2, rgba: 0 },
      right: { width: 2, rgba: 0 },
      bottom: { width: 2, rgba: 0 },
      left: { width: 2, rgba: 0 },
    })
    expect(parseBorder({ border: '2px solid' }, '#ffffff')).toEqual({
      top: { width: 2, rgba: 0xFFFFFFFF },
      right: { width: 2, rgba: 0xFFFFFFFF },
      bottom: { width: 2, rgba: 0xFFFFFFFF },
      left: { width: 2, rgba: 0xFFFFFFFF },
    })

    expect(parseLinearGradient('linear-gradient(90deg, hsl(0, 100%, 50%), hsla(240, 100%, 50%, 0.5))')).toEqual({
      angle: 90,
      c0: 0xFF0000FF,
      c1: 0x80FF0000,
    })
    expect(parseBorder({ borderLeft: '4px solid hsla(120, 100%, 50%, 0.5)' })).toEqual({
      top: { width: 0, rgba: 0 },
      right: { width: 0, rgba: 0 },
      bottom: { width: 0, rgba: 0 },
      left: { width: 4, rgba: 0x8000FF00 },
    })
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
      top: {
        width: 2,
        rgba: parseColorRgba('#ded7ca'),
      },
      right: {
        width: 2,
        rgba: parseColorRgba('#ded7ca'),
      },
      bottom: {
        width: 2,
        rgba: parseColorRgba('#ded7ca'),
      },
      left: {
        width: 2,
        rgba: parseColorRgba('#ded7ca'),
      },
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
      top: {
        width: 2,
        rgba: parseColorRgba('rebeccapurple'),
      },
      right: {
        width: 2,
        rgba: parseColorRgba('rebeccapurple'),
      },
      bottom: {
        width: 2,
        rgba: parseColorRgba('rebeccapurple'),
      },
      left: {
        width: 2,
        rgba: parseColorRgba('rebeccapurple'),
      },
    })
    expect(parseBorder({ border: '3px dashed currentColor' }, 'gold')).toEqual({
      top: {
        width: 3,
        rgba: parseColorRgba('gold'),
      },
      right: {
        width: 3,
        rgba: parseColorRgba('gold'),
      },
      bottom: {
        width: 3,
        rgba: parseColorRgba('gold'),
      },
      left: {
        width: 3,
        rgba: parseColorRgba('gold'),
      },
    })
  })

  it('parses directional borders, 4-value border shorthands, and side overrides', () => {
    const red = parseColorRgba('red')
    const green = parseColorRgba('green')
    const blue = parseColorRgba('blue')
    const gold = parseColorRgba('gold')

    expect(parseBorder({
      borderTop: '4px solid red',
      borderRight: '2px dashed green',
      borderBottom: '1px solid blue',
      borderLeft: '6px solid currentColor',
    }, 'gold')).toEqual({
      top: { width: 4, rgba: red },
      right: { width: 2, rgba: green },
      bottom: { width: 1, rgba: blue },
      left: { width: 6, rgba: gold },
    })

    expect(parseBorder({
      border: '2px solid red',
      borderWidth: '1px 2px 3px 4px',
      borderColor: 'rgba(255, 0, 0, 0.5) green',
      borderTop: 'none',
      borderLeftWidth: 10,
      borderLeftColor: 'blue',
    })).toEqual({
      top: { width: 0, rgba: 0x800000FF },
      right: { width: 2, rgba: green },
      bottom: { width: 3, rgba: 0x800000FF },
      left: { width: 10, rgba: blue },
    })

    expect(parseBorder({
      border: '4px solid red',
      borderRightStyle: 'hidden',
      borderBottomStyle: 'none',
    })).toEqual({
      top: { width: 4, rgba: red },
      right: { width: 0, rgba: red },
      bottom: { width: 0, rgba: red },
      left: { width: 4, rgba: red },
    })

    expect(parseBorder({
      borderWidth: '4px',
      borderColor: 'red',
      borderStyle: 'none solid',
    })).toEqual({
      top: { width: 0, rgba: red },
      right: { width: 4, rgba: red },
      bottom: { width: 0, rgba: red },
      left: { width: 4, rgba: red },
    })

    expect(parseBorder({ border: '0' })).toEqual({
      top: { width: 0, rgba: 0 },
      right: { width: 0, rgba: 0 },
      bottom: { width: 0, rgba: 0 },
      left: { width: 0, rgba: 0 },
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
})

describe('iR compilation for margin, box-sizing, line-height, and currentColor', () => {
  const readNode = (manifest: Uint8Array, idx: number) => {
    const dv = new DataView(manifest.buffer, manifest.byteOffset, manifest.byteLength)
    const o = 32 + idx * 80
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
      borderTop: manifest[o + 34],
      borderRight: manifest[o + 35],
      borderBottom: manifest[o + 36],
      borderLeft: manifest[o + 37],
      fgRgba: dv.getUint32(o + 40, true),
      bgRgba: dv.getUint32(o + 44, true),
      borderTopRgba: dv.getUint32(o + 48, true),
      borderRightRgba: dv.getUint32(o + 52, true),
      borderBottomRgba: dv.getUint32(o + 56, true),
      borderLeftRgba: dv.getUint32(o + 60, true),
    }
  }

  it('desugars flow margins into wrapper padding and offsets absolute margins', () => {
    const tree = parseTemplateHtml(`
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
    const tree = parseTemplateHtml(`
      <div style="display:flex;width:800px;height:400px;">
        <div id="bb" style="width:200px;height:100px;padding:10px;border:2px solid navy;"></div>
        <div id="cb" style="box-sizing:content-box;width:200px;height:100px;padding:10px 15px;border:2px solid coral;max-width:250px;max-height:150px;"></div>
      </div>
    `)
    const ir = compileTreeToIR({ tree, width: 800, height: 400 })
    const bb = readNode(ir.manifest, ir.nodeIndexByName.bb!)
    expect(bb.width).toBe(200)
    expect(bb.height).toBe(100)
    expect(bb.borderTopRgba).toBe(parseColorRgba('navy'))

    const cb = readNode(ir.manifest, ir.nodeIndexByName.cb!)
    expect(cb.width).toBe(234) // 200 + 15 + 15 + 4
    expect(cb.height).toBe(124) // 100 + 10 + 10 + 4
    expect(cb.maxWidth).toBe(284) // 250 + 15 + 15 + 4
    expect(cb.maxHeight).toBe(174) // 150 + 10 + 10 + 4
    expect(cb.borderTopRgba).toBe(parseColorRgba('coral'))
  })

  it('encodes per-side border widths/colors and computes asymmetric content-box sizes', () => {
    const tree = parseTemplateHtml(`
      <div style="display:flex;width:800px;height:400px;">
        <div id="dir" style="box-sizing:content-box;width:100px;height:50px;padding:10px;border-top:2px solid red;border-right:4px solid green;border-bottom:6px solid blue;border-left:8px solid gold;"></div>
        <div id="trans" style="box-sizing:content-box;width:100px;height:50px;border-top:10px solid transparent;border-left:5px solid cyan;"></div>
      </div>
    `)
    const ir = compileTreeToIR({ tree, width: 800, height: 400 })
    const dir = readNode(ir.manifest, ir.nodeIndexByName.dir!)
    expect(dir.width).toBe(132) // 100 + 20 + 4 + 8
    expect(dir.height).toBe(78) // 50 + 20 + 2 + 6
    expect(dir.borderTop).toBe(2)
    expect(dir.borderRight).toBe(4)
    expect(dir.borderBottom).toBe(6)
    expect(dir.borderLeft).toBe(8)
    expect(dir.borderTopRgba).toBe(parseColorRgba('red'))
    expect(dir.borderRightRgba).toBe(parseColorRgba('green'))
    expect(dir.borderBottomRgba).toBe(parseColorRgba('blue'))
    expect(dir.borderLeftRgba).toBe(parseColorRgba('gold'))

    const trans = readNode(ir.manifest, ir.nodeIndexByName.trans!)
    expect(trans.width).toBe(105) // 100 + 0 + 5
    expect(trans.height).toBe(50) // transparent top border contributes 0
    expect(trans.borderTop).toBe(0)
    expect(trans.borderTopRgba).toBe(0)
    expect(trans.borderLeft).toBe(5)
    expect(trans.borderLeftRgba).toBe(parseColorRgba('cyan'))
  })

  it('resolves currentColor for color, background, and border', () => {
    const tree = parseTemplateHtml(`
      <div style="display:flex;color:crimson;width:400px;height:100px;">
        <div id="child" style="color:currentColor;background-color:currentColor;border:2px solid currentColor;width:50px;height:50px;"></div>
      </div>
    `)
    const ir = compileTreeToIR({ tree, width: 400, height: 100 })
    const child = readNode(ir.manifest, ir.nodeIndexByName.child!)
    const crimson = parseColorRgba('crimson')
    expect(child.fgRgba).toBe(crimson)
    expect(child.bgRgba).toBe(crimson)
    expect(child.borderTopRgba).toBe(crimson)
    expect(child.borderRightRgba).toBe(crimson)
    expect(child.borderBottomRgba).toBe(crimson)
    expect(child.borderLeftRgba).toBe(crimson)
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
      new DataView(manifest.buffer, manifest.byteOffset, manifest.byteLength).getUint16(32 + idx * 80 + 14, true)

    const tree = parseTemplateHtml(`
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
    const tree = parseTemplateHtml(`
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
})

describe('hTML template parsing', () => {
  it('skips inline <svg> blocks without turning vector primitives into flex boxes', () => {
    const tree = parseTemplateHtml(`
      <svg width="1200" height="630"><rect width="1200" height="630" fill="#000"/></svg>
      <div style="display:flex;width:1200px;height:630px;">
        <h1 style="font-size:48px;">Hello &amp; World</h1>
      </div>
    `)

    expect(tree.type).toBe('box')
    expect(tree.children).toHaveLength(1)
  })

  it('keeps flex-aligned text-bearing <div>s as boxes with an implicit child text node', () => {
    const tree = parseTemplateHtml(`
      <div style="display:flex;align-items:center;justify-content:center;width:44px;height:44px;background:#c8431a;color:#fff;font-size:20px;font-family:jakarta;">r/</div>
    `)
    expect(tree.type).toBe('box')
    expect(tree.props.style?.justifyContent).toBe('center')
    expect(tree.props.style?.alignItems).toBe('center')
    expect(tree.children).toHaveLength(1)
    const child = tree.children[0]
    expect(typeof child).toBe('object')
    if (typeof child === 'object') {
      expect(child.type).toBe('text')
      expect(child.children).toEqual(['r/'])
      expect(child.props.style?.color).toBe('#fff')
      expect(child.props.style?.fontSize).toBe('20px')
      expect(child.props.style?.fontFamily).toBe('jakarta')
    }
  })

  it('still promotes plain text-bearing <div>s without flex alignment directly to text nodes', () => {
    const tree = parseTemplateHtml(`
      <div style="display:flex;width:200px;height:40px;color:#fff;">Plain</div>
    `)
    expect(tree.type).toBe('text')
    expect(tree.children).toEqual(['Plain'])
  })

  it('keeps a text-only root <div> with linear-gradient as a box with an implicit child text node', () => {
    const tree = parseTemplateHtml(`
      <div style="width:100vw;height:100vh;padding:48px;color:#f8fafc;background:linear-gradient(135deg, #0f172a, #1e3a8a);">Hello</div>
    `)
    expect(tree.type).toBe('box')
    expect(tree.children).toHaveLength(1)
    const child = tree.children[0]
    expect(typeof child).toBe('object')
    if (typeof child === 'object') {
      expect(child.type).toBe('text')
      expect(child.children).toEqual(['Hello'])
      expect(child.props.style?.color).toBe('#f8fafc')
    }

    const ir = compileTreeToIR({
      tree,
      width: 800,
      height: 420,
      solidBg: true,
    })
    const dv = new DataView(ir.manifest.buffer, ir.manifest.byteOffset, ir.manifest.byteLength)
    const manifestFlags = dv.getUint32(28, true)
    expect(manifestFlags & MFLAG_ROOT_GRAD).toBe(MFLAG_ROOT_GRAD)

    // Root box carries the gradient metadata (c0, c1, angle)
    expect(ir.manifest[32]).toBe(NODE_BOX)
    expect(ir.manifest[32 + 1]! & FLAG_HAS_BG).toBe(FLAG_HAS_BG)
    expect(dv.getUint32(32 + 40, true)).toBe(parseColorRgba('#1e3a8a'))
    expect(dv.getUint32(32 + 44, true)).toBe(parseColorRgba('#0f172a'))
    expect(dv.getInt16(32 + 68, true)).toBe(135)

    // Implicit child text node keeps CSS color and default baseline offset
    const co = 32 + 80
    expect(ir.manifest[co]).toBe(NODE_TEXT)
    expect(ir.manifest[co + 1]! & FLAG_HAS_BG).toBe(0)
    expect(dv.getUint32(co + 40, true)).toBe(parseColorRgba('#f8fafc'))
    expect(dv.getUint32(co + 44, true)).toBe(0)
    expect(dv.getInt16(co + 68, true)).toBe(0)
  })

  it('does not set MFLAG_ROOT_GRAD or clobber fgRgba/baseOff on direct text or image roots', () => {
    const textTree = parseTemplateHtml(`
      <h1 style="color:#f8fafc;background:linear-gradient(135deg, #0f172a, #1e3a8a);">Headline</h1>
    `)
    const textIr = compileTreeToIR({
      tree: textTree,
      width: 800,
      height: 420,
      solidBg: true,
    })
    const tdv = new DataView(textIr.manifest.buffer, textIr.manifest.byteOffset, textIr.manifest.byteLength)
    expect(tdv.getUint32(28, true) & MFLAG_ROOT_GRAD).toBe(0)
    expect(textIr.manifest[32]).toBe(NODE_TEXT)
    expect(textIr.manifest[32 + 1]! & FLAG_HAS_BG).toBe(0)
    expect(tdv.getUint32(32 + 40, true)).toBe(parseColorRgba('#f8fafc'))
    expect(tdv.getUint32(32 + 44, true)).toBe(0)
    expect(tdv.getInt16(32 + 68, true)).toBe(0)

    const imgTree = parseTemplateHtml(`
      <img width="120" height="120" style="background:linear-gradient(135deg, #0f172a, #1e3a8a);" />
    `)
    const imgIr = compileTreeToIR({
      tree: imgTree,
      width: 800,
      height: 420,
      solidBg: true,
    })
    const idv = new DataView(imgIr.manifest.buffer, imgIr.manifest.byteOffset, imgIr.manifest.byteLength)
    expect(idv.getUint32(28, true) & MFLAG_ROOT_GRAD).toBe(0)
    expect(imgIr.manifest[32]).toBe(NODE_IMAGE)
    expect(imgIr.manifest[32 + 1]! & FLAG_HAS_BG).toBe(0)
    expect(idv.getUint32(32 + 44, true)).toBe(0)
    expect(idv.getInt16(32 + 68, true)).toBe(0)
  })

  it('preserves mixed text and element children in boxes and flattens nested elements in text nodes', () => {
    const readStaticText = (manifest: Uint8Array, idx: number): string => {
      const dv = new DataView(manifest.buffer, manifest.byteOffset, manifest.byteLength)
      const o = 32 + idx * 80
      const off = dv.getUint16(o + 70, true)
      const len = dv.getUint16(o + 72, true)
      const nodeCount = dv.getUint16(12, true)
      const base = 32 + nodeCount * 80 + off
      return new TextDecoder().decode(manifest.subarray(base, base + len))
    }

    // Mixed text + element children inside a box
    const mixedBox = parseTemplateHtml(
      '<div style="display:flex;color:#f8fafc;font-size:20px;">Hello <span>World</span></div>',
    )
    expect(mixedBox.type).toBe('box')
    expect(mixedBox.children).toHaveLength(2)
    expect(mixedBox.children[0]).toMatchObject({
      type: 'text',
      props: {
        style: { color: '#f8fafc', fontSize: '20px' },
      },
      children: ['Hello '],
    })
    expect(mixedBox.children[1]).toMatchObject({
      type: 'text',
      children: ['World'],
    })
    const mixedIr = compileTreeToIR({ tree: mixedBox, width: 400, height: 100 })
    expect(readStaticText(mixedIr.manifest, 1)).toBe('Hello ')
    expect(readStaticText(mixedIr.manifest, 2)).toBe('World')

    // Nested inline elements inside text nodes (with whitespace preservation)
    const p1 = parseTemplateHtml('<p>Hi <strong>there</strong>!</p>')
    expect(p1.type).toBe('text')
    expect(p1.children.join('')).toBe('Hi there!')

    const p2 = parseTemplateHtml('<p>Hi <strong>there</strong> friend</p>')
    expect(p2.type).toBe('text')
    expect(p2.children.join('')).toBe('Hi there friend')

    const pIr = compileTreeToIR({ tree: p2, width: 400, height: 100 })
    expect(readStaticText(pIr.manifest, 0)).toBe('Hi there friend')

    // Bare text root promotes wrapper box to NODE_TEXT
    const bare = parseTemplateHtml('Hello')
    expect(bare.type).toBe('text')
    expect(bare.children).toEqual(['Hello'])
    const bareIr = compileTreeToIR({ tree: bare, width: 400, height: 100 })
    expect(bareIr.manifest[32]).toBe(NODE_TEXT)
    expect(readStaticText(bareIr.manifest, 0)).toBe('Hello')

    // Direct compileTreeToIR call with un-promoted nested element inside text node
    const rawIr = compileTreeToIR({
      tree: {
        type: 'text',
        props: {},
        children: [
          'Hi ',
          {
            type: 'box',
            props: {},
            children: ['there'],
          },
        ],
      },
      width: 400,
      height: 100,
    })
    expect(readStaticText(rawIr.manifest, 0)).toBe('Hi there')
  })

  it('decodes HTML entities in a single pass, handles &nbsp;, and guards invalid numeric entities', () => {
    const escaped = parseTemplateHtml('<p>&amp;lt;tag&amp;gt; &nbsp; &#65; &#x42; &#9999999; &#x110000;</p>')
    expect(escaped.type).toBe('text')
    expect(escaped.children).toEqual(['&lt;tag&gt;   A B &#9999999; &#x110000;'])
  })

  it('maps CSS font-weight keywords to numeric weights when matching font slots', () => {
    const catalog = [
      {
        font: 'sans',
        size: 24,
        weight: 400,
        lineHeight: 30,
      },
      {
        font: 'sans',
        size: 24,
        weight: 600,
        lineHeight: 30,
      },
      {
        font: 'sans',
        size: 24,
        weight: 700,
        lineHeight: 30,
      },
    ]
    const tree = parseTemplateHtml(`
      <div style="display:flex;width:400px;height:200px;">
        <p id="n" style="font-family:sans;font-size:24px;font-weight:normal;">Normal</p>
        <p id="s" style="font-family:sans;font-size:24px;font-weight:semibold;">Semi</p>
        <p id="b" style="font-family:sans;font-size:24px;font-weight:bold;">Bold</p>
      </div>
    `)
    const ir = compileTreeToIR({
      tree,
      width: 400,
      height: 200,
      fontCatalog: catalog,
    })
    const dv = new DataView(ir.manifest.buffer, ir.manifest.byteOffset, ir.manifest.byteLength)
    const fontSlotOf = (id: string) => dv.getUint16(32 + ir.nodeIndexByName[id]! * 80 + 14, true)
    expect(fontSlotOf('n')).toBe(0)
    expect(fontSlotOf('s')).toBe(1)
    expect(fontSlotOf('b')).toBe(2)
  })

  it('accounts for margin-wrapped fixed siblings, content-box extras, and excludes absolute siblings from gaps in growKidW', () => {
    // innerW = 500
    // fixed margin-wrapped sibling: width=100, margin=0 10px 0 20px => 130
    // fixed content-box sibling: width=80, padding=10px, border=2px => 80 + 20 + 4 = 104
    // absolute sibling: ignored in both fixedSum and gaps
    // flowCount = 3 (fixed1, fixed2, grow) => gaps = 2 * 10 = 20
    // expected growKidW = 500 - 130 - 104 - 20 = 246
    const tree = parseTemplateHtml(`
      <div style="display:flex;flex-direction:row;gap:10px;width:500px;height:100px;">
        <div style="width:100px;margin:0 10px 0 20px;height:20px;"></div>
        <div style="box-sizing:content-box;width:80px;padding:10px;border:2px solid #fff;height:20px;"></div>
        <div style="position:absolute;left:0;top:0;width:50px;height:50px;"></div>
        <div id="grow" style="flex-grow:1;height:20px;"></div>
      </div>
    `)
    const ir = compileTreeToIR({ tree, width: 500, height: 100 })
    const dv = new DataView(ir.manifest.buffer, ir.manifest.byteOffset, ir.manifest.byteLength)
    const o = 32 + ir.nodeIndexByName.grow! * 80
    expect(dv.getInt16(o + 24, true)).toBe(246)
  })

  it('uses child fontSize/color and margins for content-box flexGrow water-fill', () => {
    // innerW = 300
    // fixed sibling: content-box width=100, font-size=32px, padding=1em (32px each side), border=0.5em (16px each side)
    //   => outer = 100 + 64 + 32 = 196
    // remaining = 104 -> grow sibling maxW = 104
    const tree = parseTemplateHtml(`
      <div style="display:flex;flex-direction:row;width:300px;height:100px;font-size:16px;color:transparent;">
        <div style="box-sizing:content-box;width:100px;font-size:32px;color:#fff;padding:1em;border:0.5em solid currentColor;height:20px;"></div>
        <div id="grow" style="flex-grow:1;height:20px;"></div>
      </div>
    `)
    const ir = compileTreeToIR({ tree, width: 300, height: 100 })
    const dv = new DataView(ir.manifest.buffer, ir.manifest.byteOffset, ir.manifest.byteLength)
    expect(dv.getInt16(32 + ir.nodeIndexByName.grow! * 80 + 24, true)).toBe(104)

    // margin + maxWidth on first growing sibling: outer cap = 40 + 20 = 60, leaving 60 for second sibling
    const mTree = parseTemplateHtml(`
      <div style="display:flex;flex-direction:row;width:120px;height:40px;">
        <div style="flex-grow:1;max-width:40px;margin:0 10px;height:20px;"></div>
        <div id="g2" style="flex-grow:1;height:20px;"></div>
      </div>
    `)
    const mIr = compileTreeToIR({ tree: mTree, width: 120, height: 40 })
    const mdv = new DataView(mIr.manifest.buffer, mIr.manifest.byteOffset, mIr.manifest.byteLength)
    expect(mdv.getInt16(32 + mIr.nodeIndexByName.g2! * 80 + 24, true)).toBe(60)
  })

  it('propagates parentW to unconstrained flex-wrap rows inside a column parent', () => {
    const tree = parseTemplateHtml(`
      <div style="display:flex;flex-direction:column;width:500px;padding:20px;">
        <div id="wrap" style="display:flex;flex-wrap:wrap;gap:8px;">
          <div style="width:200px;height:20px;"></div>
          <div style="width:200px;height:20px;"></div>
          <div style="width:200px;height:20px;"></div>
        </div>
      </div>
    `)
    const ir = compileTreeToIR({ tree, width: 600, height: 300 })
    const dv = new DataView(ir.manifest.buffer, ir.manifest.byteOffset, ir.manifest.byteLength)
    const o = 32 + ir.nodeIndexByName.wrap! * 80
    expect(dv.getInt16(o + 24, true)).toBe(460)
  })

  it('gives flexGrow integer division remainder to the last growing sibling synthetic maxWidth', () => {
    const tree = parseTemplateHtml(`
      <div style="display:flex;flex-direction:row;width:100px;height:40px;">
        <div id="a" style="flex-grow:1;height:40px;"></div>
        <div id="b" style="flex-grow:1;height:40px;"></div>
        <div id="c" style="flex-grow:1;height:40px;"></div>
      </div>
    `)
    const ir = compileTreeToIR({ tree, width: 100, height: 40 })
    const dv = new DataView(ir.manifest.buffer, ir.manifest.byteOffset, ir.manifest.byteLength)
    const maxWOf = (id: string) => dv.getInt16(32 + ir.nodeIndexByName[id]! * 80 + 24, true)
    expect(maxWOf('a')).toBe(33)
    expect(maxWOf('b')).toBe(33)
    expect(maxWOf('c')).toBe(34)
  })

  it('resolves border-radius %, em/rem fontSize and borderWidth, and shorthand em/rem borders', () => {
    expect(parsePx('2rem')).toBe(32)
    expect(parsePx('1.5em', 0, {
      canvasW: 1200,
      canvasH: 630,
      fontSize: 20,
      rootFontSize: 16,
    })).toBe(30)
    expect(parseBorder({ border: '0.125rem solid #fff' }, undefined, { canvasW: 1200, canvasH: 630, rootFontSize: 16 })).toEqual({
      top: { width: 2, rgba: 0xFFFFFFFF },
      right: { width: 2, rgba: 0xFFFFFFFF },
      bottom: { width: 2, rgba: 0xFFFFFFFF },
      left: { width: 2, rgba: 0xFFFFFFFF },
    })

    const catalog = [
      {
        font: 'sans',
        size: 16,
        weight: 400,
        lineHeight: 20,
      },
      {
        font: 'sans',
        size: 32,
        weight: 400,
        lineHeight: 40,
      },
    ]
    const tree = parseTemplateHtml(`
      <div style="display:flex;width:400px;height:300px;font-size:20px;">
        <div id="avatar" style="width:200px;height:200px;border-radius:50%;border-width:0.25rem;border-color:#fff;"></div>
        <div id="pill" style="border-radius:50%;border:0.125rem solid #fff;"></div>
        <p id="remText" style="font-family:sans;font-size:2rem;">Hi</p>
      </div>
    `)
    const ir = compileTreeToIR({
      tree,
      width: 400,
      height: 300,
      fontCatalog: catalog,
    })
    const dv = new DataView(ir.manifest.buffer, ir.manifest.byteOffset, ir.manifest.byteLength)
    const off = (id: string) => 32 + ir.nodeIndexByName[id]! * 80
    expect(dv.getUint8(off('avatar') + 38)).toBe(100) // 50% of 200x200
    expect(dv.getUint8(off('avatar') + 34)).toBe(4) // 0.25rem @ 16px
    expect(dv.getUint8(off('pill') + 38)).toBe(255) // auto-sized 50% pill clamped in Wasm to min(w,h)/2
    expect(dv.getUint8(off('pill') + 34)).toBe(2) // 0.125rem @ 16px
    expect(dv.getUint16(off('remText') + 14, true)).toBe(1) // 2rem = 32px slot
  })

  it('uses maxWidth/maxHeight for innerW/innerH and auto-wraps text inside default row boxes', () => {
    const tree = parseTemplateHtml(`
      <div style="width:800px;height:400px;padding:64px;">
        <p id="rowText">Long text inside default row box</p>
      </div>
    `)
    const ir = compileTreeToIR({ tree, width: 800, height: 400 })
    const dv = new DataView(ir.manifest.buffer, ir.manifest.byteOffset, ir.manifest.byteLength)
    const rowTextOff = 32 + ir.nodeIndexByName.rowText! * 80
    expect(dv.getInt16(rowTextOff + 24, true)).toBe(672) // 800 - 128

    const maxTree = parseTemplateHtml(`
      <div style="display:flex;flex-direction:column;width:800px;height:400px;">
        <div style="display:flex;flex-direction:column;max-width:300px;max-height:120px;padding:20px;">
          <p id="insideMax">Wrapped to maxWidth</p>
          <div id="pctHeight" style="height:50%;"></div>
        </div>
      </div>
    `)
    const maxIr = compileTreeToIR({ tree: maxTree, width: 800, height: 400 })
    const mdv = new DataView(maxIr.manifest.buffer, maxIr.manifest.byteOffset, maxIr.manifest.byteLength)
    expect(mdv.getInt16(32 + maxIr.nodeIndexByName.insideMax! * 80 + 24, true)).toBe(260) // 300 - 40
    expect(mdv.getInt16(32 + maxIr.nodeIndexByName.pctHeight! * 80 + 22, true)).toBe(40) // 50% of (120 - 40)
  })

  it('handles #RGBA, invalid hex, rgb/rgba percentages, alpha clamping, and uppercase LINEAR-GRADIENT', () => {
    expect(parseColorRgba('#f008')).toBe(0x880000FF)
    expect(() => parseColorRgba('#ggg')).toThrow(/Unsupported color value/)
    expect(() => parseColorRgba('#12z456')).toThrow(/Unsupported color value/)
    expect(parseColorRgba('rgb(100%, 0%, 50%)')).toBe(0xFF8000FF)
    expect(parseColorRgba('rgba(255 0 0 / 50%)')).toBe(0x800000FF)
    expect(parseColorRgba('rgba(255, 0, 0, 1.5)')).toBe(0xFF0000FF)
    expect(parseColorRgba('rgba(255, 0, 0, -0.5)')).toBe(0x000000FF)

    // Uppercase LINEAR-GRADIENT on non-root box must not throw inside emit.ts
    const tree = parseTemplateHtml(`
      <div style="width:400px;height:200px;">
        <div style="width:100px;height:50px;background:LINEAR-GRADIENT(90deg, #000, #fff);"></div>
      </div>
    `)
    expect(() => compileTreeToIR({ tree, width: 400, height: 200 })).not.toThrow()
  })

  it('handles layered gradients, turn/rad/grad angles, double-position stops, currentColor, and robust inline styles', () => {
    const layered = parseLinearGradient('linear-gradient(0.5turn, currentColor 0% 25%, #000 75% 100%), radial-gradient(#111, #222)', '#ff0000')
    expect(layered).toEqual({
      angle: 180,
      c0: parseColorRgba('#ff0000'),
      c1: parseColorRgba('#000'),
    })
    expect(parseLinearGradient('linear-gradient(1.5707963rad, #000, #fff)')?.angle).toBe(90)
    expect(parseLinearGradient('linear-gradient(200grad, #000, #fff)')?.angle).toBe(180)
    expect(parseLinearGradient('repeating-linear-gradient(90deg, #000, #fff)')).toBeNull()

    // Root text-only div with currentColor gradient must not crash parseTemplateHtml
    const rootGradTree = parseTemplateHtml(
      '<div style="width:100vw;height:100vh;color:#ff0000;background:linear-gradient(90deg, currentColor, #0000ff);">Hi</div>',
    )
    expect(rootGradTree.type).toBe('box')
    const rootGradIr = compileTreeToIR({
      tree: rootGradTree,
      width: 200,
      height: 100,
      solidBg: true,
    })
    const gdv = new DataView(rootGradIr.manifest.buffer, rootGradIr.manifest.byteOffset, rootGradIr.manifest.byteLength)
    expect(gdv.getUint32(32 + 44, true)).toBe(parseColorRgba('#ff0000'))
    expect(gdv.getUint32(32 + 40, true)).toBe(parseColorRgba('#0000ff'))

    expect(parseInlineStyle(
      '/* leading comment */ color: #fff !important; font-family: "Foo; Bar", sans-serif; /* mid */ background-image: url("data:image/svg+xml;utf8,<svg/>") !IMPORTANT; width: 100px /* trailing */;',
    )).toEqual({
      color: '#fff',
      fontFamily: '"Foo; Bar", sans-serif',
      backgroundImage: 'url("data:image/svg+xml;utf8,<svg/>")',
      width: '100px',
    })
  })

  it('encodes style.letterSpacing into lsQ8 (clamped int16) and warns once on runtime style.lineHeight', () => {
    const catalog = [
      {
        font: 'sans',
        size: 20,
        weight: 400,
        lineHeight: 26,
      },
    ]
    const tree = parseTemplateHtml(`
      <div style="display:flex;flex-direction:column;width:400px;height:200px;">
        <p id="px" style="font-family:sans;font-size:20px;letter-spacing:2px;">A</p>
        <p id="em" style="font-family:sans;font-size:20px;letter-spacing:-0.05em;">B</p>
        <p id="rem" style="font-family:sans;font-size:20px;letter-spacing:0.25rem;">C</p>
        <p id="norm" style="font-family:sans;font-size:20px;letter-spacing:normal;line-height:normal;">D</p>
        <p id="huge" style="font-family:sans;font-size:20px;letter-spacing:500px;">E</p>
        <p id="lh1" style="font-family:sans;font-size:20px;line-height:1.8;">F</p>
        <p id="lh2" style="font-family:sans;font-size:20px;line-height:1.8;">G</p>
        <p id="lhInh" style="font-family:sans;font-size:20px;line-height:inherit;">H</p>
      </div>
    `)
    const warnings: string[] = []
    const ir = compileTreeToIR({
      tree,
      width: 400,
      height: 200,
      fontCatalog: catalog,
      onWarning: msg => warnings.push(msg),
    })
    const dv = new DataView(ir.manifest.buffer, ir.manifest.byteOffset, ir.manifest.byteLength)
    const lsOf = (id: string) => dv.getInt16(32 + ir.nodeIndexByName[id]! * 80 + 66, true)
    expect(lsOf('px')).toBe(512) // 2px * 256
    expect(lsOf('em')).toBe(-256) // -0.05 * 20px = -1px * 256
    expect(lsOf('rem')).toBe(1024) // 0.25 * 16px = 4px * 256
    expect(lsOf('norm')).toBe(0)
    expect(lsOf('huge')).toBe(32767) // clamped int16 max
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('runtime line-height "1.8" is ignored')
    expect(warnings[0]).toContain('26px')
    expect(warnings[0]).toContain('fonts.sans.lineHeight')
  })

  it('skips non-visual tags and self-closing svg, decodes entities in attrs, matches closing tags, and collapses HTML newlines', () => {
    const tree = parseTemplateHtml(`
      <html>
        <head><title>Ignored</title><style>body{color:red}</style></head>
        <body>
          <div STYLE="font-family: &quot;Inter&quot;, sans-serif; color: #fff">
            <style>.x { display: none; }</style>
            <script>console.log("nope")</script>
            <noscript>Enable JS</noscript>
            <svg viewBox="0 0 10 10"/>
            <svg/>
            <span id="msg">Hello</span></span>
            <p id="multi">Line
              one   two<br/>Line three</p>
          </div>
        </body>
      </html>
    `)

    const collectText = (n: unknown): string => {
      if (typeof n === 'string')
        return n
      if (!n || typeof n !== 'object')
        return ''
      return ((n as { children?: unknown[] }).children ?? []).map(collectText).join('')
    }
    const allText = collectText(tree)
    expect(allText).not.toContain('Ignored')
    expect(allText).not.toContain('color:red')
    expect(allText).not.toContain('display: none')
    expect(allText).not.toContain('console.log')
    expect(allText).not.toContain('Enable JS')

    const findById = (n: unknown, id: string): { type: string, props: Record<string, unknown>, children: unknown[] } | null => {
      if (!n || typeof n !== 'object')
        return null
      const el = n as { type: string, props: Record<string, unknown>, children: unknown[] }
      if (el.props?.id === id)
        return el
      for (const ch of el.children ?? []) {
        const hit = findById(ch, id)
        if (hit)
          return hit
      }
      return null
    }
    const msg = findById(tree, 'msg')
    expect(msg?.children).toEqual(['Hello'])
    const multi = findById(tree, 'multi')
    expect(multi?.children).toEqual(['Line one two', '\n', 'Line three'])

    // Uppercase STYLE with &quot; entity decoded
    const findStyled = (n: unknown): { props: { style?: { fontFamily?: string, color?: string } } } | null => {
      if (!n || typeof n !== 'object')
        return null
      const el = n as { props: { style?: { fontFamily?: string, color?: string } }, children?: unknown[] }
      if (el.props?.style?.fontFamily)
        return el
      for (const ch of el.children ?? []) {
        const hit = findStyled(ch)
        if (hit)
          return hit
      }
      return null
    }
    const styled = findStyled(tree)
    expect(styled?.props.style?.fontFamily).toBe('"Inter", sans-serif')
    expect(styled?.props.style?.color).toBe('#fff')
  })

  it('validates u16 manifest bounds, clamps i16 node geometry, and defaults NaN opacity to 255', () => {
    const hugeText = 'x'.repeat(70_000)
    expect(() => compileTreeToIR({
      tree: {
        type: 'text',
        props: {},
        children: [hugeText],
      },
      width: 400,
      height: 200,
      fontCatalog: [
        {
          font: 'sans',
          size: 20,
          weight: 400,
          lineHeight: 25,
        },
      ],
    })).toThrow(/staticStrLen.*out of uint16 range/)

    const ir = compileTreeToIR({
      tree: {
        type: 'box',
        props: {
          style: {
            width: 50_000,
            left: -50_000,
            opacity: 'not-a-number' as unknown as number,
          },
        },
        children: [],
      },
      width: 400,
      height: 200,
      fontCatalog: [],
    })
    const dv = new DataView(ir.manifest.buffer, ir.manifest.byteOffset, ir.manifest.byteLength)
    expect(dv.getInt16(32 + 16, true)).toBe(-32768)
    expect(dv.getInt16(32 + 20, true)).toBe(32767)
    expect(ir.manifest[32 + 39]).toBe(255)
  })

  it('prefers exact font matches over substring matches and classifies generic families accurately', () => {
    const catalog = [
      {
        font: 'Inter Tight',
        size: 24,
        weight: 400,
        lineHeight: 30,
      },
      {
        font: 'Inter',
        size: 20,
        weight: 400,
        lineHeight: 25,
      },
      {
        font: 'Noto Serif',
        size: 20,
        weight: 400,
        lineHeight: 25,
      },
      {
        font: 'Charter',
        size: 20,
        weight: 400,
        lineHeight: 25,
      },
      {
        font: 'Cambria',
        size: 20,
        weight: 400,
        lineHeight: 25,
      },
      {
        font: 'Menlo',
        size: 20,
        weight: 400,
        lineHeight: 25,
      },
      {
        font: 'Inconsolata',
        size: 20,
        weight: 400,
        lineHeight: 25,
      },
      {
        font: 'Hack',
        size: 20,
        weight: 400,
        lineHeight: 25,
      },
    ]
    expect(matchPrebakedFont(catalog, 'Inter', 24, 400).index).toBe(1)
    expect(matchPrebakedFont(catalog, 'sans-serif', 20, 400).index).toBe(1)

    const serifOnly = [
      {
        font: 'Noto Serif',
        size: 20,
        weight: 400,
        lineHeight: 25,
      },
      {
        font: 'Charter',
        size: 20,
        weight: 400,
        lineHeight: 25,
      },
      {
        font: 'Cambria',
        size: 20,
        weight: 400,
        lineHeight: 25,
      },
    ]
    expect(matchPrebakedFont(serifOnly, 'sans-serif', 20, 400).matchedFamily).toBe(false)
    expect(matchPrebakedFont(serifOnly, 'serif', 20, 400).matchedFamily).toBe(true)

    for (const mono of ['Menlo', 'Inconsolata', 'Hack']) {
      const m = matchPrebakedFont([
        {
          font: mono,
          size: 20,
          weight: 400,
          lineHeight: 25,
        },
      ], 'monospace', 20, 400)
      expect(m.matchedFamily).toBe(true)
      const s = matchPrebakedFont([
        {
          font: mono,
          size: 20,
          weight: 400,
          lineHeight: 25,
        },
      ], 'sans-serif', 20, 400)
      expect(s.matchedFamily).toBe(false)
    }
  })

  it('preserves comment-like strings inside attrs, splits 2-value gap, copies ellipsis/hideIfEmpty, avoids mutating caller nodes, and validates RGBA slots', () => {
    const htmlTree = parseTemplateHtml(
      '<div style="display:flex;justify-content:center;gap:12px 24px;" name="a<!--b-->c" ellipsis="true" hideIfEmpty="false">Hello</div>',
    )
    expect(htmlTree.props.name).toBe('a<!--b-->c')
    expect(htmlTree.children[0]).toMatchObject({
      type: 'text',
      props: {
        ellipsis: 'true',
        hideIfEmpty: 'false',
      },
    })

    const ir = compileTreeToIR({
      tree: htmlTree,
      width: 400,
      height: 200,
      fontCatalog: [],
    })
    // Row gapMain = colGap (24), gapCross = rowGap (12)
    expect(ir.manifest[32 + 32]).toBe(24)
    expect(ir.manifest[32 + 33]).toBe(12)

    // flexGrow without margins must not mutate caller ElementNode.props
    const growingKid = {
      type: 'box',
      props: {
        style: { flexGrow: 1 },
      },
      children: [],
    }
    compileTreeToIR({
      tree: {
        type: 'box',
        props: {
          style: {
            width: 300,
            height: 100,
          },
        },
        children: [growingKid],
      },
      width: 300,
      height: 100,
      fontCatalog: [],
    })
    expect(growingKid.props.maxWidth).toBeUndefined()
    expect(growingKid.props.style.maxWidth).toBeUndefined()

    // Invalid RGBA image slot buffer length throws RangeError
    expect(() => compileHtmlToRuntimeIR('<img slot="av" width="4" height="4" />', {
      meta: { fonts: [] },
      values: {
        av: {
          width: 4,
          height: 4,
          data: new Uint8Array(8),
        },
      },
    })).toThrow(RangeError)
  })
})
