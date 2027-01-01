// Zero-dependency HTML/CSS -> cf-og Mini-Flex Binary IR ("BOGF" v2) compiler.
// Runs identically in Cloudflare Workers, Node, and Bun (no Node built-ins, no Resvg).

export const MANIFEST_MAGIC = 0x46474F42 // "BOGF"
const PAYLOAD_MAGIC = 0x50474F42 // "BOGP"

const NODE_BOX = 0
const NODE_TEXT = 1
const NODE_PILL_LIST = 2
const NODE_IMAGE = 3

const FLAG_UPPERCASE = 1
const FLAG_HAS_BORDER = 2
const FLAG_HIDE_IF_EMPTY = 4
const FLAG_FLEX_ROW = 8
const FLAG_FLEX_WRAP = 16
const FLAG_POS_ABS = 32
const FLAG_HAS_BG = 64
const FLAG_STATIC_TEXT = 128

const XFLAG_WIDTH_STEP = 1
const XFLAG_ELLIPSIS = 4
const XFLAG_FLEX_SHRINK = 8

const MFLAG_SOLID_BG = 1
const MFLAG_ROOT_GRAD = 2

const PSLOT_TEXT = 0
const PSLOT_LIST = 1
const PSLOT_RGBA = 2
const PSLOT_SPRITE = 3

const PAYLOAD_HDR_SIZE = 12
const PAYLOAD_DEBUG = 1
const NODE_STRIDE = 64
const NONE_U16 = 0xFFFF
const NONE_U8 = 0xFF
const LIST_SEP = '\x1F'

const textEncoder = new TextEncoder()

// ---------------------------------------------------------------------------
// Shared Types
// ---------------------------------------------------------------------------

export interface AtlasFontInfo {
  font: string
  size: number
  weight?: number
  lineHeight: number
  letterSpacing?: number
}

export interface FontSlotSpec {
  font: string
  size: number
  weight?: number
  lineHeight?: number
  letterSpacing?: number
}

export interface StyleSpec {
  display?: 'flex'
  flexDirection?: 'row' | 'column'
  flexWrap?: 'nowrap' | 'wrap'
  gap?: number | string
  rowGap?: number | string
  columnGap?: number | string
  padding?: number | string
  paddingX?: number | string
  paddingHorizontal?: number | string
  paddingY?: number | string
  paddingVertical?: number | string
  paddingTop?: number | string
  paddingRight?: number | string
  paddingBottom?: number | string
  paddingLeft?: number | string
  margin?: number | string
  marginX?: number | string
  marginHorizontal?: number | string
  marginY?: number | string
  marginVertical?: number | string
  marginTop?: number | string
  marginRight?: number | string
  marginBottom?: number | string
  marginLeft?: number | string
  boxSizing?: 'border-box' | 'content-box'
  alignItems?: 'start' | 'flex-start' | 'center' | 'end' | 'flex-end' | 'stretch'
  justifyContent?: 'start' | 'flex-start' | 'center' | 'end' | 'flex-end' | 'space-between'
  flexGrow?: number
  flexShrink?: number
  position?: 'relative' | 'absolute'
  x?: number | string
  y?: number | string
  left?: number | string
  top?: number | string
  width?: number | string
  height?: number | string
  maxWidth?: number | string
  maxHeight?: number | string
  borderRadius?: number | string
  border?: string
  borderWidth?: number | string
  borderColor?: string
  backgroundColor?: string
  background?: string
  color?: string
  opacity?: number
  fontFamily?: string
  fontSize?: number | string
  fontWeight?: number | string
  lineHeight?: number | string
  letterSpacing?: number | string
  textAlign?: 'left' | 'center' | 'right'
  textTransform?: 'none' | 'uppercase'
  textOverflow?: 'clip' | 'ellipsis'
  WebkitLineClamp?: number
  [key: string]: unknown
}

export interface ElementProps {
  name?: string
  id?: string
  slot?: string
  kind?: string
  font?: string
  fontSlot?: string
  sprite?: string
  items?: string[]
  static?: boolean
  style?: StyleSpec
  pillStyle?: StyleSpec
  sizeSteps?: Array<number | string | Partial<FontSlotSpec>>
  maxLines?: number
  ellipsis?: boolean
  uppercase?: boolean
  hideIfEmpty?: boolean
  baselineOffset?: number
  letterSpacingPx?: number
  x?: number
  y?: number
  width?: number
  height?: number
  maxWidth?: number
  maxHeight?: number
  _pillBgRgba?: number
  _pillFgRgba?: number
  _pillBorder?: { width: number, rgba: number }
  _pillRadius?: number
  [key: string]: unknown
}

export interface ElementNode {
  type: string
  props: ElementProps
  children: Array<ElementNode | string>
}

export type OgVNodeChild =
  | OgVNode
  | string
  | number
  | boolean
  | null
  | undefined
  | OgVNodeChild[]

export type OgVNodeType =
  | string
  | symbol
  | ((props: any) => unknown)
  | null
  | undefined

export interface OgVNode {
  type: OgVNodeType
  props?: Record<string, any> | null
  children?: OgVNodeChild
}

export type OgInput = string | OgVNode

type ChildInput = ElementNode | string | null | undefined | false

export interface RgbaImageInput {
  width: number
  height: number
  data: Uint8Array | ArrayBuffer
}

export type SlotValue = string | string[] | RgbaImageInput | number | null | undefined
export type SlotKind = 'text' | 'list' | 'image'

export interface RuntimeIRMeta {
  width?: number
  height?: number
  bandHeight?: number
  fonts?: AtlasFontInfo[]
  sprites?: Record<string, number>
}

export interface CompileTreeOptions {
  tree: ElementNode
  width: number
  height: number
  bandHeight?: number
  debugColor?: string
  fontNames?: string[]
  fontSlotsSpec?: Record<string, FontSlotSpec>
  spriteIndexByName?: Map<string, number>
  fontCatalog?: AtlasFontInfo[] | null
  solidBg?: boolean
  inlineValues?: Record<string, SlotValue> | null
  onWarning?: (message: string) => void
}

export interface CompileTreeResult {
  manifest: Uint8Array
  fontSlotList: AtlasFontInfo[]
  slotNames: string[]
  slotKinds: SlotKind[]
  nodeIndexByName: Record<string, number>
  nodeCount: number
  warnings: string[]
}

export interface CompileHtmlRuntimeOptions {
  meta?: RuntimeIRMeta
  width?: number
  height?: number
  bandHeight?: number
  debugColor?: string
  solidBg?: boolean
  debug?: boolean
  values?: Record<string, SlotValue>
  onWarning?: (message: string) => void
}

export interface CompileHtmlRuntimeResult {
  manifest: Uint8Array
  payload: Uint8Array
  nodeCount: number
  slotCount: number
  width: number
  height: number
  warnings: string[]
}

export interface PxContext {
  canvasW: number
  canvasH: number
  refSize?: number
}

// ---------------------------------------------------------------------------
// Color, Gradient & CSS Value Parsers
// ---------------------------------------------------------------------------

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
    if (h.length === 3) {
      return packRgba(
        Number.parseInt(h[0]! + h[0]!, 16),
        Number.parseInt(h[1]! + h[1]!, 16),
        Number.parseInt(h[2]! + h[2]!, 16),
        255,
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
    const parts = m[1]!.split(/[,\s/]+/).filter(Boolean).map(Number)
    const r = parts[0] ?? 0
    const g = parts[1] ?? 0
    const b = parts[2] ?? 0
    const a = parts[3] === undefined
      ? 255
      : Math.round(parts[3] * (parts[3] <= 1
          ? 255
          : 1))
    return packRgba(r, g, b, a)
  }
  throw new Error(`Unsupported color value: "${input}"`)
}

