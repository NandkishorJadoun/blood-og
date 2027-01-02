import type {
  CompileHtmlRuntimeOptions,
  CompileHtmlRuntimeResult,
  CompileTreeOptions,
  CompileTreeResult,
  ElementNode,
  OgVNode,
  PxContext,
  StyleSpec,
} from './types.js'
import {
  FLAG_FLEX_ROW,
  FLAG_FLEX_WRAP,
  FLAG_HAS_BG,
  FLAG_HAS_BORDER,
  FLAG_HIDE_IF_EMPTY,
  FLAG_POS_ABS,
  FLAG_STATIC_TEXT,
  FLAG_UPPERCASE,
  MANIFEST_MAGIC,
  MFLAG_ROOT_GRAD,
  MFLAG_SOLID_BG,
  NODE_BOX,
  NODE_IMAGE,
  NODE_STRIDE,
  NODE_TEXT,
  NONE_U8,
  NONE_U16,
  PAYLOAD_DEBUG,
  PAYLOAD_HDR_SIZE,
  PAYLOAD_MAGIC,
  PSLOT_EMPTY,
  PSLOT_RGBA,
  PSLOT_SPRITE,
  XFLAG_ELLIPSIS,
} from './constants.js'
import {
  parseAlign,
  parseBorder,
  parseColorRgba,
  parseJustify,
  parseLinearGradient,
  parseMargin,
  parsePadding,
  parsePx,
} from './css.js'
import { matchPrebakedFont } from './font-match.js'
import { parseTemplateHtml } from './html.js'
import { normalizeVNodeToElementNode } from './vnode.js'

const textEncoder = new TextEncoder()

function clampI16(val: number): number {
  if (!Number.isFinite(val))
    return 0
  return Math.max(-32768, Math.min(32767, Math.round(val)))
}

function assertU16(name: string, val: number): void {
  if (!Number.isInteger(val) || val < 0 || val > 0xFFFF) {
    throw new RangeError(`cf-og: ${name} (${val}) is out of uint16 range [0, 65535]`)
  }
}

const FONT_WEIGHT_KEYWORDS: Record<string, number> = {
  thin: 100,
  hairline: 100,
  extralight: 200,
  ultralight: 200,
  light: 300,
  normal: 400,
  regular: 400,
  medium: 500,
  semibold: 600,
  demibold: 600,
  bold: 700,
  extrabold: 800,
  ultrabold: 800,
  black: 900,
  heavy: 900,
}

function parseFontWeight(val: number | string | undefined): number | undefined {
  if (val == null)
    return undefined
  if (typeof val === 'number') {
    return Number.isFinite(val)
      ? val
      : undefined
  }
  const s = String(val).trim().toLowerCase()
  if (!s)
    return undefined
  const kw = FONT_WEIGHT_KEYWORDS[s]
  if (kw !== undefined)
    return kw
  const n = Number(s)
  return Number.isFinite(n)
    ? n
    : undefined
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
  borderTop: number
  borderRight: number
  borderBottom: number
  borderLeft: number
  borderRadius: number
  fgRgba: number
  bgRgba: number
  borderTopRgba: number
  borderRightRgba: number
  borderBottomRgba: number
  borderLeftRgba: number
  opacity: number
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
  inheritedFontSize: number
  parentW: number
  parentH: number
  parentIsCol: boolean
}

/**
 * Compile an element tree into a flat BFS-ordered `BOGF` v2 binary IR
 * matched against a pre-baked atlas `fontCatalog` (zero Resvg / Node built-ins).
 */
