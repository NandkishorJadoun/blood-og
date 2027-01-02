import type { BoxSides, LinearGradient, Margin, Padding, PxContext, StyleSpec } from './types.js'

const NAMED_COLORS: Record<string, number> = {
  aliceblue: 0xF0F8FF,
  antiquewhite: 0xFAEBD7,
  aqua: 0x00FFFF,
  aquamarine: 0x7FFFD4,
  azure: 0xF0FFFF,
  beige: 0xF5F5DC,
  bisque: 0xFFE4C4,
  black: 0x000000,
  blanchedalmond: 0xFFEBCD,
  blue: 0x0000FF,
  blueviolet: 0x8A2BE2,
  brown: 0xA52A2A,
  burlywood: 0xDEB887,
  cadetblue: 0x5F9EA0,
  chartreuse: 0x7FFF00,
  chocolate: 0xD2691E,
  coral: 0xFF7F50,
  cornflowerblue: 0x6495ED,
  cornsilk: 0xFFF8DC,
  crimson: 0xDC143C,
  cyan: 0x00FFFF,
  darkblue: 0x00008B,
  darkcyan: 0x008B8B,
  darkgoldenrod: 0xB8860B,
  darkgray: 0xA9A9A9,
  darkgreen: 0x006400,
  darkgrey: 0xA9A9A9,
  darkkhaki: 0xBDB76B,
  darkmagenta: 0x8B008B,
  darkolivegreen: 0x556B2F,
  darkorange: 0xFF8C00,
  darkorchid: 0x9932CC,
  darkred: 0x8B0000,
  darksalmon: 0xE9967A,
  darkseagreen: 0x8FBC8F,
  darkslateblue: 0x483D8B,
  darkslategray: 0x2F4F4F,
  darkslategrey: 0x2F4F4F,
  darkturquoise: 0x00CED1,
  darkviolet: 0x9400D3,
  deeppink: 0xFF1493,
  deepskyblue: 0x00BFFF,
  dimgray: 0x696969,
  dimgrey: 0x696969,
  dodgerblue: 0x1E90FF,
  firebrick: 0xB22222,
  floralwhite: 0xFFFAF0,
  forestgreen: 0x228B22,
  fuchsia: 0xFF00FF,
  gainsboro: 0xDCDCDC,
  ghostwhite: 0xF8F8FF,
  gold: 0xFFD700,
  goldenrod: 0xDAA520,
  gray: 0x808080,
  green: 0x008000,
  greenyellow: 0xADFF2F,
  grey: 0x808080,
  honeydew: 0xF0FFF0,
  hotpink: 0xFF69B4,
  indianred: 0xCD5C5C,
  indigo: 0x4B0082,
  ivory: 0xFFFFF0,
  khaki: 0xF0E68C,
  lavender: 0xE6E6FA,
  lavenderblush: 0xFFF0F5,
  lawngreen: 0x7CFC00,
  lemonchiffon: 0xFFFACD,
  lightblue: 0xADD8E6,
  lightcoral: 0xF08080,
  lightcyan: 0xE0FFFF,
  lightgoldenrodyellow: 0xFAFAD2,
  lightgray: 0xD3D3D3,
  lightgreen: 0x90EE90,
  lightgrey: 0xD3D3D3,
  lightpink: 0xFFB6C1,
  lightsalmon: 0xFFA07A,
  lightseagreen: 0x20B2AA,
  lightskyblue: 0x87CEFA,
  lightslategray: 0x778899,
  lightslategrey: 0x778899,
  lightsteelblue: 0xB0C4DE,
  lightyellow: 0xFFFFE0,
  lime: 0x00FF00,
  limegreen: 0x32CD32,
  linen: 0xFAF0E6,
  magenta: 0xFF00FF,
  maroon: 0x800000,
  mediumaquamarine: 0x66CDAA,
  mediumblue: 0x0000CD,
  mediumorchid: 0xBA55D3,
  mediumpurple: 0x9370DB,
  mediumseagreen: 0x3CB371,
  mediumslateblue: 0x7B68EE,
  mediumspringgreen: 0x00FA9A,
  mediumturquoise: 0x48D1CC,
  mediumvioletred: 0xC71585,
  midnightblue: 0x191970,
  mintcream: 0xF5FFFA,
  mistyrose: 0xFFE4E1,
  moccasin: 0xFFE4B5,
  navajowhite: 0xFFDEAD,
  navy: 0x000080,
  oldlace: 0xFDF5E6,
  olive: 0x808000,
  olivedrab: 0x6B8E23,
  orange: 0xFFA500,
  orangered: 0xFF4500,
  orchid: 0xDA70D6,
  palegoldenrod: 0xEEE8AA,
  palegreen: 0x98FB98,
  paleturquoise: 0xAFEEEE,
  palevioletred: 0xDB7093,
  papayawhip: 0xFFEFD5,
  peachpuff: 0xFFDAB9,
  peru: 0xCD853F,
  pink: 0xFFC0CB,
  plum: 0xDDA0DD,
  powderblue: 0xB0E0E6,
  purple: 0x800080,
  rebeccapurple: 0x663399,
  red: 0xFF0000,
  rosybrown: 0xBC8F8F,
  royalblue: 0x4169E1,
  saddlebrown: 0x8B4513,
  salmon: 0xFA8072,
  sandybrown: 0xF4A460,
  seagreen: 0x2E8B57,
  seashell: 0xFFF5EE,
  sienna: 0xA0522D,
  silver: 0xC0C0C0,
  skyblue: 0x87CEEB,
  slateblue: 0x6A5ACD,
  slategray: 0x708090,
  slategrey: 0x708090,
  snow: 0xFFFAFA,
  springgreen: 0x00FF7F,
  steelblue: 0x4682B4,
  tan: 0xD2B48C,
  teal: 0x008080,
  thistle: 0xD8BFD8,
  tomato: 0xFF6347,
  turquoise: 0x40E0D0,
  violet: 0xEE82EE,
  wheat: 0xF5DEB3,
  white: 0xFFFFFF,
  whitesmoke: 0xF5F5F5,
  yellow: 0xFFFF00,
  yellowgreen: 0x9ACD32,
}

