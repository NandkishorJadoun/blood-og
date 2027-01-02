import type {
  AtlasFontInfo,
  CompileHtmlRuntimeOptions,
  CompileHtmlRuntimeResult,
  CompileTreeOptions,
  CompileTreeResult,
  ElementNode,
  FontSlotSpec,
  OgVNode,
  PxContext,
  SlotKind,
  SlotValue,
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
  PSLOT_RGBA,
  PSLOT_SPRITE,
  PSLOT_TEXT,
  XFLAG_ELLIPSIS,
  XFLAG_FLEX_SHRINK,
  XFLAG_WIDTH_STEP,
} from './constants.js'
import {
  parseAlign,
  parseBorder,
  parseColorRgba,
  parseJustify,
  parseLinearGradient,
  parseLineHeight,
  parseMargin,
  parsePadding,
  parsePx,
} from './css.js'
import { matchPrebakedFont, parseFontFamilyList } from './font-match.js'
import { parseTemplateHtml } from './html.js'
import { normalizeVNodeToElementNode } from './vnode.js'

const textEncoder = new TextEncoder()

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
    // Match CSS wrapping behavior: in runtime HTML mode, unconstrained text
    // inside a parent with known inner width wraps to parentW instead of overflowing.
    if (
      isRuntime
      && kind === NODE_TEXT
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

    const effFgRgba = effFgRgbaOverride ?? parseColorRgba(fgColor)
    const effRadius = Math.max(0, Math.min(255, Math.round(parsePx(style.borderRadius, 0))))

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
      borderWidth: border.width,
      borderRadius: effRadius,
      fgRgba: effFgRgba,
      bgRgba,
      borderRgba: border.rgba,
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

  // Encode only the dynamic slots referenced by the HTML (inline RGBA images / sprites / text)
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
    else {
      const bytes = textEncoder.encode(String(raw))
      slots.push({ kind: PSLOT_TEXT, bytes })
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