export function compileTreeToIR({
  tree,
  width,
  height,
  bandHeight = 16,
  debugColor = '#c8431a',
  spriteIndexByName = new Map<string, number>(),
  fontCatalog = [],
  solidBg = false,
  inlineValues = null,
  onWarning,
}: CompileTreeOptions): CompileTreeResult {
  const warnings: string[] = []
  const seenWarnings = new Set<string>()
  const emitWarning = (msg: string): void => {
    if (seenWarnings.has(msg))
      return
    seenWarnings.add(msg)
    warnings.push(msg)
    onWarning?.(msg)
  }

  const slotNames: string[] = []
  const slotIndexByName = new Map<string, number>()
  const nodeIndexByName: Record<string, number> = {}
  const staticStrings: Uint8Array[] = []
  let staticStrLen = 0

  const ensureSlot = (name: string): number => {
    const existing = slotIndexByName.get(name)
    if (existing !== undefined)
      return existing
    const idx = slotNames.length
    slotNames.push(name)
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

  const resolveNodeFont = (style: StyleSpec, inheritedFont: string, sizeCtx: PxContext): number => {
    const rawFam = style.fontFamily
      ? String(style.fontFamily).trim()
      : ''
    const fontName = rawFam || inheritedFont
    const size = parsePx(style.fontSize, sizeCtx.fontSize ?? 20, sizeCtx)
    const weight = parseFontWeight(style.fontWeight)
    const match = matchPrebakedFont(fontCatalog, fontName, size, weight)
    const matched = fontCatalog[match.index]
    if (matched) {
      if (fontName && !match.matchedFamily) {
        const availableFonts = [
          ...new Set(fontCatalog.map(f => f.font)),
        ]
        emitWarning(
          `cf-og: font-family "${fontName}" matched no baked font; falling back to "${matched.font}". Available fonts: ${availableFonts.join(', ')}.`,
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

  const defaultFont = fontCatalog[0]?.font ?? ''
  let manifestFlags = solidBg ? MFLAG_SOLID_BG : 0

  // BFS flatten so parent < child AND direct children are contiguous [first_child .. first_child + child_count)
  const nodes: Array<IRNode | null> = []
  const queue: QueueItem[] = [
    {
      el: tree,
      inheritedColor: '#181615',
      inheritedFont: defaultFont,
      inheritedFontSize: 16,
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
    const fontSizeCtx: PxContext = {
      canvasW: width,
      canvasH: height,
      refSize: item.inheritedFontSize,
      fontSize: item.inheritedFontSize,
      rootFontSize: 16,
    }
    const nodeFontSize = style.fontSize != null
      ? parsePx(style.fontSize, item.inheritedFontSize, fontSizeCtx)
      : item.inheritedFontSize
    const ctxW: PxContext = {
      canvasW: width,
      canvasH: height,
      refSize: item.parentW,
      fontSize: nodeFontSize,
      rootFontSize: 16,
    }
    const ctxH: PxContext = {
      canvasW: width,
      canvasH: height,
      refSize: item.parentH,
      fontSize: nodeFontSize,
      rootFontSize: 16,
    }

    const nodeName = props.name ?? props.id ?? null
    if (nodeName && !props.slot)
      nodeIndexByName[nodeName] = ni
    if (props.slot && nodeIndexByName[props.slot] === undefined)
      nodeIndexByName[props.slot] = ni

    const kindStr = el.type
    let kind = NODE_BOX
    if (kindStr === 'text')
      kind = NODE_TEXT
    else if (kindStr === 'image')
      kind = NODE_IMAGE

    let flags = 0
    let xflags = 0

    const isRow = String(style.flexDirection ?? (kind === NODE_BOX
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

    const rawFgColor = style.color
    const fgLower = rawFgColor != null
      ? String(rawFgColor).trim().toLowerCase()
      : ''
    const fgColor = !rawFgColor || fgLower === 'currentcolor' || fgLower === 'inherit'
      ? item.inheritedColor
      : rawFgColor
    const bgRaw = style.backgroundColor ?? style.background ?? null
    const rootGrad = ni === 0 && kind === NODE_BOX && solidBg
      ? parseLinearGradient(bgRaw, fgColor)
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
    else if (bgRaw && !String(bgRaw).toLowerCase().includes('gradient')) {
      const bgVal = String(bgRaw).trim().toLowerCase() === 'currentcolor'
        ? fgColor
        : bgRaw
      bgRgba = parseColorRgba(bgVal)
      if (bgRgba >>> 24 > 0)
        flags |= FLAG_HAS_BG
    }

    const border = parseBorder(style, fgColor, ctxW)
    const btW = border.top.width > 0 && (border.top.rgba >>> 24) > 0
      ? border.top.width
      : 0
    const brW = border.right.width > 0 && (border.right.rgba >>> 24) > 0
      ? border.right.width
      : 0
    const bbW = border.bottom.width > 0 && (border.bottom.rgba >>> 24) > 0
      ? border.bottom.width
      : 0
    const blW = border.left.width > 0 && (border.left.rgba >>> 24) > 0
      ? border.left.width
      : 0
    if (btW > 0 || brW > 0 || bbW > 0 || blW > 0)
      flags |= FLAG_HAS_BORDER

    const pad = parsePadding(style, ctxW)
    const isAbs = (flags & FLAG_POS_ABS) !== 0
    const absMargin = isAbs
      ? parseMargin(style, ctxW)
      : null
    let gapRowDefault = 0
    let gapColDefault = 0
    if (style.gap != null) {
      if (typeof style.gap === 'number') {
        gapRowDefault = gapColDefault = parsePx(style.gap, 0, ctxW)
      }
      else {
        const parts = String(style.gap).trim().split(/\s+/).filter(Boolean)
        gapRowDefault = parsePx(parts[0], 0, ctxH)
        gapColDefault = parts.length > 1
          ? parsePx(parts[1], 0, ctxW)
          : parsePx(parts[0], 0, ctxW)
      }
    }
    const rowGap = parsePx(style.rowGap, gapRowDefault, ctxH)
    const colGap = parsePx(style.columnGap, gapColDefault, ctxW)
    const gapMain = Math.max(0, Math.min(255, Math.round(isRow ? colGap : rowGap)))
    const gapCross = Math.max(0, Math.min(255, Math.round(isRow ? rowGap : colGap)))

    const opNum = style.opacity != null
      ? Number(style.opacity)
      : Number.NaN
    const opacity
      = style.opacity != null && Number.isFinite(opNum)
        ? Math.max(0, Math.min(255, Math.round(opNum * 255)))
        : 255

    let slotIdx = NONE_U16
    let staticStr = { off: 0, len: 0 }
    let fontSlot = 0
    let spriteIdx = NONE_U8
    let lsQ8 = 0
    const baseOff = rootGrad ? rootGradAngle : 0

    if (kind === NODE_TEXT) {
      fontSlot = resolveNodeFont(style, item.inheritedFont, fontSizeCtx)
      if (style.letterSpacing != null) {
        const lsPx = parsePx(style.letterSpacing, 0, {
          canvasW: width,
          canvasH: height,
          fontSize: nodeFontSize,
          rootFontSize: 16,
        })
        if (Number.isFinite(lsPx) && lsPx !== 0) {
          lsQ8 = Math.max(-32768, Math.min(32767, Math.round(lsPx * 256)))
        }
      }
      if (style.lineHeight != null) {
        const lhStr = String(style.lineHeight).trim()
        const lhLow = lhStr.toLowerCase()
        if (lhStr && lhLow !== 'normal' && lhLow !== 'inherit' && lhLow !== 'initial' && lhLow !== 'unset') {
          const matched = fontCatalog[fontSlot]
          emitWarning(
            matched
              ? `cf-og: runtime line-height "${lhStr}" is ignored; using baked font slot lineHeight (${matched.lineHeight}px). Configure fonts.${matched.font}.lineHeight in your cfOg() config instead.`
              : `cf-og: runtime line-height "${lhStr}" is ignored; line-height comes from the baked font slot. Configure fonts.<name>.lineHeight in your cfOg() config instead.`,
          )
        }
      }
      const slotName = props.slot ?? (props.name && el.children.length === 0
        ? props.name
        : null)
      if (slotName && inlineValues && inlineValues[slotName] !== undefined) {
        flags |= FLAG_STATIC_TEXT
        staticStr = addStaticString(inlineValues[slotName] ?? '')
      }
      else {
        const collectNodeText = (node: ElementNode | string): string => {
          if (typeof node === 'string')
            return node
          return (node.children ?? []).map(collectNodeText).join('')
        }
        const txt = el.children.map(collectNodeText).join('')
        if (txt.length > 0) {
          flags |= FLAG_STATIC_TEXT
          staticStr = addStaticString(txt)
        }
      }
    }
    else if (kind === NODE_IMAGE) {
      const slotName = props.slot ?? props.name
      if (slotName && !(inlineValues && inlineValues[slotName] === undefined && props.sprite)) {
        slotIdx = ensureSlot(slotName)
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
      ? pad.left + pad.right + blW + brW
      : 0
    const extraH = isContentBox
      ? pad.top + pad.bottom + btW + bbW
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
    // Match CSS wrapping behavior: unconstrained text or flex-wrap rows inside
    // a parent with known inner width wrap to parentW instead of overflowing.
    if (
      (kind === NODE_TEXT || (kind === NODE_BOX && isRow && (flags & FLAG_FLEX_WRAP) !== 0))
      && nodeW === 0
      && maxW === 0
      && item.parentW > 0
    ) {
      maxW = Math.round(item.parentW)
    }

    const effOuterW = nodeW > 0
      ? nodeW
      : (maxW > 0
          ? (item.parentW > 0
              ? Math.min(maxW, item.parentW)
              : maxW)
          : item.parentW)
    const effOuterH = nodeH > 0
      ? nodeH
      : (maxH > 0
          ? (item.parentH > 0
              ? Math.min(maxH, item.parentH)
              : maxH)
          : item.parentH)

    let firstChild = NONE_U16
    let childCount = 0
    if (kind === NODE_BOX) {
      const rawElemKids = (el.children ?? []).filter(
        (c): c is ElementNode => c != null && typeof c === 'object',
      )
      const marginRefSize = Math.max(0, effOuterW - pad.left - pad.right)
      const kidMargins = rawElemKids.map((kid) => {
        const ks = kid.props?.style ?? {}
        if (String(ks.position ?? '').toLowerCase() === 'absolute')
          return { top: 0, right: 0, bottom: 0, left: 0 }
        return parseMargin(ks, {
          canvasW: width,
          canvasH: height,
          refSize: marginRefSize,
          fontSize: nodeFontSize,
          rootFontSize: 16,
        })
      })
      const elemKids = rawElemKids.map((kid, idx): ElementNode => {
        const ks = kid.props?.style ?? {}
        if (String(ks.position ?? '').toLowerCase() === 'absolute')
          return kid
        const m = kidMargins[idx]!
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
        const innerW = Math.max(0, effOuterW - pad.left - pad.right)
        const innerH = Math.max(0, effOuterH - pad.top - pad.bottom)
        // In a non-wrapping row, give flexGrow children the remaining width
        // after subtracting explicit-width siblings & gaps so they never push siblings off-screen.
        let growKidW = 0
        let growKidRem = 0
        let lastGrowIdx = -1
        let rowNonGrowWrapW = innerW
        if (isRow && !(flags & FLAG_FLEX_WRAP)) {
          let fixedSum = 0
          let growSum = 0
          let flowCount = 0
          const growCandidates: Array<{ idx: number, kg: number, maxW: number }> = []
          for (let i = 0; i < rawElemKids.length; i++) {
            const kid = rawElemKids[i]!
            const ks = kid.props?.style ?? {}
            if (String(ks.position ?? '').toLowerCase() === 'absolute')
              continue
            flowCount++
            const m = kidMargins[i]!
            const kg = Number(ks.flexGrow ?? 0)
            const kidFontSizeCtx: PxContext = {
              canvasW: width,
              canvasH: height,
              refSize: nodeFontSize,
              fontSize: nodeFontSize,
              rootFontSize: 16,
            }
            const kidFontSize = ks.fontSize != null
              ? parsePx(ks.fontSize, nodeFontSize, kidFontSizeCtx)
              : nodeFontSize
            const rawKidColor = ks.color
            const kidColorLow = rawKidColor != null
              ? String(rawKidColor).trim().toLowerCase()
              : ''
            const kidColor = !rawKidColor || kidColorLow === 'currentcolor' || kidColorLow === 'inherit'
              ? fgColor
              : String(rawKidColor)
            const kidCtx: PxContext = {
              canvasW: width,
              canvasH: height,
              refSize: innerW,
              fontSize: kidFontSize,
              rootFontSize: 16,
            }
            const rawKw = Math.round(parsePx(ks.width ?? kid.props?.width, 0, kidCtx))
            const rawKMaxW = Math.round(parsePx(ks.maxWidth ?? kid.props?.maxWidth, 0, kidCtx))
            const kidIsContentBox = String(ks.boxSizing ?? 'border-box').trim().toLowerCase() === 'content-box'
            let extraKW = 0
            if (kidIsContentBox) {
              const kp = parsePadding(ks, kidCtx)
              const kb = parseBorder(ks, kidColor, kidCtx)
              const kbl = kb.left.width > 0 && (kb.left.rgba >>> 24) > 0
                ? kb.left.width
                : 0
              const kbr = kb.right.width > 0 && (kb.right.rgba >>> 24) > 0
                ? kb.right.width
                : 0
              extraKW = kp.left + kp.right + kbl + kbr
            }
            const kw = rawKw > 0
              ? rawKw + extraKW
              : 0
            const kMaxW = rawKMaxW > 0
              ? rawKMaxW + extraKW
              : 0
            if (kg > 0) {
              growSum += kg
              lastGrowIdx = i
              growCandidates.push({
                idx: i,
                kg,
                maxW: kMaxW > 0
                  ? kMaxW + m.left + m.right
                  : 0,
              })
            }
            else if (kw > 0) {
              fixedSum += kw + m.left + m.right
            }
            else {
              fixedSum += m.left + m.right
            }
          }
          const gaps = flowCount > 1
            ? gapMain * (flowCount - 1)
            : 0
          rowNonGrowWrapW = Math.max(0, innerW - fixedSum - gaps)
          if (growSum > 0) {
            // Water-fill explicit maxWidth caps so synthetic maxWidth on unconstrained
            // growing siblings never clips space redistributed from capped siblings.
            let free = Math.max(0, innerW - fixedSum - gaps)
            const locked = new Set<number>()
            while (growSum > 0) {
              const share = Math.floor(free / growSum)
              let lockedAny = false
              for (const cand of growCandidates) {
                if (locked.has(cand.idx) || cand.maxW <= 0)
                  continue
                if (share * cand.kg > cand.maxW) {
                  locked.add(cand.idx)
                  free = Math.max(0, free - cand.maxW)
                  growSum -= cand.kg
                  lockedAny = true
                }
              }
              if (!lockedAny)
                break
            }
            const unlocked = growCandidates.filter(c => !locked.has(c.idx))
            lastGrowIdx = unlocked.length > 0
              ? unlocked[unlocked.length - 1]!.idx
              : -1
            if (growSum > 0) {
              growKidW = Math.floor(free / growSum)
              growKidRem = Math.max(0, free - growKidW * growSum)
            }
          }
        }
        for (let i = 0; i < elemKids.length; i++) {
          const kid = elemKids[i]!
          const ks = kid.props?.style ?? {}
          const kg = Number(ks.flexGrow ?? 0)
          const kidParentW = growKidW > 0 && kg > 0
            ? growKidW * kg + (i === lastGrowIdx
              ? growKidRem
              : 0)
            : (isRow && !(flags & FLAG_FLEX_WRAP)
                ? rowNonGrowWrapW
                : innerW)
          const nextKid = growKidW > 0 && kg > 0 && !ks.maxWidth && !ks.width
            ? {
                ...kid,
                props: {
                  ...kid.props,
                  maxWidth: kidParentW,
                  style: { ...ks, maxWidth: kidParentW },
                },
              }
            : kid
          queue.push({
            el: nextKid,
            inheritedColor: fgColor,
            inheritedFont: style.fontFamily
              ? String(style.fontFamily).trim()
              : item.inheritedFont,
            inheritedFontSize: nodeFontSize,
            parentW: Math.max(0, kidParentW),
            parentH: Math.max(0, innerH),
            parentIsCol: !isRow,
          })
          nodes.push(null)
        }
      }
    }

    const effFgRgba = effFgRgbaOverride ?? parseColorRgba(fgColor)
    const rawRadius = style.borderRadius != null
      ? String(style.borderRadius).trim()
      : ''
    let effRadiusPx = 0
    if (rawRadius) {
      if (rawRadius.endsWith('%')) {
        const pct = Number.parseFloat(rawRadius)
        if (Number.isFinite(pct) && pct > 0) {
          if (nodeW > 0 && nodeH > 0) {
            effRadiusPx = (pct / 100) * Math.min(nodeW, nodeH)
          }
          else if (pct >= 50) {
            // Auto-sized pills/circles: Blood clamps u8 radius to min(w, h) / 2.
            effRadiusPx = 255
          }
          else if (nodeW > 0 || nodeH > 0) {
            effRadiusPx = (pct / 100) * Math.max(nodeW, nodeH)
          }
        }
      }
      else {
        effRadiusPx = parsePx(style.borderRadius, 0, ctxW)
      }
    }
    const effRadius = Math.max(0, Math.min(255, Math.round(effRadiusPx)))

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
      x: clampI16(Math.round(parsePx(style.left ?? style.x ?? props.x, 0, ctxW)) + (absMargin?.left ?? 0)),
      y: clampI16(Math.round(parsePx(style.top ?? style.y ?? props.y, 0, ctxH)) + (absMargin?.top ?? 0)),
      width: clampI16(nodeW),
      height: clampI16(nodeH),
      maxWidth: clampI16(maxW),
      maxHeight: clampI16(maxH),
      padTop: pad.top,
      padRight: pad.right,
      padBottom: pad.bottom,
      padLeft: pad.left,
      gapMain,
      gapCross,
      borderTop: btW,
      borderRight: brW,
      borderBottom: bbW,
      borderLeft: blW,
      borderRadius: effRadius,
      fgRgba: effFgRgba,
      bgRgba,
      borderTopRgba: btW > 0
        ? border.top.rgba
        : 0,
      borderRightRgba: brW > 0
        ? border.right.rgba
        : 0,
      borderBottomRgba: bbW > 0
        ? border.bottom.rgba
        : 0,
      borderLeftRgba: blW > 0
        ? border.left.rgba
        : 0,
      opacity,
      spriteIdx,
      lsQ8: clampI16(lsQ8),
      baseOff: clampI16(baseOff),
      staticStrOff: staticStr.off,
      staticStrLen: staticStr.len,
    }
  }

  assertU16('manifest width', width)
  assertU16('manifest height', height)
  assertU16('manifest nodeCount', nodes.length)
  assertU16('manifest slotCount', slotNames.length)
  assertU16('manifest bandHeight', bandHeight)
  assertU16('manifest staticStrLen', staticStrLen)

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
    nodeBuf[o + 34] = n.borderTop
    nodeBuf[o + 35] = n.borderRight
    nodeBuf[o + 36] = n.borderBottom
    nodeBuf[o + 37] = n.borderLeft
    nodeBuf[o + 38] = n.borderRadius
    nodeBuf[o + 39] = n.opacity
    ndv.setUint32(o + 40, n.fgRgba >>> 0, true)
    ndv.setUint32(o + 44, n.bgRgba >>> 0, true)
    ndv.setUint32(o + 48, n.borderTopRgba >>> 0, true)
    ndv.setUint32(o + 52, n.borderRightRgba >>> 0, true)
    ndv.setUint32(o + 56, n.borderBottomRgba >>> 0, true)
    ndv.setUint32(o + 60, n.borderLeftRgba >>> 0, true)
    nodeBuf[o + 64] = n.spriteIdx
    nodeBuf[o + 65] = 0
    ndv.setInt16(o + 66, n.lsQ8, true)
    ndv.setInt16(o + 68, n.baseOff, true)
    ndv.setUint16(o + 70, n.staticStrOff, true)
    ndv.setUint16(o + 72, n.staticStrLen, true)
    ndv.setUint16(o + 74, n.xflags, true)
    ndv.setUint32(o + 76, 0, true)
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
    slotNames,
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

  const ir = compileTreeToIR({
    tree,
    width,
    height,
    bandHeight,
    debugColor,
    fontCatalog: meta?.fonts ?? [],
    spriteIndexByName,
    solidBg,
    inlineValues: values,
    onWarning,
  })

  // Encode only the dynamic image slots referenced by the HTML (inline RGBA images / sprites)
  const slots: Array<{ kind: number, bytes: Uint8Array | null }> = []
  let totalPayload = PAYLOAD_HDR_SIZE
  for (let i = 0; i < ir.slotNames.length; i++) {
    const name = ir.slotNames[i]!
    const raw = values[name]
    if (raw == null) {
      slots.push({ kind: PSLOT_EMPTY, bytes: null })
      totalPayload += 5
    }
    else if (typeof raw === 'object' && 'data' in raw && raw.data) {
      if (
        !Number.isInteger(raw.width)
        || !Number.isInteger(raw.height)
        || raw.width <= 0
        || raw.height <= 0
        || raw.width > 0xFFFF
        || raw.height > 0xFFFF
      ) {
        throw new RangeError(
          `cf-og: RGBA image slot "${name}" dimensions must be integers in [1, 65535] (got ${raw.width}x${raw.height})`,
        )
      }
      const px = raw.data instanceof Uint8Array
        ? raw.data
        : new Uint8Array(raw.data)
      const expectedBytes = raw.width * raw.height * 4
      if (px.length < expectedBytes) {
        throw new RangeError(
          `cf-og: RGBA image slot "${name}" buffer length (${px.length}) is smaller than ${raw.width}x${raw.height}x4 (${expectedBytes})`,
        )
      }
      const buf = new Uint8Array(4 + px.length)
      const dv = new DataView(buf.buffer)
      dv.setUint16(0, raw.width, true)
      dv.setUint16(2, raw.height, true)
      buf.set(px, 4)
      slots.push({ kind: PSLOT_RGBA, bytes: buf })
      totalPayload += 5 + buf.length
    }
    else {
      const idx = typeof raw === 'number'
        ? raw
        : (spriteIndexByName.get(String(raw)) ?? NONE_U16)
      const buf = new Uint8Array(2)
      new DataView(buf.buffer).setUint16(0, idx, true)
      slots.push({ kind: PSLOT_SPRITE, bytes: buf })
      totalPayload += 5 + 2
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
  const tree = parseTemplateHtml(html)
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