function packRgba(r: number, g: number, b: number, a: number): number {
  return (
    ((Math.max(0, Math.min(255, Math.round(r))) | 0)
      | ((Math.max(0, Math.min(255, Math.round(g))) | 0) << 8)
      | ((Math.max(0, Math.min(255, Math.round(b))) | 0) << 16)
      | ((Math.max(0, Math.min(255, Math.round(a))) | 0) << 24))
    >>> 0
  )
}

export function parseColorRgba(input: string | number | number[] | null | undefined): number {
  if (input == null)
    return 0
  if (typeof input === 'number')
    return input >>> 0
  if (Array.isArray(input)) {
    const [r = 0, g = 0, b = 0, a = 255] = input
    return packRgba(r, g, b, a > 1
      ? a
      : Math.round(a * 255))
  }
  const s = String(input).trim().toLowerCase()
  if (!s || s === 'none' || s === 'transparent')
    return 0
  const named = NAMED_COLORS[s]
  if (named !== undefined) {
    return packRgba((named >>> 16) & 0xFF, (named >>> 8) & 0xFF, named & 0xFF, 255)
  }
  if (s.startsWith('#')) {
    const h = s.slice(1)
    if (!/^[0-9a-f]+$/.test(h))
      throw new Error(`Unsupported color value: "${input}"`)
    if (h.length === 3) {
      return packRgba(
        Number.parseInt(h[0]! + h[0]!, 16),
        Number.parseInt(h[1]! + h[1]!, 16),
        Number.parseInt(h[2]! + h[2]!, 16),
        255,
      )
    }
    if (h.length === 4) {
      return packRgba(
        Number.parseInt(h[0]! + h[0]!, 16),
        Number.parseInt(h[1]! + h[1]!, 16),
        Number.parseInt(h[2]! + h[2]!, 16),
        Number.parseInt(h[3]! + h[3]!, 16),
      )
    }
    if (h.length === 6) {
      return packRgba(
        Number.parseInt(h.slice(0, 2), 16),
        Number.parseInt(h.slice(2, 4), 16),
        Number.parseInt(h.slice(4, 6), 16),
        255,
      )
    }
    if (h.length === 8) {
      return packRgba(
        Number.parseInt(h.slice(0, 2), 16),
        Number.parseInt(h.slice(2, 4), 16),
        Number.parseInt(h.slice(4, 6), 16),
        Number.parseInt(h.slice(6, 8), 16),
      )
    }
  }
  const m = s.match(/^rgba?\(([^)]+)\)$/)
  if (m) {
    const rawParts = m[1]!.trim().split(/[,\s/]+/).filter(Boolean)
    if (rawParts.length < 3)
      throw new Error(`Unsupported color value: "${input}"`)
    const parseChannel = (tok: string): number => {
      if (tok.endsWith('%')) {
        const n = Number.parseFloat(tok.slice(0, -1))
        if (!Number.isFinite(n))
          throw new TypeError(`Unsupported color value: "${input}"`)
        return (n / 100) * 255
      }
      const n = Number(tok)
      if (!Number.isFinite(n))
        throw new TypeError(`Unsupported color value: "${input}"`)
      return n
    }
    const parseAlpha = (tok: string): number => {
      const val = tok.endsWith('%')
        ? Number.parseFloat(tok.slice(0, -1)) / 100
        : Number(tok)
      if (!Number.isFinite(val))
        throw new TypeError(`Unsupported color value: "${input}"`)
      return Math.max(0, Math.min(1, val)) * 255
    }
    const r = parseChannel(rawParts[0]!)
    const g = parseChannel(rawParts[1]!)
    const b = parseChannel(rawParts[2]!)
    const a = rawParts[3] === undefined
      ? 255
      : Math.round(parseAlpha(rawParts[3]!))
    return packRgba(r, g, b, a)
  }
  throw new Error(`Unsupported color value: "${input}"`)
}