export interface LinearGradient {
  angle: number
  c0: number
  c1: number
}

export function parseLinearGradient(val: unknown): LinearGradient | null {
  if (!val)
    return null
  const s = String(val).trim()
  const m = s.match(/linear-gradient\(([\s\S]+)\)/i)
  if (!m)
    return null
  const body = m[1]!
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
  if (first.endsWith('deg')) {
    angle = Math.round(Number.parseFloat(first))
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
  const stripStop = (c: string): string => c.replace(/\s+[0-9.]+(%|px)\s*$/i, '').trim()
  return {
    angle,
    c0: parseColorRgba(stripStop(colorParts[0]!)),
    c1: parseColorRgba(stripStop(colorParts[colorParts.length - 1]!)),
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

interface BoxSides {
  top: number
  right: number
  bottom: number
  left: number
}

export type Padding = BoxSides
export type Margin = BoxSides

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

export function parseLineHeight(val: unknown, fontSize: number, fallbackRatio = 1.25): number {
  const fallback = Math.round(fontSize * fallbackRatio)
  if (val == null)
    return fallback
  if (typeof val === 'number') {
    if (!Number.isFinite(val) || val < 0)
      return fallback
    return val <= 3
      ? Math.round(fontSize * val)
      : Math.round(val)
  }
  const s = String(val).trim().toLowerCase()
  if (!s || s === 'normal' || s === 'inherit' || s === 'initial' || s === 'unset')
    return fallback
  if (s.endsWith('%')) {
    const n = Number.parseFloat(s.slice(0, -1))
    return Number.isFinite(n) && n >= 0
      ? Math.round(fontSize * (n / 100))
      : fallback
  }
  if (s.endsWith('em') || s.endsWith('rem')) {
    const n = Number.parseFloat(s)
    return Number.isFinite(n) && n >= 0
      ? Math.round(fontSize * n)
      : fallback
  }
  if (s.endsWith('px')) {
    const n = Number.parseFloat(s.slice(0, -2))
    return Number.isFinite(n) && n >= 0
      ? Math.round(n)
      : fallback
  }
  if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(s)) {
    const n = Number.parseFloat(s)
    return Number.isFinite(n) && n >= 0
      ? Math.round(fontSize * n)
      : fallback
  }
  return fallback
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

export function parseBorder(style: StyleSpec = {}, currentColor?: string): { width: number, rgba: number } {
  let width = 0
  let color: string | null = style.borderColor ?? null
  if (style.border != null) {
    const s = String(style.border).trim()
    const wm = s.match(/([0-9.]+)px/i)
    if (wm)
      width = Number.parseFloat(wm[1]!)
    if (!color) {
      const fnMatch = s.match(/rgba?\([^)]+\)|#[0-9a-f]{3,8}/i)
      if (fnMatch) {
        color = fnMatch[0]
      }
      else {
        for (const tok of s.split(/\s+/)) {
          const low = tok.toLowerCase()
          if (BORDER_STYLES.has(low) || /^-?[0-9.]+(?:px|em|rem|%)?$/.test(low))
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
    width = parsePx(style.borderWidth, width)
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

function parseAlign(val: unknown): number {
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

function parseJustify(val: unknown): number {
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

// ---------------------------------------------------------------------------
// Declarative / JSX-compatible Element Helpers
// ---------------------------------------------------------------------------

function h(
  type: string,
  props: ElementProps = {},
  ...children: Array<ChildInput | Array<ElementNode | string>>
): ElementNode {
  const flat = children.flat(Infinity).filter((c): c is ElementNode | string => c != null && c !== false)
  return { type, props: props ?? {}, children: flat }
}

// ---------------------------------------------------------------------------
// Zero-Dependency HTML + Inline CSS Parser
// ---------------------------------------------------------------------------

function camelCaseCss(prop: string): string {
  return prop
    .trim()
    .toLowerCase()
    .replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase())
}

export function parseInlineStyle(styleStr: string): StyleSpec {
  const style: StyleSpec = {}
  if (!styleStr)
    return style
  for (const decl of String(styleStr).split(';')) {
    const idx = decl.indexOf(':')
    if (idx < 0)
      continue
    const key = camelCaseCss(decl.slice(0, idx))
    const val = decl.slice(idx + 1).trim()
    if (key)
      style[key] = val
  }
  return style
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, '\'')
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, n: string) => String.fromCodePoint(Number.parseInt(n, 16)))
}

const VOID_TAGS = new Set([
  'img',
  'slot',
  'br',
  'hr',
  'input',
  'meta',
  'link',
])

function findTagEnd(src: string, start: number): number {
  let quote: string | null = null
  for (let i = start + 1; i < src.length; i++) {
    const ch = src[i]!
    if (quote) {
      if (ch === quote)
        quote = null
    }
    else if (ch === '"' || ch === '\'') {
      quote = ch
    }
    else if (ch === '>') {
      return i
    }
  }
  return -1
}

export function parseTemplateHtml(html: string): { tree: ElementNode, staticSvgs: string[] } {
  const src = String(html).replace(/<!--[\s\S]*?-->/g, '')
  const root: ElementNode = { type: 'root', props: {}, children: [] }
  const stack: ElementNode[] = [root]
  const staticSvgs: string[] = []

  let i = 0
  while (i < src.length) {
    const lt = src.indexOf('<', i)
    if (lt < 0) {
      const text = decodeHtmlEntities(src.slice(i))
      if (text.trim())
        stack[stack.length - 1]!.children.push(text.trim())
      break
    }
    if (lt > i) {
      const raw = src.slice(i, lt)
      const text = decodeHtmlEntities(raw)
      if (text.trim())
        stack[stack.length - 1]!.children.push(text.trim())
    }

    // Raw <svg ...>...</svg> block captured verbatim for build-time static chrome rasterization
    if (src.slice(lt, lt + 4).toLowerCase() === '<svg' && /[\s>]/.test(src[lt + 4] ?? '')) {
      const closeIdx = src.toLowerCase().indexOf('</svg>', lt)
      if (closeIdx < 0)
        throw new Error('Unclosed <svg> tag in templateHtml')
      staticSvgs.push(src.slice(lt, closeIdx + 6))
      i = closeIdx + 6
      continue
    }

    if (src[lt + 1] === '/') {
      const gt = findTagEnd(src, lt)
      if (gt < 0)
        throw new Error('Unclosed closing tag in templateHtml')
      if (stack.length > 1)
        stack.pop()
      i = gt + 1
      continue
    }

    const gt = findTagEnd(src, lt)
    if (gt < 0)
      throw new Error('Unclosed opening tag in templateHtml')
    let tagBody = src.slice(lt + 1, gt).trim()
    const selfClose = tagBody.endsWith('/')
    if (selfClose)
      tagBody = tagBody.slice(0, -1).trim()

    const spMatch = tagBody.match(/^([\w-]+)/)
    if (!spMatch) {
      i = gt + 1
      continue
    }
    const tag = spMatch[1]!.toLowerCase()
    if (tag === 'br') {
      stack[stack.length - 1]!.children.push('\n')
      i = gt + 1
      continue
    }
    const attrStr = tagBody.slice(tag.length)
    const props: ElementProps = {}
    const attrRe = /([a-z_:][\w.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/gi
    for (let m = attrRe.exec(attrStr); m !== null; m = attrRe.exec(attrStr)) {
      const k = m[1]!
      const v: string | boolean = m[2] ?? m[3] ?? m[4] ?? true
      applyDataProp(props, k, v)
    }

    const nodeType = mapTagToNodeType(tag, props)

    const node: ElementNode = { type: nodeType, props, children: [] }
    stack[stack.length - 1]!.children.push(node)
    if (!selfClose && !VOID_TAGS.has(tag)) {
      stack.push(node)
    }
    i = gt + 1
  }

  for (const ch of root.children) promoteTextBoxes(ch)

  const first = root.children[0]
  return {
    tree:
      root.children.length === 1 && first && typeof first === 'object'
        ? first
        : h('box', {}, ...root.children),
    staticSvgs,
  }
}

function mapTagToNodeType(tag: string, props: ElementProps): string {
  return tag === 'img' || tag === 'image'
    ? 'image'
    : tag === 'slot'
      ? props.kind ?? 'text'
      : tag === 'span' || tag === 'p' || tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'text'
        ? 'text'
        : 'box'
}

const REACT_FRAGMENT = Symbol.for('react.fragment')

function isPromiseLike(value: unknown): boolean {
  return (
    value != null
    && (typeof value === 'object' || typeof value === 'function')
    && typeof (value as { then?: unknown }).then === 'function'
  )
}

function isFragmentType(type: unknown): boolean {
  return (
    type === ''
    || type === undefined
    || type === null
    || type === REACT_FRAGMENT
    || (typeof type === 'symbol' && type.description?.toLowerCase().includes('fragment') === true)
  )
}

function isVNodeLike(value: unknown): value is OgVNode {
  return value != null && typeof value === 'object' && !Array.isArray(value) && 'type' in value
}

function normalizeStyleValue(raw: unknown): StyleSpec | undefined {
  if (raw == null)
    return undefined
  if (typeof raw === 'string')
    return parseInlineStyle(raw)
  if (typeof raw !== 'object' || Array.isArray(raw))
    return undefined
  const out: StyleSpec = {}
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (val === undefined || val === null)
      continue
    const normKey = key.includes('-')
      ? camelCaseCss(key)
      : key
    out[normKey] = val
  }
  return out
}

function applyVNodeProp(props: ElementProps, key: string, value: unknown): void {
  if (key === 'children' || key === 'key' || key === 'ref' || value === undefined)
    return
  if (key === 'style') {
    const style = normalizeStyleValue(value)
    if (style)
      props.style = style
    return
  }
  props[key] = value
}

function normalizeVNodeChildren(raw: unknown, out: Array<ElementNode | string>): void {
  if (raw == null || typeof raw === 'boolean')
    return
  if (Array.isArray(raw)) {
    for (const item of raw) normalizeVNodeChildren(item, out)
    return
  }
  if (typeof raw === 'string') {
    if (raw.length > 0 && !(raw.trim().length === 0 && (raw.includes('\n') || raw.includes('\r'))))
      out.push(raw)
    return
  }
  if (typeof raw === 'number') {
    out.push(String(raw))
    return
  }
  if (isPromiseLike(raw)) {
    throw new Error(
      'cf-og: async components returning a Promise are not supported. Resolve async data before calling ImageResponse.',
    )
  }
  if (!isVNodeLike(raw)) {
    throw new TypeError(
      `cf-og: unsupported JSX/VNode child value of type "${typeof raw}".`,
    )
  }
  const normalized = normalizeVNodeList(raw)
  for (const node of normalized) out.push(node)
}

function normalizeVNodeList(vnode: OgVNode): Array<ElementNode | string> {
  if (isPromiseLike(vnode)) {
    throw new Error(
      'cf-og: async components returning a Promise are not supported. Resolve async data before calling ImageResponse.',
    )
  }
  if (!isVNodeLike(vnode)) {
    throw new TypeError(
      'cf-og: expected a JSX/VNode element object with a `type` property.',
    )
  }

  const { type } = vnode
  const rawProps = vnode.props ?? {}
  const rawChildren = rawProps.children !== undefined
    ? rawProps.children
    : vnode.children

  if (typeof type === 'function') {
    const componentProps = rawProps.children === undefined && vnode.children !== undefined
      ? { ...rawProps, children: vnode.children }
      : rawProps
    const rendered = type(componentProps)
    if (isPromiseLike(rendered)) {
      throw new Error(
        `cf-og: async component "${type.name || 'anonymous'}" returning a Promise is not supported. Resolve async data before calling ImageResponse.`,
      )
    }
    const out: Array<ElementNode | string> = []
    normalizeVNodeChildren(rendered, out)
    return out
  }

  if (isFragmentType(type)) {
    const out: Array<ElementNode | string> = []
    normalizeVNodeChildren(rawChildren, out)
    return out
  }

  if (typeof type !== 'string') {
    throw new TypeError(
      `cf-og: unsupported JSX/VNode element type "${String(type)}". Expected a tag name string, fragment, or function component.`,
    )
  }

  const tag = type.toLowerCase()
  if (tag === 'br')
    return ['\n']
  if (tag === 'svg')
    return []

  const props: ElementProps = {}
  for (const [k, v] of Object.entries(rawProps)) {
    applyVNodeProp(props, k, v)
  }

  const children: Array<ElementNode | string> = []
  normalizeVNodeChildren(rawChildren, children)
  const nodeType = mapTagToNodeType(tag, props)
  return [
    { type: nodeType, props, children },
  ]
}

/**
 * Normalize a JSX element (React / Preact / Hono) into an `ElementNode` tree
 * without hooks, state, or reconciler dependencies.
 */
export function normalizeVNodeToElementNode(input: OgVNode): ElementNode {
  if (isPromiseLike(input)) {
    throw new Error(
      'cf-og: async components returning a Promise are not supported. Resolve async data before calling ImageResponse.',
    )
  }
  if (!isVNodeLike(input)) {
    throw new TypeError(
      'cf-og: expected an HTML string or a JSX/VNode element object with a `type` property.',
    )
  }

  const nodes = normalizeVNodeList(input)
  for (const ch of nodes) promoteTextBoxes(ch)

  const first = nodes[0]
  if (nodes.length === 1 && first && typeof first === 'object') {
    return first
  }
  return h('box', {}, ...nodes)
}

function applyDataProp(props: ElementProps, k: string, v: unknown): void {
  if (k === 'style' && typeof v === 'string') {
    props.style = parseInlineStyle(v)
  }
  else {
    props[k] = v
  }
}

const TEXT_STYLE_KEYS: (keyof StyleSpec)[] = [
  'color',
  'fontFamily',
  'fontSize',
  'fontWeight',
  'lineHeight',
  'letterSpacing',
  'textTransform',
  'textAlign',
  'whiteSpace',
  'textOverflow',
  'WebkitLineClamp',
]

function hasFlexAlign(style: StyleSpec | undefined): boolean {
  if (!style)
    return false
  const jc = String(style.justifyContent ?? '').trim().toLowerCase()
  const ai = String(style.alignItems ?? '').trim().toLowerCase()
  return (
    jc === 'center'
    || jc === 'end'
    || jc === 'flex-end'
    || ai === 'center'
    || ai === 'end'
    || ai === 'flex-end'
  )
}

// Promote <div> elements that contain ONLY text strings (no child elements) to "text" nodes.
// When flex alignment (`justifyContent` / `alignItems`) is present, keep the outer "box" so
// flex layout runs, and wrap the text strings in an implicit child "text" node.
function promoteTextBoxes(node: ElementNode | string): ElementNode | string {
  if (!node || typeof node !== 'object')
    return node
  node.children = node.children.map(promoteTextBoxes)
  if (
    node.type === 'box'
    && !node.props.slot
    && node.children.length > 0
    && node.children.every(c => typeof c === 'string')
  ) {
    if (hasFlexAlign(node.props.style)) {
      const childStyle: StyleSpec = {}
      if (node.props.style) {
        for (const key of TEXT_STYLE_KEYS) {
          if (node.props.style[key] !== undefined)
            (childStyle as Record<string, unknown>)[key] = node.props.style[key]
        }
      }
      const childProps: ElementProps = { style: childStyle }
      if (node.props.maxLines !== undefined)
        childProps.maxLines = node.props.maxLines
      if (node.props.uppercase !== undefined)
        childProps.uppercase = node.props.uppercase
      if (node.props.font !== undefined)
        childProps.font = node.props.font
      node.children = [
        h('text', childProps, ...node.children),
      ]
    }
    else {
      node.type = 'text'
    }
  }
  return node
}

const GENERIC_FONT_FAMILIES = new Set([
  'sans-serif',
  'serif',
  'monospace',
  'system-ui',
  'ui-sans-serif',
  'ui-serif',
  'ui-monospace',
  'ui-rounded',
  'cursive',
  'fantasy',
])

export function parseFontFamilyList(val: unknown): string[] {
  if (val == null)
    return []
  const s = String(val).trim()
  if (!s)
    return []
  const out: string[] = []
  let quote: string | null = null
  let start = 0
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!
    if (quote) {
      if (ch === quote)
        quote = null
    }
    else if (ch === '\'' || ch === '"') {
      quote = ch
    }
    else if (ch === ',') {
      const part = s.slice(start, i).trim().replace(/^['"]|['"]$/g, '').trim()
      if (part)
        out.push(part)
      start = i + 1
    }
  }
  const tail = s.slice(start).trim().replace(/^['"]|['"]$/g, '').trim()
  if (tail)
    out.push(tail)
  return out
}

function matchesGenericFamily(fontName: string, generic: string): boolean {
  const f = fontName.toLowerCase()
  if (generic === 'monospace' || generic === 'ui-monospace')
    return /mono|code|courier|consolas|jetbrains/.test(f)
  if (generic === 'serif' || generic === 'ui-serif')
    return !f.includes('sans') && /serif|newsreader|bitter|georgia|merriweather|playfair|lora|garamond|times|charter|cambria/.test(f)
  if (generic === 'sans-serif' || generic === 'system-ui' || generic === 'ui-sans-serif' || generic === 'ui-rounded')
    return !/mono|code|courier|consolas/.test(f) && (/sans|inter|jakarta|roboto|geist|helvetica|arial|open|noto|lato/.test(f) || !/serif|newsreader|bitter|georgia|merriweather|playfair|lora|garamond|times/.test(f))
  return false
}

function pickBestFontSlot(
  fontCatalog: AtlasFontInfo[],
  indices: number[],
  reqSize: number,
  reqWeight: number,
): number {
  let bestIdx = indices[0] ?? 0
  let bestScore = Infinity
  for (const i of indices) {
    const f = fontCatalog[i]!
    const sizePenalty = Math.abs((f.size ?? 20) - reqSize) * 10
    const weightPenalty = Math.abs((f.weight ?? 400) - reqWeight) * 0.05
    const score = sizePenalty + weightPenalty
    if (score < bestScore) {
      bestScore = score
      bestIdx = i
    }
  }
  return bestIdx
}

interface FontMatchResult {
  index: number
  matchedFamily: boolean
  matchedCandidate: string | null
  requestedSize: number
}

function matchPrebakedFont(
  fontCatalog: AtlasFontInfo[],
  requestedFamily: string | undefined,
  requestedSize: number | undefined,
  requestedWeight: number | undefined,
): FontMatchResult {
  const reqSize = requestedSize !== undefined && Number.isFinite(requestedSize) && requestedSize > 0
    ? requestedSize
    : 20
  const reqWeight = requestedWeight !== undefined && Number.isFinite(requestedWeight)
    ? requestedWeight
    : 400
  if (fontCatalog.length === 0) {
    return {
      index: 0,
      matchedFamily: false,
      matchedCandidate: null,
      requestedSize: reqSize,
    }
  }

  const candidates = parseFontFamilyList(requestedFamily)
  for (const rawCand of candidates) {
    const cand = rawCand.toLowerCase()
    if (GENERIC_FONT_FAMILIES.has(cand)) {
      const genericMatches: number[] = []
      for (let i = 0; i < fontCatalog.length; i++) {
        if (matchesGenericFamily(String(fontCatalog[i]!.font ?? ''), cand))
          genericMatches.push(i)
      }
      if (genericMatches.length > 0) {
        return {
          index: pickBestFontSlot(fontCatalog, genericMatches, reqSize, reqWeight),
          matchedFamily: true,
          matchedCandidate: rawCand,
          requestedSize: reqSize,
        }
      }
      continue
    }
    const exactMatches: number[] = []
    for (let i = 0; i < fontCatalog.length; i++) {
      const fName = String(fontCatalog[i]!.font ?? '').toLowerCase()
      if (fName && (fName === cand || fName.includes(cand) || cand.includes(fName)))
        exactMatches.push(i)
    }
    if (exactMatches.length > 0) {
      return {
        index: pickBestFontSlot(fontCatalog, exactMatches, reqSize, reqWeight),
        matchedFamily: true,
        matchedCandidate: rawCand,
        requestedSize: reqSize,
      }
    }
  }

  const allIndices = fontCatalog.map((_, i) => i)
  return {
    index: pickBestFontSlot(fontCatalog, allIndices, reqSize, reqWeight),
    matchedFamily: candidates.length === 0,
    matchedCandidate: null,
    requestedSize: reqSize,
  }
}

// ---------------------------------------------------------------------------
// Tree -> Flat BFS Mini-Flex Binary IR ("BOGF" v2)
// ---------------------------------------------------------------------------

function normalizeFontKey(
  font: string,
  size: number,
  weight: number | undefined,
  lineHeight: number,
  letterSpacing: number | undefined,
): string {
  return `${font}|${Math.round(size)}|${Math.round(weight ?? 400)}|${Math.round(lineHeight)}|${(letterSpacing ?? 0).toFixed(4)}`
}

interface IRNode {
  kind: number
  flags: number
  xflags: number
  maxLines: number
  alignItems: number
  justifyContent: number
  textAlign: number
  flexGrow: number
  slotIdx: number
  firstChild: number
  childCount: number
  fontSlot: number
  x: number
  y: number
  width: number
  height: number
  maxWidth: number
  maxHeight: number
  padTop: number
  padRight: number
  padBottom: number
  padLeft: number
  gapMain: number
  gapCross: number
  borderWidth: number
  borderRadius: number
  fgRgba: number
  bgRgba: number
  borderRgba: number
  opacity: number
  altFont1: number
  altFont2: number
  spriteIdx: number
  lsQ8: number
  baseOff: number
  staticStrOff: number
  staticStrLen: number
}

interface QueueItem {
  el: ElementNode
  inheritedColor: string
  inheritedFont: string
  parentW: number
  parentH: number
  parentIsCol: boolean
}

/**
 * Compile an element tree into a flat BFS-ordered `BOGF` v2 binary IR.
 * Works both at build time (`fontCatalog: null`, registers font slots) and
 * at runtime inside Cloudflare Workers (`fontCatalog: meta.fonts`, zero Resvg).
 */
export function compileTreeToIR({
  tree,
  width,
  height,
  bandHeight = 16,
  debugColor = '#c8431a',
  fontNames = [],
  fontSlotsSpec = {},
  spriteIndexByName = new Map<string, number>(),
  fontCatalog = null,
  solidBg = false,
  inlineValues = null,
  onWarning,
}: CompileTreeOptions): CompileTreeResult {
  const isRuntime = Array.isArray(fontCatalog) && fontCatalog.length > 0
  const fontSlotList: AtlasFontInfo[] = isRuntime
    ? fontCatalog
    : []
  const fontSlotIndexByKey = new Map<string, number>()
  const fontSlotIndexByName: Record<string, number> = {}
  const warnings: string[] = []
  const seenWarnings = new Set<string>()
  const emitWarning = (msg: string): void => {
    if (seenWarnings.has(msg))
      return
    seenWarnings.add(msg)
    warnings.push(msg)
    onWarning?.(msg)
  }

  const resolveBuildFontName = (familyVal: unknown, fallback: string): string => {
    const candidates = parseFontFamilyList(familyVal)
    for (const cand of candidates) {
      const low = cand.toLowerCase()
      const found = fontNames.find(n => n.toLowerCase() === low)
      if (found)
        return found
    }
    return fallback
  }

  const registerFontSlot = (cfg: FontSlotSpec, explicitName?: string, resolvedLineHeightPx?: number): number => {
    if (isRuntime) {
      const match = matchPrebakedFont(fontCatalog, cfg.font, cfg.size, cfg.weight)
      const matched = fontCatalog[match.index]
      if (matched) {
        if (cfg.font && !match.matchedFamily) {
          const availableFonts = [
            ...new Set(fontCatalog.map(f => f.font)),
          ]
          emitWarning(
            `cf-og: font-family "${cfg.font}" matched no baked font; falling back to "${matched.font}". Available fonts: ${availableFonts.join(', ')}.`,
          )
        }
        const roundedReq = Math.round(match.requestedSize)
        if (Math.abs((matched.size ?? 20) - roundedReq) > 0) {
          const availableSizes = [
            ...new Set(fontCatalog.filter(f => f.font === matched.font).map(f => f.size)),
          ].sort((a, b) => a - b)
          emitWarning(
            `cf-og: font-size ${roundedReq}px for "${matched.font}" is not baked; snapped to ${matched.size}px. Available sizes: ${availableSizes.join(', ')}px. Add it to fonts.${matched.font}.sizes in your cfOg() config to render at exact size.`,
          )
        }
      }
      return match.index
    }
    const lineH = resolvedLineHeightPx !== undefined
      ? Math.round(resolvedLineHeightPx)
      : parseLineHeight(cfg.lineHeight, cfg.size, 1.2)
    const key = normalizeFontKey(cfg.font, cfg.size, cfg.weight, lineH, cfg.letterSpacing)
    let idx = fontSlotIndexByKey.get(key)
    if (idx === undefined) {
      idx = fontSlotList.length
      fontSlotIndexByKey.set(key, idx)
      fontSlotList.push({
        font: cfg.font,
        size: Math.round(cfg.size),
        weight: cfg.weight ?? 400,
        lineHeight: lineH,
        letterSpacing: cfg.letterSpacing ?? 0,
      })
    }
    if (explicitName)
      fontSlotIndexByName[explicitName] = idx
    return idx
  }

  if (!isRuntime) {
    for (const [name, cfg] of Object.entries(fontSlotsSpec)) {
      registerFontSlot(cfg, name)
    }
  }

  const slotNames: string[] = []
  const slotKinds: SlotKind[] = []
  const slotIndexByName = new Map<string, number>()
  const nodeIndexByName: Record<string, number> = {}
  const staticStrings: Uint8Array[] = []
  let staticStrLen = 0

  const ensureSlot = (name: string, kind: SlotKind): number => {
    const existing = slotIndexByName.get(name)
    if (existing !== undefined)
      return existing
    const idx = slotNames.length
    slotNames.push(name)
    slotKinds.push(kind)
    slotIndexByName.set(name, idx)
    return idx
  }

  const addStaticString = (str: unknown): { off: number, len: number } => {
    const bytes = textEncoder.encode(String(str))
    const off = staticStrLen
    staticStrings.push(bytes)
    staticStrLen += bytes.length
    return { off, len: bytes.length }
  }

  const resolveNodeFont = (el: ElementNode, style: StyleSpec, inheritedFont: string): number => {
    const explicitSlot = el.props?.fontSlot ?? el.props?.font
    if (explicitSlot && fontSlotIndexByName[explicitSlot] !== undefined) {
      return fontSlotIndexByName[explicitSlot]!
    }
    const rawFam = style.fontFamily
      ? String(style.fontFamily).trim()
      : ''
    const fontName = isRuntime
      ? rawFam || inheritedFont
      : rawFam
        ? resolveBuildFontName(rawFam, inheritedFont)
        : inheritedFont
    const size = parsePx(style.fontSize, 20)
    const weight = style.fontWeight != null
      ? Number(style.fontWeight)
      : undefined
    const lineHeight = parseLineHeight(style.lineHeight, size, 1.25)
    let ls = 0
    if (style.letterSpacing != null) {
      const s = String(style.letterSpacing).trim()
      if (s.endsWith('em'))
        ls = Number.parseFloat(s)
      else if (s.endsWith('px'))
        ls = Number.parseFloat(s) / size
      else if (Number.isFinite(Number(s)))
        ls = Number(s)
    }
    return registerFontSlot({
      font: fontName,
      size,
      weight,
      lineHeight,
      letterSpacing: ls,
    }, undefined, lineHeight)
  }

  const defaultFont = fontNames[0] ?? fontCatalog?.[0]?.font ?? ''
  let manifestFlags = solidBg ? MFLAG_SOLID_BG : 0

  // BFS flatten so parent < child AND direct children are contiguous [first_child .. first_child + child_count)
  const nodes: Array<IRNode | null> = []
  const queue: QueueItem[] = [
    {
      el: tree,
      inheritedColor: '#181615',
      inheritedFont: defaultFont,
      parentW: width,
      parentH: height,
      parentIsCol: false,
    },
  ]
  nodes.push(null)

  let head = 0
  while (head < queue.length) {
    const item = queue[head]!
    const ni = head++
    const el = item.el
    const props = el.props ?? {}
    const style = props.style ?? {}
    const ctxW: PxContext = { canvasW: width, canvasH: height, refSize: item.parentW }
    const ctxH: PxContext = { canvasW: width, canvasH: height, refSize: item.parentH }

    const nodeName = props.name ?? props.id ?? null
    if (nodeName && !props.slot)
      nodeIndexByName[nodeName] = ni
    if (props.slot && nodeIndexByName[props.slot] === undefined)
      nodeIndexByName[props.slot] = ni

    const kindStr = el.type
    let kind = NODE_BOX
    if (kindStr === 'text')
      kind = NODE_TEXT
    else if (kindStr === 'pill-list')
      kind = NODE_PILL_LIST
    else if (kindStr === 'image')
      kind = NODE_IMAGE

    let flags = 0
    let xflags = 0

    const isRow
      = kind === NODE_PILL_LIST
        || String(style.flexDirection ?? (kind === NODE_BOX
          ? 'row'
          : 'column')).toLowerCase() === 'row'
    if (isRow)
      flags |= FLAG_FLEX_ROW
    if (String(style.flexWrap ?? '').toLowerCase() === 'wrap')
      flags |= FLAG_FLEX_WRAP
    if (String(style.position ?? '').toLowerCase() === 'absolute')
      flags |= FLAG_POS_ABS
    if (props.uppercase || String(style.textTransform ?? '').toLowerCase() === 'uppercase') {
      flags |= FLAG_UPPERCASE
    }
    if (props.hideIfEmpty !== false)
      flags |= FLAG_HIDE_IF_EMPTY
    if (props.ellipsis || String(style.textOverflow ?? '').toLowerCase() === 'ellipsis') {
      xflags |= XFLAG_ELLIPSIS
    }
    if (Number(style.flexShrink ?? 0) > 0)
      xflags |= XFLAG_FLEX_SHRINK

    const rawFgColor = style.color
    const fgLower = rawFgColor != null
      ? String(rawFgColor).trim().toLowerCase()
      : ''
    const fgColor = !rawFgColor || fgLower === 'currentcolor' || fgLower === 'inherit'
      ? item.inheritedColor
      : rawFgColor
    const bgRaw = style.backgroundColor ?? style.background ?? null
    const rootGrad = ni === 0 && solidBg
      ? parseLinearGradient(bgRaw)
      : null
    let bgRgba = 0
    let effFgRgbaOverride: number | null = null
    let rootGradAngle = 0
    if (rootGrad) {
      manifestFlags |= MFLAG_ROOT_GRAD
      bgRgba = rootGrad.c0
      effFgRgbaOverride = rootGrad.c1
      rootGradAngle = rootGrad.angle
      flags |= FLAG_HAS_BG
    }
    else if (bgRaw && !String(bgRaw).includes('gradient')) {
      const bgVal = String(bgRaw).trim().toLowerCase() === 'currentcolor'
        ? fgColor
        : bgRaw
      bgRgba = parseColorRgba(bgVal)
      if (bgRgba >>> 24 > 0)
        flags |= FLAG_HAS_BG
    }

    const border = parseBorder(style, fgColor)
    if (border.width > 0 && border.rgba >>> 24 > 0)
      flags |= FLAG_HAS_BORDER

    const pad = parsePadding(style, ctxW)
    const isAbs = (flags & FLAG_POS_ABS) !== 0
    const absMargin = isAbs
      ? parseMargin(style, ctxW)
      : null
    const gapVal = parsePx(style.gap, 0, ctxW)
    const rowGap = parsePx(style.rowGap, gapVal, ctxH)
    const colGap = parsePx(style.columnGap, gapVal, ctxW)
    const gapMain = Math.max(0, Math.min(255, Math.round(isRow ? colGap : rowGap)))
    const gapCross = Math.max(0, Math.min(255, Math.round(isRow ? rowGap : colGap)))

    const opacity
      = style.opacity != null
        ? Math.max(0, Math.min(255, Math.round(Number(style.opacity) * 255)))
        : 255

    let slotIdx = NONE_U16
    let staticStr = { off: 0, len: 0 }
    let fontSlot = 0
    let altFont1 = NONE_U8
    let altFont2 = NONE_U8
    let spriteIdx = NONE_U8
    let lsQ8 = 0
    const baseOff = rootGrad
      ? rootGradAngle
      : Math.round(parsePx(props.baselineOffset, 0))

    if (props.letterSpacingPx != null) {
      lsQ8 = Math.round(Number(props.letterSpacingPx) * 256)
    }

    if (kind === NODE_TEXT) {
      fontSlot = resolveNodeFont(el, style, item.inheritedFont)
      const slotName = props.slot ?? (props.name && el.children.length === 0
        ? props.name
        : null)
      if (slotName && !(inlineValues && inlineValues[slotName] === undefined && el.children.length > 0)) {
        if (isRuntime && inlineValues && inlineValues[slotName] !== undefined) {
          flags |= FLAG_STATIC_TEXT
          staticStr = addStaticString(inlineValues[slotName] ?? '')
        }
        else if (!isRuntime) {
          slotIdx = ensureSlot(slotName, 'text')
        }
        else {
          const txt = el.children.map(c => (typeof c === 'string'
            ? c
            : '')).join('')
          if (txt.length > 0) {
            flags |= FLAG_STATIC_TEXT
            staticStr = addStaticString(txt)
          }
        }
      }
      else {
        const txt = el.children.map(c => (typeof c === 'string'
          ? c
          : '')).join('')
        if (txt.length > 0) {
          flags |= FLAG_STATIC_TEXT
          staticStr = addStaticString(txt)
        }
      }
      if (Array.isArray(props.sizeSteps) && props.sizeSteps.length > 0) {
        xflags |= XFLAG_WIDTH_STEP
        const baseCfg = fontSlotList[fontSlot] ?? {
          font: defaultFont,
          size: 20,
          weight: 400,
          lineHeight: 24,
          letterSpacing: 0,
        }
        const resolveStep = (step: number | string | Partial<FontSlotSpec> | undefined): number => {
          if (typeof step === 'string' && fontSlotIndexByName[step] !== undefined) {
            return fontSlotIndexByName[step]!
          }
          if (typeof step === 'number') {
            const ratio = step / (baseCfg.size || 20)
            return registerFontSlot({
              font: baseCfg.font,
              size: step,
              weight: baseCfg.weight,
              lineHeight: Math.round((baseCfg.lineHeight || step * 1.2) * ratio),
              letterSpacing: baseCfg.letterSpacing,
            })
          }
          if (step && typeof step === 'object') {
            if (step.font && fontSlotIndexByName[step.font] !== undefined) {
              return fontSlotIndexByName[step.font]!
            }
            return registerFontSlot({
              ...baseCfg,
              ...step,
            })
          }
          return NONE_U8
        }
        altFont1 = resolveStep(props.sizeSteps[0])
        if (props.sizeSteps[1] != null)
          altFont2 = resolveStep(props.sizeSteps[1])
      }
    }
    else if (kind === NODE_PILL_LIST) {
      const ps = props.pillStyle ?? style
      fontSlot = resolveNodeFont(el, ps, item.inheritedFont)
      const slotName = props.slot ?? props.name
      if (isRuntime && Array.isArray(props.items)) {
        const inlineName = `__list_${ni}`
        slotIdx = ensureSlot(inlineName, 'list')
        if (inlineValues)
          inlineValues[inlineName] = props.items
      }
      else if (slotName) {
        slotIdx = ensureSlot(slotName, 'list')
      }
      if (props.pillStyle) {
        const pbg = ps.backgroundColor
          ? parseColorRgba(
              String(ps.backgroundColor).trim().toLowerCase() === 'currentcolor'
                ? (ps.color && String(ps.color).trim().toLowerCase() !== 'currentcolor'
                    ? ps.color
                    : fgColor)
                : ps.backgroundColor,
            )
          : 0
        const pfgStr = ps.color && String(ps.color).trim().toLowerCase() !== 'currentcolor'
          ? ps.color
          : fgColor
        const pbd = parseBorder(ps, pfgStr)
        const ppad = parsePadding(ps, ctxW)
        const pfg = parseColorRgba(pfgStr)
        const pRadius = Math.max(
          0,
          Math.min(255, Math.round(parsePx(ps.borderRadius, parsePx(style.borderRadius, 0)))),
        )
        let pFlags = flags
        if (pbg >>> 24 > 0)
          pFlags |= FLAG_HAS_BG
        if (pbd.width > 0 && pbd.rgba >>> 24 > 0)
          pFlags |= FLAG_HAS_BORDER
        flags = pFlags
        Object.assign(pad, ppad)
        props._pillBgRgba = pbg
        props._pillFgRgba = pfg
        props._pillBorder = pbd
        props._pillRadius = pRadius
      }
    }
    else if (kind === NODE_IMAGE) {
      const slotName = props.slot ?? props.name
      if (slotName && !(isRuntime && inlineValues && inlineValues[slotName] === undefined && props.sprite)) {
        slotIdx = ensureSlot(slotName, 'image')
      }
      if (props.sprite != null && spriteIndexByName.has(props.sprite)) {
        spriteIdx = spriteIndexByName.get(props.sprite)!
      }
    }

    const isContentBox = String(style.boxSizing ?? 'border-box').trim().toLowerCase() === 'content-box'
    const rawW = Math.round(parsePx(style.width ?? props.width, 0, ctxW))
    const rawH = Math.round(parsePx(style.height ?? props.height, 0, ctxH))
    const rawMaxW = Math.round(parsePx(style.maxWidth ?? props.maxWidth, 0, ctxW))
    const rawMaxH = Math.round(parsePx(style.maxHeight ?? props.maxHeight, 0, ctxH))
    const extraW = isContentBox
      ? pad.left + pad.right + border.width * 2
      : 0
    const extraH = isContentBox
      ? pad.top + pad.bottom + border.width * 2
      : 0
    const nodeW = rawW > 0
      ? rawW + extraW
      : 0
    const nodeH = rawH > 0
      ? rawH + extraH
      : 0
    let maxW = rawMaxW > 0
      ? rawMaxW + extraW
      : 0
    const maxH = rawMaxH > 0
      ? rawMaxH + extraH
      : 0
    // Match CSS wrapping behavior: in runtime HTML mode, unconstrained text/pill-lists
    // inside a parent with known inner width wrap to parentW instead of overflowing.
    if (
      isRuntime
      && (kind === NODE_TEXT || kind === NODE_PILL_LIST)
      && nodeW === 0
      && maxW === 0
      && item.parentW > 0
      && item.parentIsCol
    ) {
      maxW = Math.round(item.parentW)
    }

    let firstChild = NONE_U16
    let childCount = 0
    if (kind === NODE_BOX) {
      const elemKids = (el.children ?? []).filter(
        (c): c is ElementNode => c != null && typeof c === 'object',
      ).map((kid): ElementNode => {
        const ks = kid.props?.style ?? {}
        if (String(ks.position ?? '').toLowerCase() === 'absolute')
          return kid
        const m = parseMargin(ks, {
          canvasW: width,
          canvasH: height,
          refSize: nodeW > 0
            ? nodeW - pad.left - pad.right
            : item.parentW - pad.left - pad.right,
        })
        if (m.top === 0 && m.right === 0 && m.bottom === 0 && m.left === 0)
          return kid
        const innerStyle: StyleSpec = { ...ks }
        delete innerStyle.margin
        delete innerStyle.marginX
        delete innerStyle.marginHorizontal
        delete innerStyle.marginY
        delete innerStyle.marginVertical
        delete innerStyle.marginTop
        delete innerStyle.marginRight
        delete innerStyle.marginBottom
        delete innerStyle.marginLeft
        delete innerStyle.flexGrow
        delete innerStyle.flexShrink
        return {
          type: 'box',
          props: {
            style: {
              display: 'flex',
              flexDirection: 'column',
              paddingTop: m.top,
              paddingRight: m.right,
              paddingBottom: m.bottom,
              paddingLeft: m.left,
              ...(ks.flexGrow != null
                ? { flexGrow: ks.flexGrow }
                : {}),
              ...(ks.flexShrink != null
                ? { flexShrink: ks.flexShrink }
                : {}),
            },
          },
          children: [
            {
              ...kid,
              props: { ...kid.props, style: innerStyle },
            },
          ],
        }
      })
      if (elemKids.length > 0) {
        firstChild = queue.length
        childCount = elemKids.length
        const innerW = (nodeW > 0
          ? nodeW
          : item.parentW) - pad.left - pad.right
        const innerH = (nodeH > 0
          ? nodeH
          : item.parentH) - pad.top - pad.bottom
        // In a non-wrapping row in runtime HTML mode, give flexGrow children the remaining width
        // after subtracting explicit-width siblings & gaps so they never push siblings off-screen.
        let growKidW = 0
        if (isRuntime && isRow && !(flags & FLAG_FLEX_WRAP)) {
          let fixedSum = 0
          let growSum = 0
          for (const kid of elemKids) {
            const ks = kid.props?.style ?? {}
            if (String(ks.position ?? '').toLowerCase() === 'absolute')
              continue
            const kg = Number(ks.flexGrow ?? 0)
            const kw = Math.round(
              parsePx(ks.width ?? kid.props?.width, 0, {
                canvasW: width,
                canvasH: height,
                refSize: innerW,
              }),
            )
            if (kg > 0)
              growSum += kg
            else if (kw > 0)
              fixedSum += kw
          }
          const gaps = elemKids.length > 1
            ? gapMain * (elemKids.length - 1)
            : 0
          if (growSum > 0) {
            growKidW = Math.max(0, Math.floor((innerW - fixedSum - gaps) / growSum))
          }
        }
        for (const kid of elemKids) {
          const ks = kid.props?.style ?? {}
          const kg = Number(ks.flexGrow ?? 0)
          const kidParentW = growKidW > 0 && kg > 0
            ? growKidW * kg
            : Math.max(0, innerW)
          if (growKidW > 0 && kg > 0 && !ks.maxWidth && !ks.width) {
            kid.props = {
              ...kid.props,
              maxWidth: kidParentW,
              style: { ...ks, maxWidth: kidParentW },
            }
          }
          queue.push({
            el: kid,
            inheritedColor: fgColor,
            inheritedFont: style.fontFamily
              ? isRuntime
                ? String(style.fontFamily).trim()
                : resolveBuildFontName(style.fontFamily, item.inheritedFont)
              : item.inheritedFont,
            parentW: Math.max(0, kidParentW),
            parentH: Math.max(0, innerH),
            parentIsCol: !isRow,
          })
          nodes.push(null)
        }
      }
    }

    const effFgRgba = effFgRgbaOverride ?? props._pillFgRgba ?? parseColorRgba(fgColor)
    const effBgRgba = props._pillBgRgba ?? bgRgba
    const effBorder = props._pillBorder ?? border
    const effRadius
      = props._pillRadius ?? Math.max(0, Math.min(255, Math.round(parsePx(style.borderRadius, 0))))

    nodes[ni] = {
      kind,
      flags,
      xflags,
      maxLines: Math.max(0, Math.min(255, Number(props.maxLines ?? style.WebkitLineClamp ?? 0))),
      alignItems: parseAlign(style.alignItems),
      justifyContent: parseJustify(style.justifyContent),
      textAlign: parseAlign(style.textAlign ?? 'left'),
      flexGrow: Math.max(0, Math.min(255, Math.round(Number(style.flexGrow ?? 0)))),
      slotIdx,
      firstChild,
      childCount,
      fontSlot,
      x: Math.round(parsePx(style.left ?? style.x ?? props.x, 0, ctxW)) + (absMargin?.left ?? 0),
      y: Math.round(parsePx(style.top ?? style.y ?? props.y, 0, ctxH)) + (absMargin?.top ?? 0),
      width: nodeW,
      height: nodeH,
      maxWidth: maxW,
      maxHeight: maxH,
      padTop: pad.top,
      padRight: pad.right,
      padBottom: pad.bottom,
      padLeft: pad.left,
      gapMain,
      gapCross,
      borderWidth: effBorder.width,
      borderRadius: effRadius,
      fgRgba: effFgRgba,
      bgRgba: effBgRgba,
      borderRgba: effBorder.rgba,
      opacity,
      altFont1,
      altFont2,
      spriteIdx,
      lsQ8,
      baseOff,
      staticStrOff: staticStr.off,
      staticStrLen: staticStr.len,
    }
  }

  const header = new Uint8Array(32)
  const hdv = new DataView(header.buffer)
  hdv.setUint32(0, MANIFEST_MAGIC, true)
  hdv.setUint16(4, 2, true)
  hdv.setUint16(6, 0, true)
  hdv.setUint16(8, width, true)
  hdv.setUint16(10, height, true)
  hdv.setUint16(12, nodes.length, true)
  hdv.setUint16(14, slotNames.length, true)
  hdv.setUint16(16, 1, true)
  hdv.setUint16(18, bandHeight, true)
  hdv.setUint32(20, parseColorRgba(debugColor), true)
  hdv.setUint32(24, 32, true)
  hdv.setUint32(28, manifestFlags, true)

  const nodeBuf = new Uint8Array(nodes.length * NODE_STRIDE)
  const ndv = new DataView(nodeBuf.buffer)
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]!
    const o = i * NODE_STRIDE
    nodeBuf[o] = n.kind
    nodeBuf[o + 1] = n.flags
    nodeBuf[o + 2] = 0
    nodeBuf[o + 3] = n.maxLines
    nodeBuf[o + 4] = n.alignItems
    nodeBuf[o + 5] = n.justifyContent
    nodeBuf[o + 6] = n.textAlign
    nodeBuf[o + 7] = n.flexGrow
    ndv.setUint16(o + 8, n.slotIdx, true)
    ndv.setUint16(o + 10, n.firstChild, true)
    ndv.setUint16(o + 12, n.childCount, true)
    ndv.setUint16(o + 14, n.fontSlot, true)
    ndv.setInt16(o + 16, n.x, true)
    ndv.setInt16(o + 18, n.y, true)
    ndv.setInt16(o + 20, n.width, true)
    ndv.setInt16(o + 22, n.height, true)
    ndv.setInt16(o + 24, n.maxWidth, true)
    ndv.setInt16(o + 26, n.maxHeight, true)
    nodeBuf[o + 28] = n.padTop
    nodeBuf[o + 29] = n.padRight
    nodeBuf[o + 30] = n.padBottom
    nodeBuf[o + 31] = n.padLeft
    nodeBuf[o + 32] = n.gapMain
    nodeBuf[o + 33] = n.gapCross
    nodeBuf[o + 34] = n.borderWidth
    nodeBuf[o + 35] = n.borderRadius
    ndv.setUint32(o + 36, n.fgRgba >>> 0, true)
    ndv.setUint32(o + 40, n.bgRgba >>> 0, true)
    ndv.setUint32(o + 44, n.borderRgba >>> 0, true)
    nodeBuf[o + 48] = n.opacity
    nodeBuf[o + 49] = n.altFont1
    nodeBuf[o + 50] = n.altFont2
    nodeBuf[o + 51] = n.spriteIdx
    ndv.setInt16(o + 52, n.lsQ8, true)
    ndv.setInt16(o + 54, n.baseOff, true)
    ndv.setUint16(o + 56, n.staticStrOff, true)
    ndv.setUint16(o + 58, n.staticStrLen, true)
    ndv.setUint16(o + 60, NONE_U16, true)
    ndv.setUint16(o + 62, n.xflags, true)
  }

  const totalLen = header.length + nodeBuf.length + staticStrLen
  const manifest = new Uint8Array(totalLen)
  manifest.set(header, 0)
  manifest.set(nodeBuf, header.length)
  let sp = header.length + nodeBuf.length
  for (const s of staticStrings) {
    manifest.set(s, sp)
    sp += s.length
  }

  return {
    manifest,
    fontSlotList,
    slotNames,
    slotKinds,
    nodeIndexByName,
    nodeCount: nodes.length,
    warnings,
  }
}

function compileTreeToRuntimeIR(
  tree: ElementNode,
  {
    meta,
    width = meta?.width ?? 1200,
    height = meta?.height ?? 630,
    bandHeight = meta?.bandHeight ?? 16,
    debugColor = '#38bdf8',
    solidBg = true,
    debug = false,
    values = {},
    onWarning,
  }: CompileHtmlRuntimeOptions = {},
): CompileHtmlRuntimeResult {
  const spriteIndexByName = new Map<string, number>(Object.entries(meta?.sprites ?? {}))
  const inlineValues: Record<string, SlotValue> = { ...values }

  const ir = compileTreeToIR({
    tree,
    width,
    height,
    bandHeight,
    debugColor,
    fontCatalog: meta?.fonts ?? [],
    spriteIndexByName,
    solidBg,
    inlineValues,
    onWarning,
  })

  // Encode only the dynamic slots referenced by the HTML (pill lists / inline RGBA images / sprites)
  const slots: Array<{ kind: number, bytes: Uint8Array | null }> = []
  let totalPayload = PAYLOAD_HDR_SIZE
  for (let i = 0; i < ir.slotNames.length; i++) {
    const name = ir.slotNames[i]!
    const kindHint = ir.slotKinds[i]
    const raw = inlineValues[name]
    if (raw == null) {
      slots.push({ kind: PSLOT_TEXT, bytes: null })
      totalPayload += 5
    }
    else if (kindHint === 'image' && typeof raw === 'object' && 'data' in raw && raw.data) {
      const px = raw.data instanceof Uint8Array
        ? raw.data
        : new Uint8Array(raw.data)
      const buf = new Uint8Array(4 + px.length)
      const dv = new DataView(buf.buffer)
      dv.setUint16(0, raw.width, true)
      dv.setUint16(2, raw.height, true)
      buf.set(px, 4)
      slots.push({ kind: PSLOT_RGBA, bytes: buf })
      totalPayload += 5 + buf.length
    }
    else if (kindHint === 'image') {
      const idx = typeof raw === 'number'
        ? raw
        : (spriteIndexByName.get(String(raw)) ?? NONE_U16)
      const buf = new Uint8Array(2)
      new DataView(buf.buffer).setUint16(0, idx, true)
      slots.push({ kind: PSLOT_SPRITE, bytes: buf })
      totalPayload += 5 + 2
    }
    else if (Array.isArray(raw)) {
      const bytes = textEncoder.encode(raw.filter(Boolean).map(String).join(LIST_SEP))
      slots.push({ kind: PSLOT_LIST, bytes })
      totalPayload += 5 + bytes.length
    }
    else {
      const bytes = textEncoder.encode(String(raw))
      slots.push({
        kind: kindHint === 'list'
          ? PSLOT_LIST
          : PSLOT_TEXT,
        bytes,
      })
      totalPayload += 5 + bytes.length
    }
  }

  const payload = new Uint8Array(totalPayload)
  const pdv = new DataView(payload.buffer)
  pdv.setUint32(0, PAYLOAD_MAGIC, true)
  payload[4] = debug ? PAYLOAD_DEBUG : 0
  payload[5] = 0
  pdv.setUint16(6, slots.length, true)
  pdv.setUint16(8, 0, true)
  pdv.setUint16(10, 0, true)
  let pos = PAYLOAD_HDR_SIZE
  for (const s of slots) {
    payload[pos] = s.kind
    const len = s.bytes ? s.bytes.length : 0
    pdv.setUint32(pos + 1, len, true)
    if (len > 0 && s.bytes)
      payload.set(s.bytes, pos + 5)
    pos += 5 + len
  }

  return {
    manifest: ir.manifest,
    payload,
    nodeCount: ir.nodeCount,
    slotCount: ir.slotNames.length,
    width,
    height,
    warnings: ir.warnings,
  }
}

/**
 * Compile an arbitrary per-request HTML/CSS string directly into `BOGF` v2 IR + `BOGP` payload.
 * Runs in ~0.1–0.3 ms with zero Resvg / Yoga / Node built-in dependencies.
 */
export function compileHtmlToRuntimeIR(
  html: string,
  options: CompileHtmlRuntimeOptions = {},
): CompileHtmlRuntimeResult {
  const { tree } = parseTemplateHtml(html)
  return compileTreeToRuntimeIR(tree, options)
}

/**
 * Compile a JSX element (React / Preact / Hono) directly into `BOGF` v2 IR + `BOGP` payload.
 * Reuses the exact same Mini-Flex IR compiler as `compileHtmlToRuntimeIR` without HTML parsing.
 */
export function compileVNodeToRuntimeIR(
  vnode: OgVNode,
  options: CompileHtmlRuntimeOptions = {},
): CompileHtmlRuntimeResult {
  const tree = normalizeVNodeToElementNode(vnode)
  return compileTreeToRuntimeIR(tree, options)
}
