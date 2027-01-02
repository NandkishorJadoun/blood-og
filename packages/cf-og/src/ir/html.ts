import type { ElementNode, ElementProps, StyleSpec } from './types.js'
import { parseInlineStyle } from './css.js'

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

function applyDataProp(props: ElementProps, k: string, v: unknown): void {
  if (k === 'style' && typeof v === 'string') {
    props.style = parseInlineStyle(v)
  }
  else {
    props[k] = v
  }
}

export function mapTagToNodeType(tag: string, props: ElementProps): string {
  return tag === 'img' || tag === 'image'
    ? 'image'
    : tag === 'slot'
      ? props.kind ?? 'text'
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
export function promoteTextBoxes(node: ElementNode | string): ElementNode | string {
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
        {
          type: 'text',
          props: childProps,
          children: [...node.children],
        },
      ]
    }
    else {
      node.type = 'text'
    }
  }
  return node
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
        : { type: 'box', props: {}, children: root.children },
    staticSvgs,
  }
}