function extractLinearGradientBody(s: string): string | null {
  const re = /linear-gradient\(/gi
  for (let m = re.exec(s); m !== null; m = re.exec(s)) {
    const prev = m.index > 0
      ? s[m.index - 1]!
      : ''
    if (/[\w-]/.test(prev))
      continue
    const openIdx = m.index + m[0].length
    let depth = 1
    for (let i = openIdx; i < s.length; i++) {
      const ch = s[i]
      if (ch === '(') {
        depth++
      }
      else if (ch === ')') {
        depth--
        if (depth === 0)
          return s.slice(openIdx, i)
      }
    }
    return null
  }
  return null
}

export function parseLinearGradient(val: unknown, currentColor?: string): LinearGradient | null {
  if (!val)
    return null
  const body = extractLinearGradientBody(String(val).trim())
  if (body == null)
    return null
  // Split top-level commas (preserve rgba(...))
  const parts: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]
    if (ch === '(') {
      depth++
    }
    else if (ch === ')') {
      depth--
    }
    else if (ch === ',' && depth === 0) {
      parts.push(body.slice(start, i).trim())
      start = i + 1
    }
  }
  parts.push(body.slice(start).trim())
  if (parts.length < 2)
    return null

  let angle = 180
  let colorStartIdx = 0
  const first = parts[0]!.toLowerCase()
  const angleMatch = first.match(/^(-?[0-9.]+)(deg|turn|rad|grad)$/)
  if (angleMatch) {
    const n = Number.parseFloat(angleMatch[1]!)
    const unit = angleMatch[2]!
    if (unit === 'deg')
      angle = Math.round(n)
    else if (unit === 'turn')
      angle = Math.round(n * 360)
    else if (unit === 'rad')
      angle = Math.round((n * 180) / Math.PI)
    else if (unit === 'grad')
      angle = Math.round(n * 0.9)
    colorStartIdx = 1
  }
  else if (first.startsWith('to ')) {
    const dir = first.slice(3).trim()
    if (dir === 'top')
      angle = 0
    else if (dir === 'right')
      angle = 90
    else if (dir === 'bottom')
      angle = 180
    else if (dir === 'left')
      angle = 270
    else if (dir === 'top right' || dir === 'right top')
      angle = 45
    else if (dir === 'bottom right' || dir === 'right bottom')
      angle = 135
    else if (dir === 'bottom left' || dir === 'left bottom')
      angle = 225
    else if (dir === 'top left' || dir === 'left top')
      angle = 315
    colorStartIdx = 1
  }
  const colorParts = parts.slice(colorStartIdx)
  if (colorParts.length < 2)
    return null
  const stripStop = (c: string): string =>
    c.replace(/(?:\s+-?[0-9.]+(?:%|px|em|rem)){1,2}\s*$/i, '').trim()
  const resolveStop = (raw: string): number => {
    const c = stripStop(raw)
    if (c.toLowerCase() === 'currentcolor')
      return parseColorRgba(currentColor ?? '#000')
    return parseColorRgba(c)
  }
  return {
    angle,
    c0: resolveStop(colorParts[0]!),
    c1: resolveStop(colorParts[colorParts.length - 1]!),
  }
}

