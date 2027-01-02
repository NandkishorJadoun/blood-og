// Zero-dependency HTML/CSS -> cf-og Mini-Flex Binary IR ("BOGF" v2) compiler.
// Runs identically in Cloudflare Workers, Node, and Bun (no Node built-ins, no Resvg).

export { MANIFEST_MAGIC } from './ir/constants.js'
export {
  parseBorder,
  parseColorRgba,
  parseInlineStyle,
  parseLinearGradient,
  parseLineHeight,
  parseMargin,
  parsePadding,
  parsePx,
} from './ir/css.js'
export {
  compileHtmlToRuntimeIR,
  compileTreeToIR,
  compileVNodeToRuntimeIR,
} from './ir/emit.js'
export { parseFontFamilyList } from './ir/font-match.js'
export { parseTemplateHtml } from './ir/html.js'
export type {
  AtlasFontInfo,
  CompileHtmlRuntimeOptions,
  CompileHtmlRuntimeResult,
  ElementNode,
  ElementProps,
  FontSlotSpec,
  OgInput,
  OgVNode,
  OgVNodeChild,
  OgVNodeType,
  RgbaImageInput,
  RuntimeIRMeta,
  SlotKind,
  SlotValue,
  StyleSpec,
} from './ir/types.js'
export { normalizeVNodeToElementNode } from './ir/vnode.js'
