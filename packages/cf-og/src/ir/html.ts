import type { ElementNode, ElementProps, StyleSpec } from './types.js'
import { parseInlineStyle, parseLinearGradient } from './css.js'

const NAMED_HTML_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: '\'',
  nbsp: ' ',
}

function decodeHtmlEntities(str: string): string {
  return str.replace(
    /&(?:#(\d+)|#[xX]([0-9a-fA-F]+)|(amp|lt|gt|quot|apos|nbsp));/g,
    (match, dec?: string, hex?: string, named?: string) => {
      if (named)
        return NAMED_HTML_ENTITIES[named] ?? match
      const cp = dec != null
        ? Number.parseInt(dec, 10)
        : Number.parseInt(hex!, 16)
      if (cp >= 0 && cp <= 0x10FFFF)
        return String.fromCodePoint(cp)
      return match
    },
  )
}

const VOID_TAGS = new Set([
  'img',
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

const HTML_ATTR_CANONICAL: Record<string, string> = {
  style: 'style',
  id: 'id',
  name: 'name',
  slot: 'slot',
  sprite: 'sprite',
  width: 'width',
  height: 'height',
  x: 'x',
  y: 'y',
  uppercase: 'uppercase',
  ellipsis: 'ellipsis',
  maxlines: 'maxLines',
  maxwidth: 'maxWidth',
  maxheight: 'maxHeight',
  hideifempty: 'hideIfEmpty',
}

function applyDataProp(props: ElementProps, k: string, v: unknown): void {
  const key = HTML_ATTR_CANONICAL[k.toLowerCase()] ?? k
  if (key === 'style' && typeof v === 'string') {
    props.style = parseInlineStyle(v)
  }
  else {
    props[key] = v
  }
}

export function mapTagToNodeType(tag: string): string {
  return tag === 'img' || tag === 'image'
    ? 'image'
    : tag === 'span' || tag === 'p' || tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'text'
      ? 'text'
      : 'box'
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

function hasRootGradientBg(style: StyleSpec | undefined): boolean {
  if (!style)
    return false
  const bgRaw = style.backgroundColor ?? style.background ?? null
  const rawColor = style.color != null
    ? String(style.color).trim()
    : ''
  const fallbackColor = rawColor && !['currentcolor', 'inherit'].includes(rawColor.toLowerCase())
    ? rawColor
    : '#181615'
  return parseLinearGradient(bgRaw, fallbackColor) !== null
}

function pickTextStyle(style: StyleSpec | undefined): StyleSpec {
  const childStyle: StyleSpec = {}
  if (style) {
    for (const key of TEXT_STYLE_KEYS) {
      if (style[key] !== undefined)
        (childStyle as Record<string, unknown>)[key] = style[key]
    }
  }
  return childStyle
}

function makeImplicitTextChild(node: ElementNode, children: string[]): ElementNode {
  const childProps: ElementProps = {
    style: pickTextStyle(node.props.style),
  }
  if (node.props.maxLines !== undefined)
    childProps.maxLines = node.props.maxLines
  if (node.props.uppercase !== undefined)
    childProps.uppercase = node.props.uppercase
  if (node.props.ellipsis !== undefined)
    childProps.ellipsis = node.props.ellipsis
  if (node.props.hideIfEmpty !== undefined)
    childProps.hideIfEmpty = node.props.hideIfEmpty
  return {
    type: 'text',
    props: childProps,
    children,
  }
}

function collectTextStrings(node: ElementNode | string, out: string[]): void {
  if (typeof node === 'string') {
    if (node.length > 0)
      out.push(node)
    return
  }
  for (const ch of node.children) {
    collectTextStrings(ch, out)
  }
}

function appendHtmlText(parent: ElementNode, raw: string, beforeTag: string | null): void {
  const collapsed = raw.replace(/[ \t\r\n\f]+/g, ' ')
  const decoded = decodeHtmlEntities(collapsed)
  const trimmed = decoded.trim()
  if (!trimmed)
    return
  const prev = parent.children[parent.children.length - 1]
  const needLead = prev !== undefined && prev !== '\n' && /^\s/.test(decoded)
  const needTrail = beforeTag !== null
    && beforeTag !== 'br'
    && beforeTag !== '/'
    && /\s$/.test(decoded)
  parent.children.push(`${needLead ? ' ' : ''}${trimmed}${needTrail ? ' ' : ''}`)
}

function peekNextTag(src: string, lt: number): string | null {
  if (lt < 0)
    return null
  if (src[lt + 1] === '/')
    return '/'
  return src.slice(lt + 1).match(/^([\w-]+)/)?.[1]?.toLowerCase() ?? null
}

// Promote <div> elements that contain ONLY text strings (no child elements) to "text" nodes.
// When flex alignment (`justifyContent` / `alignItems`) or a root linear-gradient background
// is present, keep the outer "box" so flex layout and root gradient rendering run, and wrap
// the text strings in an implicit child "text" node.
// Mixed text + element children inside a box wrap non-empty string runs into implicit text
// children, and nested element children inside a text node are flattened to their text strings.
export function promoteTextBoxes(node: ElementNode | string, isRoot = false): ElementNode | string {
  if (!node || typeof node !== 'object')
    return node
  node.children = node.children.map(ch => promoteTextBoxes(ch, false))
  if (node.type === 'text' && node.children.some(c => c !== null && typeof c === 'object')) {
    const flat: string[] = []
    for (const ch of node.children) {
      collectTextStrings(ch, flat)
    }
    node.children = flat
  }
  else if (
    node.type === 'box'
    && !node.props.slot
    && node.children.length > 0
  ) {
    if (node.children.every(c => typeof c === 'string')) {
      if (hasFlexAlign(node.props.style) || (isRoot && hasRootGradientBg(node.props.style))) {
        node.children = [
          makeImplicitTextChild(node, [...node.children]),
        ]
      }
      else {
        node.type = 'text'
      }
    }
    else if (node.children.some(c => typeof c === 'string')) {
      const nextChildren: Array<ElementNode | string> = []
      let run: string[] = []
      const flushRun = (): void => {
        if (run.length > 0) {
          if (run.some(s => s.trim().length > 0)) {
            nextChildren.push(makeImplicitTextChild(node, run))
          }
          run = []
        }
      }
      for (const ch of node.children) {
        if (typeof ch === 'string') {
          run.push(ch)
        }
        else {
          flushRun()
          nextChildren.push(ch)
        }
      }
      flushRun()
      node.children = nextChildren
    }
  }
  return node
}

export function parseTemplateHtml(html: string): ElementNode {
  const src = String(html)
  const root: ElementNode = { type: 'root', props: {}, children: [] }
  const stack: ElementNode[] = [root]
  const tagStack: string[] = ['root']

  let i = 0
  while (i < src.length) {
    const lt = src.indexOf('<', i)
    if (lt < 0) {
      appendHtmlText(stack[stack.length - 1]!, src.slice(i), null)
      break
    }
    if (lt > i) {
      appendHtmlText(stack[stack.length - 1]!, src.slice(i, lt), peekNextTag(src, lt))
    }

    // Skip HTML comments without stripping comment-like sequences inside quoted attributes or raw blocks
    if (src.startsWith('<!--', lt)) {
      const end = src.indexOf('-->', lt + 4)
      i = end < 0
        ? src.length
        : end + 3
      continue
    }

    // Skip raw non-visual blocks (<svg>, <style>, <script>, <noscript>, <head>)
    const rawTagMatch = src.slice(lt + 1, lt + 12).match(/^(svg|style|script|noscript|head)(?=[\s/>]|$)/i)
    if (rawTagMatch) {
      const rawTag = rawTagMatch[1]!.toLowerCase()
      const gt = findTagEnd(src, lt)
      if (gt < 0)
        throw new Error(`Unclosed <${rawTag}> tag in templateHtml`)
      if (src.slice(lt + 1, gt).trimEnd().endsWith('/')) {
        i = gt + 1
        continue
      }
      const lowerSrc = src.toLowerCase()
      const needle = `</${rawTag}`
      let searchFrom = gt + 1
      let closeGt = -1
      while (searchFrom < lowerSrc.length) {
        const idx = lowerSrc.indexOf(needle, searchFrom)
        if (idx < 0)
          break
        const after = lowerSrc[idx + needle.length] ?? ''
        if (after === '>' || /\s/.test(after)) {
          closeGt = src.indexOf('>', idx + needle.length)
          break
        }
        searchFrom = idx + needle.length
      }
      if (closeGt < 0)
        throw new Error(`Unclosed <${rawTag}> tag in templateHtml`)
      i = closeGt + 1
      continue
    }

    if (src[lt + 1] === '/') {
      const gt = findTagEnd(src, lt)
      if (gt < 0)
        throw new Error('Unclosed closing tag in templateHtml')
      const closeTag = src.slice(lt + 2, gt).trim().match(/^([\w-]+)/)?.[1]?.toLowerCase() ?? ''
      if (closeTag) {
        for (let s = tagStack.length - 1; s >= 1; s--) {
          if (tagStack[s] === closeTag) {
            stack.length = s
            tagStack.length = s
            break
          }
        }
      }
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
      const rawVal = m[2] ?? m[3] ?? m[4]
      const v: string | boolean = rawVal !== undefined
        ? decodeHtmlEntities(rawVal)
        : true
      applyDataProp(props, k, v)
    }

    const nodeType = mapTagToNodeType(tag)

    const node: ElementNode = { type: nodeType, props, children: [] }
    stack[stack.length - 1]!.children.push(node)
    if (!selfClose && !VOID_TAGS.has(tag)) {
      stack.push(node)
      tagStack.push(tag)
    }
    i = gt + 1
  }

  const first = root.children[0]
  const tree: ElementNode = root.children.length === 1 && first && typeof first === 'object'
    ? first
    : { type: 'box', props: {}, children: root.children }
  return promoteTextBoxes(tree, true) as ElementNode
}