export function parsePx(val: unknown, fallback = 0, ctx: PxContext | null = null): number {
  if (val == null)
    return fallback
  if (typeof val === 'number')
    return val
  const s = String(val).trim().toLowerCase()
  if (!s)
    return fallback
  if (s.endsWith('rem')) {
    const n = Number.parseFloat(s)
    return Number.isFinite(n)
      ? n * (ctx?.rootFontSize ?? 16)
      : fallback
  }
  if (s.endsWith('em')) {
    const n = Number.parseFloat(s)
    return Number.isFinite(n)
      ? n * (ctx?.fontSize ?? ctx?.rootFontSize ?? 16)
      : fallback
  }
  if (ctx) {
    if (s.endsWith('vw')) {
      const n = Number.parseFloat(s)
      return Number.isFinite(n)
        ? (n / 100) * ctx.canvasW
        : fallback
    }
    if (s.endsWith('vh')) {
      const n = Number.parseFloat(s)
      return Number.isFinite(n)
        ? (n / 100) * ctx.canvasH
        : fallback
    }
    if (s.endsWith('%')) {
      const n = Number.parseFloat(s)
      const ref = ctx.refSize ?? ctx.canvasW
      return Number.isFinite(n)
        ? (n / 100) * ref
        : fallback
    }
  }
  const n = Number.parseFloat(s)
  return Number.isFinite(n)
    ? n
    : fallback
}

function parseBoxSides(
  shorthand: number | string | undefined,
  x: number | string | undefined,
  y: number | string | undefined,
  t: number | string | undefined,
  r: number | string | undefined,
  b: number | string | undefined,
  l: number | string | undefined,
  ctx: PxContext | null = null,
  clampMin = 0,
): BoxSides {
  let top = 0
  let right = 0
  let bottom = 0
  let left = 0
  if (shorthand != null) {
    const parts
      = typeof shorthand === 'number'
        ? [shorthand]
        : String(shorthand).trim().split(/\s+/).map(p => parsePx(p, 0, ctx))
    if (parts.length === 1) {
      top = right = bottom = left = parts[0]!
    }
    else if (parts.length === 2) {
      top = bottom = parts[0]!
      right = left = parts[1]!
    }
    else if (parts.length === 3) {
      top = parts[0]!
      right = left = parts[1]!
      bottom = parts[2]!
    }
    else if (parts.length >= 4) {
      top = parts[0]!
      right = parts[1]!
      bottom = parts[2]!
      left = parts[3]!
    }
  }
  if (x != null) {
    const px = parsePx(x, 0, ctx)
    left = right = px
  }
  if (y != null) {
    const py = parsePx(y, 0, ctx)
    top = bottom = py
  }
  if (t != null)
    top = parsePx(t, top, ctx)
  if (r != null)
    right = parsePx(r, right, ctx)
  if (b != null)
    bottom = parsePx(b, bottom, ctx)
  if (l != null)
    left = parsePx(l, left, ctx)
  const clamp = (v: number): number => Math.max(clampMin, Math.min(255, Math.round(v)))
  return {
    top: clamp(top),
    right: clamp(right),
    bottom: clamp(bottom),
    left: clamp(left),
  }
}

export function parsePadding(style: StyleSpec = {}, ctx: PxContext | null = null): Padding {
  return parseBoxSides(
    style.padding,
    style.paddingX ?? style.paddingHorizontal,
    style.paddingY ?? style.paddingVertical,
    style.paddingTop,
    style.paddingRight,
    style.paddingBottom,
    style.paddingLeft,
    ctx,
    0,
  )
}

