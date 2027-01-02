import type { ElementNode, ElementProps, OgVNode, StyleSpec } from './types.js'
import { camelCaseCss, parseInlineStyle } from './css.js'
import { mapTagToNodeType, promoteTextBoxes } from './html.js'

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
  if (raw == null || raw === false)
    return undefined
  if (typeof raw === 'string')
    return parseInlineStyle(raw)
  if (Array.isArray(raw)) {
    const merged: StyleSpec = {}
    let hasAny = false
    for (const item of raw) {
      const part = normalizeStyleValue(item)
      if (part) {
        Object.assign(merged, part)
        hasAny = true
      }
    }
    return hasAny
      ? merged
      : undefined
  }
  if (typeof raw !== 'object')
    return undefined
  const out: StyleSpec = {}
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (val === undefined || val === null)
      continue
    const normKey = key.includes('-')
      ? camelCaseCss(key)
      : key
    out[normKey === 'webkitLineClamp'
      ? 'WebkitLineClamp'
      : normKey] = val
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
  if (tag === 'svg' || tag === 'style' || tag === 'script' || tag === 'noscript' || tag === 'head')
    return []

  const props: ElementProps = {}
  for (const [k, v] of Object.entries(rawProps)) {
    applyVNodeProp(props, k, v)
  }

  const children: Array<ElementNode | string> = []
  normalizeVNodeChildren(rawChildren, children)
  const nodeType = mapTagToNodeType(tag)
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
  const first = nodes[0]
  const tree: ElementNode = nodes.length === 1 && first && typeof first === 'object'
    ? first
    : { type: 'box', props: {}, children: nodes }
  return promoteTextBoxes(tree, true) as ElementNode
}