export function parseMargin(style: StyleSpec = {}, ctx: PxContext | null = null): Margin {
  return parseBoxSides(
    style.margin,
    style.marginX ?? style.marginHorizontal,
    style.marginY ?? style.marginVertical,
    style.marginTop,
    style.marginRight,
    style.marginBottom,
    style.marginLeft,
    ctx,
    0,
  )
}

const BORDER_STYLES = new Set([
  'none',
  'hidden',
  'dotted',
  'dashed',
  'solid',
  'double',
  'groove',
  'ridge',
  'inset',
  'outset',
])

export function parseBorder(
  style: StyleSpec = {},
  currentColor?: string,
  ctx: PxContext | null = null,
): { width: number, rgba: number } {
  let width = 0
  let color: string | null = style.borderColor ?? null
  if (style.border != null) {
    const s = String(style.border).trim()
    const wm = s.match(/([0-9.]+(?:px|em|rem|vw|vh))/i)
    if (wm)
      width = parsePx(wm[1]!, 0, ctx)
    if (!color) {
      const fnMatch = s.match(/rgba?\([^)]+\)|#[0-9a-f]{3,8}/i)
      if (fnMatch) {
        color = fnMatch[0]
      }
      else {
        for (const tok of s.split(/\s+/)) {
          const low = tok.toLowerCase()
          if (BORDER_STYLES.has(low) || /^-?[0-9.]+(?:px|em|rem|vw|vh|%)?$/.test(low))
            continue
          if (low === 'currentcolor' || low === 'transparent' || low in NAMED_COLORS) {
            color = tok
            break
          }
        }
      }
    }
  }
  if (style.borderWidth != null)
    width = parsePx(style.borderWidth, width, ctx)
  const resolvedColor = color && color.trim().toLowerCase() === 'currentcolor'
    ? (currentColor ?? null)
    : color
  return {
    width: Math.max(0, Math.min(255, Math.round(width))),
    rgba: resolvedColor
      ? parseColorRgba(resolvedColor)
      : 0,
  }
}

export function parseAlign(val: unknown): number {
  switch (String(val ?? 'start').toLowerCase()) {
    case 'center':
      return 1
    case 'end':
    case 'flex-end':
    case 'right':
      return 2
    case 'stretch':
      return 3
    default:
      return 0
  }
}

export function parseJustify(val: unknown): number {
  switch (String(val ?? 'start').toLowerCase()) {
    case 'center':
      return 1
    case 'end':
    case 'flex-end':
      return 2
    case 'space-between':
      return 3
    default:
      return 0
  }
}

export function camelCaseCss(prop: string): string {
  const out = prop
    .trim()
    .toLowerCase()
    .replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase())
  return out === 'webkitLineClamp'
    ? 'WebkitLineClamp'
    : out
}

export function parseInlineStyle(styleStr: string): StyleSpec {
  const style: StyleSpec = {}
  if (!styleStr)
    return style
  const src = String(styleStr)
  let cleaned = ''
  let quote: string | null = null
  let parenDepth = 0
  const flush = (decl: string): void => {
    const idx = decl.indexOf(':')
    if (idx < 0)
      return
    const key = camelCaseCss(decl.slice(0, idx))
    const val = decl.slice(idx + 1).replace(/\s*!important\s*$/i, '').trim()
    if (key)
      style[key] = val
  }

  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!
    if (quote) {
      cleaned += ch
      if (ch === '\\' && i + 1 < src.length) {
        cleaned += src[++i]!
      }
      else if (ch === quote) {
        quote = null
      }
      continue
    }
    if (ch === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2)
      if (end < 0)
        break
      i = end + 1
      cleaned += ' '
      continue
    }
    if (ch === '"' || ch === '\'') {
      quote = ch
      cleaned += ch
      continue
    }
    if (ch === '(') {
      parenDepth++
      cleaned += ch
      continue
    }
    if (ch === ')') {
      if (parenDepth > 0)
        parenDepth--
      cleaned += ch
      continue
    }
    if (ch === ';' && parenDepth === 0) {
      flush(cleaned)
      cleaned = ''
      continue
    }
    cleaned += ch
  }
  if (cleaned)
    flush(cleaned)
  return style
}
