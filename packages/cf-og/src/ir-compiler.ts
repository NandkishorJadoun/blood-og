// Zero-dependency HTML/CSS -> cf-og Mini-Flex Binary IR ("BOGF" v2) compiler.
// Runs identically in Cloudflare Workers, Node, and Bun (no Node built-ins, no Resvg).

export const MANIFEST_MAGIC = 0x46474f42; // "BOGF"
export const PAYLOAD_MAGIC = 0x50474f42;  // "BOGP"

export const NODE_BOX = 0;
export const NODE_TEXT = 1;
export const NODE_PILL_LIST = 2;
export const NODE_IMAGE = 3;

export const FLAG_UPPERCASE = 1;
export const FLAG_HAS_BORDER = 2;
export const FLAG_HIDE_IF_EMPTY = 4;
export const FLAG_FLEX_ROW = 8;
export const FLAG_FLEX_WRAP = 16;
export const FLAG_POS_ABS = 32;
export const FLAG_HAS_BG = 64;
export const FLAG_STATIC_TEXT = 128;

export const XFLAG_WIDTH_STEP = 1;
export const XFLAG_ELLIPSIS = 4;
export const XFLAG_FLEX_SHRINK = 8;
export const XFLAG_HIDE_FALSY = 16;

export const MFLAG_SOLID_BG = 1;
export const MFLAG_ROOT_GRAD = 2;

export const PSLOT_TEXT = 0;
export const PSLOT_LIST = 1;
export const PSLOT_RGBA = 2;
export const PSLOT_SPRITE = 3;

export const PAYLOAD_HDR_SIZE = 12;
export const PAYLOAD_DEBUG = 1;
export const NODE_STRIDE = 64;
export const NONE_U16 = 0xffff;
export const NONE_U8 = 0xff;
export const LIST_SEP = "\x1f";

const textEncoder = new TextEncoder();

// ---------------------------------------------------------------------------
// Shared Types
// ---------------------------------------------------------------------------

export interface AtlasFontInfo {
  font: string;
  size: number;
  weight?: number;
  lineHeight: number;
  letterSpacing?: number;
}

export interface FontSlotSpec {
  font: string;
  size: number;
  weight?: number;
  lineHeight?: number;
  letterSpacing?: number;
}

export interface StyleSpec {
  display?: "flex";
  flexDirection?: "row" | "column";
  flexWrap?: "nowrap" | "wrap";
  gap?: number | string;
  rowGap?: number | string;
  columnGap?: number | string;
  padding?: number | string;
  paddingX?: number | string;
  paddingHorizontal?: number | string;
  paddingY?: number | string;
  paddingVertical?: number | string;
  paddingTop?: number | string;
  paddingRight?: number | string;
  paddingBottom?: number | string;
  paddingLeft?: number | string;
  alignItems?: "start" | "flex-start" | "center" | "end" | "flex-end" | "stretch";
  justifyContent?: "start" | "flex-start" | "center" | "end" | "flex-end" | "space-between";
  flexGrow?: number;
  flexShrink?: number;
  position?: "relative" | "absolute";
  x?: number | string;
  y?: number | string;
  left?: number | string;
  top?: number | string;
  width?: number | string;
  height?: number | string;
  maxWidth?: number | string;
  maxHeight?: number | string;
  borderRadius?: number | string;
  border?: string;
  borderWidth?: number | string;
  borderColor?: string;
  backgroundColor?: string;
  background?: string;
  color?: string;
  opacity?: number;
  fontFamily?: string;
  fontSize?: number | string;
  fontWeight?: number | string;
  lineHeight?: number | string;
  letterSpacing?: number | string;
  textAlign?: "left" | "center" | "right";
  textTransform?: "none" | "uppercase";
  textOverflow?: "clip" | "ellipsis";
  WebkitLineClamp?: number;
  [key: string]: unknown;
}

export interface ElementProps {
  name?: string;
  id?: string;
  slot?: string;
  kind?: string;
  font?: string;
  fontSlot?: string;
  sprite?: string;
  items?: string[];
  static?: boolean;
  style?: StyleSpec;
  pillStyle?: StyleSpec;
  sizeSteps?: Array<number | string | Partial<FontSlotSpec>>;
  maxLines?: number;
  ellipsis?: boolean;
  uppercase?: boolean;
  hideIfEmpty?: boolean;
  baselineOffset?: number;
  letterSpacingPx?: number;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  maxWidth?: number;
  maxHeight?: number;
  _pillBgRgba?: number;
  _pillFgRgba?: number;
  _pillBorder?: { width: number; rgba: number };
  _pillRadius?: number;
  [key: string]: unknown;
}

export interface ElementNode {
  type: string;
  props: ElementProps;
  children: Array<ElementNode | string>;
}

export type ChildInput = ElementNode | string | null | undefined | false;

export interface RgbaImageInput {
  width: number;
  height: number;
  data: Uint8Array | ArrayBuffer;
}

export type SlotValue = string | string[] | RgbaImageInput | number | null | undefined;
export type SlotKind = "text" | "list" | "image";

export interface RuntimeIRMeta {
  width?: number;
  height?: number;
  bandHeight?: number;
  fonts?: AtlasFontInfo[];
  sprites?: Record<string, number>;
}

export interface CompileTreeOptions {
  tree: ElementNode;
  width: number;
  height: number;
  bandHeight?: number;
  debugColor?: string;
  fontNames?: string[];
  fontSlotsSpec?: Record<string, FontSlotSpec>;
  spriteIndexByName?: Map<string, number>;
  fontCatalog?: AtlasFontInfo[] | null;
  solidBg?: boolean;
  inlineValues?: Record<string, SlotValue> | null;
}

export interface CompileTreeResult {
  manifest: Uint8Array;
  fontSlotList: AtlasFontInfo[];
  slotNames: string[];
  slotKinds: SlotKind[];
  nodeIndexByName: Record<string, number>;
  nodeCount: number;
}

export interface CompileHtmlRuntimeOptions {
  meta?: RuntimeIRMeta;
  width?: number;
  height?: number;
  bandHeight?: number;
  debugColor?: string;
  solidBg?: boolean;
  debug?: boolean;
  values?: Record<string, SlotValue>;
}

export interface CompileHtmlRuntimeResult {
  manifest: Uint8Array;
  payload: Uint8Array;
  nodeCount: number;
  slotCount: number;
  width: number;
  height: number;
}

export interface PxContext {
  canvasW: number;
  canvasH: number;
  refSize?: number;
}

// ---------------------------------------------------------------------------
// Color, Gradient & CSS Value Parsers
// ---------------------------------------------------------------------------

const NAMED_COLORS: Record<string, [number, number, number, number]> = {
  transparent: [0, 0, 0, 0],
  black: [0, 0, 0, 255],
  white: [255, 255, 255, 255],
  red: [239, 68, 68, 255],
  blue: [59, 130, 246, 255],
  green: [34, 197, 94, 255],
  gray: [107, 114, 128, 255],
  grey: [107, 114, 128, 255],
  orange: [249, 115, 22, 255],
  slate: [100, 116, 139, 255],
};

function packRgba(r: number, g: number, b: number, a: number): number {
  return (
    ((Math.max(0, Math.min(255, Math.round(r))) | 0) |
      ((Math.max(0, Math.min(255, Math.round(g))) | 0) << 8) |
      ((Math.max(0, Math.min(255, Math.round(b))) | 0) << 16) |
      ((Math.max(0, Math.min(255, Math.round(a))) | 0) << 24)) >>>
    0
  );
}

export function parseColorRgba(input: string | number | number[] | null | undefined): number {
  if (input == null) return 0;
  if (typeof input === "number") return input >>> 0;
  if (Array.isArray(input)) {
    const [r = 0, g = 0, b = 0, a = 255] = input;
    return packRgba(r, g, b, a > 1 ? a : Math.round(a * 255));
  }
  const s = String(input).trim().toLowerCase();
  if (!s || s === "none") return 0;
  const named = NAMED_COLORS[s];
  if (named) {
    return packRgba(named[0], named[1], named[2], named[3]);
  }
  if (s.startsWith("#")) {
    const h = s.slice(1);
    if (h.length === 3) {
      return packRgba(
        parseInt(h[0]! + h[0]!, 16),
        parseInt(h[1]! + h[1]!, 16),
        parseInt(h[2]! + h[2]!, 16),
        255,
      );
    }
    if (h.length === 6) {
      return packRgba(
        parseInt(h.slice(0, 2), 16),
        parseInt(h.slice(2, 4), 16),
        parseInt(h.slice(4, 6), 16),
        255,
      );
    }
    if (h.length === 8) {
      return packRgba(
        parseInt(h.slice(0, 2), 16),
        parseInt(h.slice(2, 4), 16),
        parseInt(h.slice(4, 6), 16),
        parseInt(h.slice(6, 8), 16),
      );
    }
  }
  const m = s.match(/^rgba?\(([^)]+)\)$/);
  if (m) {
    const parts = m[1]!.split(/[,\s/]+/).filter(Boolean).map(Number);
    const r = parts[0] ?? 0;
    const g = parts[1] ?? 0;
    const b = parts[2] ?? 0;
    const a = parts[3] === undefined ? 255 : Math.round(parts[3] * (parts[3] <= 1 ? 255 : 1));
    return packRgba(r, g, b, a);
  }
  throw new Error(`Unsupported color value: "${input}"`);
}

export interface LinearGradient {
  angle: number;
  c0: number;
  c1: number;
}

export function parseLinearGradient(val: unknown): LinearGradient | null {
  if (!val) return null;
  const s = String(val).trim();
  const m = s.match(/linear-gradient\(([\s\S]+)\)/i);
  if (!m) return null;
  const body = m[1]!;
  // Split top-level commas (preserve rgba(...))
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (ch === "," && depth === 0) {
      parts.push(body.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(body.slice(start).trim());
  if (parts.length < 2) return null;

  let angle = 180;
  let colorStartIdx = 0;
  const first = parts[0]!.toLowerCase();
  if (first.endsWith("deg")) {
    angle = Math.round(parseFloat(first));
    colorStartIdx = 1;
  } else if (first.startsWith("to ")) {
    const dir = first.slice(3).trim();
    if (dir === "top") angle = 0;
    else if (dir === "right") angle = 90;
    else if (dir === "bottom") angle = 180;
    else if (dir === "left") angle = 270;
    else if (dir === "top right" || dir === "right top") angle = 45;
    else if (dir === "bottom right" || dir === "right bottom") angle = 135;
    else if (dir === "bottom left" || dir === "left bottom") angle = 225;
    else if (dir === "top left" || dir === "left top") angle = 315;
    colorStartIdx = 1;
  }
  const colorParts = parts.slice(colorStartIdx);
  if (colorParts.length < 2) return null;
  const stripStop = (c: string) => c.replace(/\s+[0-9.]+(%|px)\s*$/i, "").trim();
  return {
    angle,
    c0: parseColorRgba(stripStop(colorParts[0]!)),
    c1: parseColorRgba(stripStop(colorParts[colorParts.length - 1]!)),
  };
}

export function parsePx(val: unknown, fallback = 0, ctx: PxContext | null = null): number {
  if (val == null) return fallback;
  if (typeof val === "number") return val;
  const s = String(val).trim().toLowerCase();
  if (!s) return fallback;
  if (ctx) {
    if (s.endsWith("vw")) {
      const n = parseFloat(s);
      return Number.isFinite(n) ? (n / 100) * ctx.canvasW : fallback;
    }
    if (s.endsWith("vh")) {
      const n = parseFloat(s);
      return Number.isFinite(n) ? (n / 100) * ctx.canvasH : fallback;
    }
    if (s.endsWith("%")) {
      const n = parseFloat(s);
      const ref = ctx.refSize ?? ctx.canvasW;
      return Number.isFinite(n) ? (n / 100) * ref : fallback;
    }
  }
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : fallback;
}

export interface Padding {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export function parsePadding(style: StyleSpec = {}, ctx: PxContext | null = null): Padding {
  let top = 0, right = 0, bottom = 0, left = 0;
  if (style.padding != null) {
    const parts =
      typeof style.padding === "number"
        ? [style.padding]
        : String(style.padding).trim().split(/\s+/).map((p) => parsePx(p, 0, ctx));
    if (parts.length === 1) top = right = bottom = left = parts[0]!;
    else if (parts.length === 2) {
      top = bottom = parts[0]!;
      right = left = parts[1]!;
    } else if (parts.length === 3) {
      top = parts[0]!;
      right = left = parts[1]!;
      bottom = parts[2]!;
    } else if (parts.length >= 4) {
      top = parts[0]!;
      right = parts[1]!;
      bottom = parts[2]!;
      left = parts[3]!;
    }
  }
  if (style.paddingX != null || style.paddingHorizontal != null) {
    const px = parsePx(style.paddingX ?? style.paddingHorizontal, 0, ctx);
    left = right = px;
  }
  if (style.paddingY != null || style.paddingVertical != null) {
    const py = parsePx(style.paddingY ?? style.paddingVertical, 0, ctx);
    top = bottom = py;
  }
  if (style.paddingTop != null) top = parsePx(style.paddingTop, top, ctx);
  if (style.paddingRight != null) right = parsePx(style.paddingRight, right, ctx);
  if (style.paddingBottom != null) bottom = parsePx(style.paddingBottom, bottom, ctx);
  if (style.paddingLeft != null) left = parsePx(style.paddingLeft, left, ctx);
  return {
    top: Math.max(0, Math.min(255, Math.round(top))),
    right: Math.max(0, Math.min(255, Math.round(right))),
    bottom: Math.max(0, Math.min(255, Math.round(bottom))),
    left: Math.max(0, Math.min(255, Math.round(left))),
  };
}

export function parseBorder(style: StyleSpec = {}): { width: number; rgba: number } {
  let width = 0;
  let color: string | null = style.borderColor ?? null;
  if (style.border != null) {
    const s = String(style.border).trim();
    const wm = s.match(/([0-9.]+)px/);
    if (wm) width = parseFloat(wm[1]!);
    const cm = s.match(/(#[0-9a-fA-F]{3,8}|rgba?\([^)]+\)|white|black|red|blue|green|gray|grey|orange|slate)/i);
    if (cm && !color) color = cm[1]!;
  }
  if (style.borderWidth != null) width = parsePx(style.borderWidth, width);
  return {
    width: Math.max(0, Math.min(255, Math.round(width))),
    rgba: color ? parseColorRgba(color) : 0,
  };
}

export function parseAlign(val: unknown): number {
  switch (String(val ?? "start").toLowerCase()) {
    case "center":
      return 1;
    case "end":
    case "flex-end":
    case "right":
      return 2;
    case "stretch":
      return 3;
    default:
      return 0;
  }
}

export function parseJustify(val: unknown): number {
  switch (String(val ?? "start").toLowerCase()) {
    case "center":
      return 1;
    case "end":
    case "flex-end":
      return 2;
    case "space-between":
      return 3;
    default:
      return 0;
  }
}

// ---------------------------------------------------------------------------
// Declarative / JSX-compatible Element Helpers
// ---------------------------------------------------------------------------

export function h(
  type: string,
  props: ElementProps = {},
  ...children: Array<ChildInput | Array<ElementNode | string>>
): ElementNode {
  const flat = children.flat(Infinity).filter((c): c is ElementNode | string => c != null && c !== false);
  return { type, props: props ?? {}, children: flat };
}

export const Box = (props: ElementProps = {}, ...children: ChildInput[]): ElementNode =>
  h("box", props, ...children);
export const Text = (props: ElementProps = {}, ...children: ChildInput[]): ElementNode =>
  h("text", props, ...children);
export const PillList = (props: ElementProps = {}): ElementNode => h("pill-list", props);
export const Image = (props: ElementProps = {}): ElementNode => h("image", props);
export const Slot = (props: ElementProps = {}): ElementNode => h("slot", props);

// ---------------------------------------------------------------------------
// Zero-Dependency HTML + Inline CSS Parser
// ---------------------------------------------------------------------------

function camelCaseCss(prop: string): string {
  return prop
    .trim()
    .toLowerCase()
    .replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
}

export function parseInlineStyle(styleStr: string): StyleSpec {
  const style: StyleSpec = {};
  if (!styleStr) return style;
  for (const decl of String(styleStr).split(";")) {
    const idx = decl.indexOf(":");
    if (idx < 0) continue;
    const key = camelCaseCss(decl.slice(0, idx));
    const val = decl.slice(idx + 1).trim();
    if (key) style[key] = val;
  }
  return style;
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, n: string) => String.fromCodePoint(parseInt(n, 16)));
}

const VOID_TAGS = new Set(["img", "slot", "br", "hr", "input", "meta", "link"]);

function findTagEnd(src: string, start: number): number {
  let quote: string | null = null;
  for (let i = start + 1; i < src.length; i++) {
    const ch = src[i]!;
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ">") {
      return i;
    }
  }
  return -1;
}

export function parseTemplateHtml(html: string): { tree: ElementNode; staticSvgs: string[] } {
  const src = String(html).replace(/<!--[\s\S]*?-->/g, "");
  const root: ElementNode = { type: "root", props: {}, children: [] };
  const stack: ElementNode[] = [root];
  const staticSvgs: string[] = [];

  let i = 0;
  while (i < src.length) {
    const lt = src.indexOf("<", i);
    if (lt < 0) {
      const text = decodeHtmlEntities(src.slice(i));
      if (text.trim()) stack[stack.length - 1]!.children.push(text.trim());
      break;
    }
    if (lt > i) {
      const raw = src.slice(i, lt);
      const text = decodeHtmlEntities(raw);
      if (text.trim()) stack[stack.length - 1]!.children.push(text.trim());
    }

    // Raw <svg ...>...</svg> block captured verbatim for build-time static chrome rasterization
    if (src.slice(lt, lt + 4).toLowerCase() === "<svg" && /[\s>]/.test(src[lt + 4] ?? "")) {
      const closeIdx = src.toLowerCase().indexOf("</svg>", lt);
      if (closeIdx < 0) throw new Error("Unclosed <svg> tag in templateHtml");
      staticSvgs.push(src.slice(lt, closeIdx + 6));
      i = closeIdx + 6;
      continue;
    }

    if (src[lt + 1] === "/") {
      const gt = findTagEnd(src, lt);
      if (gt < 0) throw new Error("Unclosed closing tag in templateHtml");
      if (stack.length > 1) stack.pop();
      i = gt + 1;
      continue;
    }

    const gt = findTagEnd(src, lt);
    if (gt < 0) throw new Error("Unclosed opening tag in templateHtml");
    let tagBody = src.slice(lt + 1, gt).trim();
    const selfClose = tagBody.endsWith("/");
    if (selfClose) tagBody = tagBody.slice(0, -1).trim();

    const spMatch = tagBody.match(/^([a-zA-Z0-9_-]+)/);
    if (!spMatch) {
      i = gt + 1;
      continue;
    }
    const tag = spMatch[1]!.toLowerCase();
    if (tag === "br") {
      stack[stack.length - 1]!.children.push("\n");
      i = gt + 1;
      continue;
    }
    const attrStr = tagBody.slice(tag.length);
    const props: ElementProps = {};
    const attrRe = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
    let m: RegExpExecArray | null;
    while ((m = attrRe.exec(attrStr))) {
      const k = m[1]!;
      const v: string | boolean = m[2] ?? m[3] ?? m[4] ?? true;
      if (k === "style" && typeof v === "string") props.style = parseInlineStyle(v);
      else if (k === "data-slot" && typeof v === "string") props.slot = v;
      else if ((k === "data-name" || k === "name") && typeof v === "string") props.name = v;
      else if (k === "data-kind" && typeof v === "string") props.kind = v;
      else if (k === "data-sprite" && typeof v === "string") props.sprite = v;
      else if (k === "data-items" && typeof v === "string") {
        props.items = v.split(",").map((s) => s.trim()).filter(Boolean);
      } else if (k === "data-static") props.static = true;
      else if (k === "data-max-lines") props.maxLines = Number(v);
      else if (k === "data-size-steps" && typeof v === "string") {
        props.sizeSteps = v.split(",").map((s) => Number(s.trim())).filter(Number.isFinite);
      } else if (k === "data-hide-if-empty") {
        props.hideIfEmpty = v !== "false" && v !== "0";
      } else if (k === "data-ellipsis") {
        props.ellipsis = v !== "false" && v !== "0";
      } else if (k === "data-pill-style" && typeof v === "string") {
        props.pillStyle = parseInlineStyle(v);
      } else if (k === "data-baseline-offset") {
        props.baselineOffset = Number(v);
      } else if (k === "data-uppercase") {
        props.uppercase = v !== "false" && v !== "0";
      } else {
        props[k] = v;
      }
    }

    const nodeType =
      props.kind === "pill-list" || tag === "pill-list"
        ? "pill-list"
        : tag === "img" || tag === "image"
          ? "image"
          : tag === "slot"
            ? props.kind ?? "text"
            : tag === "span" || tag === "p" || tag === "h1" || tag === "h2" || tag === "h3" || tag === "text"
              ? "text"
              : "box";

    const node: ElementNode = { type: nodeType, props, children: [] };
    stack[stack.length - 1]!.children.push(node);
    if (!selfClose && !VOID_TAGS.has(tag)) {
      stack.push(node);
    }
    i = gt + 1;
  }

  // Promote <div> elements that contain ONLY text strings (no child elements) to "text" nodes
  const normalize = (node: ElementNode | string): ElementNode | string => {
    if (!node || typeof node !== "object") return node;
    node.children = node.children.map(normalize);
    if (
      node.type === "box" &&
      !node.props.slot &&
      node.children.length > 0 &&
      node.children.every((c) => typeof c === "string")
    ) {
      node.type = "text";
    }
    return node;
  };

  for (const ch of root.children) normalize(ch);

  const first = root.children[0];
  return {
    tree:
      root.children.length === 1 && first && typeof first === "object"
        ? first
        : h("box", {}, ...root.children),
    staticSvgs,
  };
}

// ---------------------------------------------------------------------------
// Pre-baked Font Slot Matcher (for runtime dynamic HTML mode)
// ---------------------------------------------------------------------------

function matchPrebakedFont(
  fontCatalog: AtlasFontInfo[],
  requestedFamily: string | undefined,
  requestedSize: number | undefined,
  requestedWeight: number | undefined,
): number {
  if (fontCatalog.length === 0) return 0;
  const fam = requestedFamily
    ? String(requestedFamily).trim().replace(/^['"]|['"]$/g, "").toLowerCase()
    : "";
  const reqSize = requestedSize !== undefined && Number.isFinite(requestedSize) && requestedSize > 0 ? requestedSize : 20;
  const reqWeight = requestedWeight !== undefined && Number.isFinite(requestedWeight) ? requestedWeight : 400;

  let bestIdx = 0;
  let bestScore = Infinity;
  for (let i = 0; i < fontCatalog.length; i++) {
    const f = fontCatalog[i]!;
    const fName = String(f.font ?? "").toLowerCase();
    const famPenalty = fam && fName && !fName.includes(fam) && !fam.includes(fName) ? 1000 : 0;
    const sizePenalty = Math.abs((f.size ?? 20) - reqSize) * 10;
    const weightPenalty = Math.abs((f.weight ?? 400) - reqWeight) * 0.05;
    const score = famPenalty + sizePenalty + weightPenalty;
    if (score < bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  return bestIdx;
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
  return `${font}|${Math.round(size)}|${Math.round(weight ?? 400)}|${Math.round(lineHeight)}|${(letterSpacing ?? 0).toFixed(4)}`;
}

interface IRNode {
  kind: number;
  flags: number;
  xflags: number;
  maxLines: number;
  alignItems: number;
  justifyContent: number;
  textAlign: number;
  flexGrow: number;
  slotIdx: number;
  firstChild: number;
  childCount: number;
  fontSlot: number;
  x: number;
  y: number;
  width: number;
  height: number;
  maxWidth: number;
  maxHeight: number;
  padTop: number;
  padRight: number;
  padBottom: number;
  padLeft: number;
  gapMain: number;
  gapCross: number;
  borderWidth: number;
  borderRadius: number;
  fgRgba: number;
  bgRgba: number;
  borderRgba: number;
  opacity: number;
  altFont1: number;
  altFont2: number;
  spriteIdx: number;
  lsQ8: number;
  baseOff: number;
  staticStrOff: number;
  staticStrLen: number;
}

interface QueueItem {
  el: ElementNode;
  inheritedColor: string;
  inheritedFont: string;
  parentW: number;
  parentH: number;
  parentIsCol: boolean;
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
  debugColor = "#c8431a",
  fontNames = [],
  fontSlotsSpec = {},
  spriteIndexByName = new Map<string, number>(),
  fontCatalog = null,
  solidBg = false,
  inlineValues = null,
}: CompileTreeOptions): CompileTreeResult {
  const isRuntime = Array.isArray(fontCatalog) && fontCatalog.length > 0;
  const fontSlotList: AtlasFontInfo[] = isRuntime ? fontCatalog : [];
  const fontSlotIndexByKey = new Map<string, number>();
  const fontSlotIndexByName: Record<string, number> = {};

  const registerFontSlot = (cfg: FontSlotSpec, explicitName?: string): number => {
    if (isRuntime) {
      return matchPrebakedFont(fontCatalog, cfg.font, cfg.size, cfg.weight);
    }
    const lineH =
      cfg.lineHeight != null
        ? cfg.lineHeight <= 3
          ? Math.round(cfg.size * cfg.lineHeight)
          : Math.round(cfg.lineHeight)
        : Math.round(cfg.size * 1.2);
    const key = normalizeFontKey(cfg.font, cfg.size, cfg.weight, lineH, cfg.letterSpacing);
    let idx = fontSlotIndexByKey.get(key);
    if (idx === undefined) {
      idx = fontSlotList.length;
      fontSlotIndexByKey.set(key, idx);
      fontSlotList.push({
        font: cfg.font,
        size: Math.round(cfg.size),
        weight: cfg.weight ?? 400,
        lineHeight: lineH,
        letterSpacing: cfg.letterSpacing ?? 0,
      });
    }
    if (explicitName) fontSlotIndexByName[explicitName] = idx;
    return idx;
  };

  if (!isRuntime) {
    for (const [name, cfg] of Object.entries(fontSlotsSpec)) {
      registerFontSlot(cfg, name);
    }
  }

  const slotNames: string[] = [];
  const slotKinds: SlotKind[] = [];
  const slotIndexByName = new Map<string, number>();
  const nodeIndexByName: Record<string, number> = {};
  const staticStrings: Uint8Array[] = [];
  let staticStrLen = 0;

  const ensureSlot = (name: string, kind: SlotKind): number => {
    const existing = slotIndexByName.get(name);
    if (existing !== undefined) return existing;
    const idx = slotNames.length;
    slotNames.push(name);
    slotKinds.push(kind);
    slotIndexByName.set(name, idx);
    return idx;
  };

  const addStaticString = (str: unknown): { off: number; len: number } => {
    const bytes = textEncoder.encode(String(str));
    const off = staticStrLen;
    staticStrings.push(bytes);
    staticStrLen += bytes.length;
    return { off, len: bytes.length };
  };

  const resolveNodeFont = (el: ElementNode, style: StyleSpec, inheritedFont: string): number => {
    const explicitSlot = el.props?.fontSlot ?? el.props?.font;
    if (explicitSlot && fontSlotIndexByName[explicitSlot] !== undefined) {
      return fontSlotIndexByName[explicitSlot]!;
    }
    const rawFam = style.fontFamily ? String(style.fontFamily).replace(/^['"]|['"]$/g, "").trim() : "";
    const fontName = isRuntime
      ? rawFam || inheritedFont
      : rawFam && fontNames.includes(rawFam)
        ? rawFam
        : inheritedFont;
    const size = parsePx(style.fontSize, 20);
    const weight = style.fontWeight != null ? Number(style.fontWeight) : undefined;
    const lhRaw = style.lineHeight;
    const lineHeight =
      lhRaw != null
        ? parsePx(lhRaw, 1.25) <= 3 && !String(lhRaw).endsWith("px")
          ? Math.round(size * parsePx(lhRaw, 1.25))
          : Math.round(parsePx(lhRaw, size * 1.25))
        : Math.round(size * 1.25);
    let ls = 0;
    if (style.letterSpacing != null) {
      const s = String(style.letterSpacing).trim();
      if (s.endsWith("em")) ls = parseFloat(s);
      else if (s.endsWith("px")) ls = parseFloat(s) / size;
      else if (Number.isFinite(Number(s))) ls = Number(s);
    }
    return registerFontSlot({ font: fontName, size, weight, lineHeight, letterSpacing: ls });
  };

  const defaultFont = fontNames[0] ?? fontCatalog?.[0]?.font ?? "";
  let manifestFlags = solidBg ? MFLAG_SOLID_BG : 0;

  // BFS flatten so parent < child AND direct children are contiguous [first_child .. first_child + child_count)
  const nodes: Array<IRNode | null> = [];
  const queue: QueueItem[] = [
    {
      el: tree,
      inheritedColor: "#181615",
      inheritedFont: defaultFont,
      parentW: width,
      parentH: height,
      parentIsCol: false,
    },
  ];
  nodes.push(null);

  let head = 0;
  while (head < queue.length) {
    const item = queue[head]!;
    const ni = head++;
    const el = item.el;
    const props = el.props ?? {};
    const style = props.style ?? {};
    const ctxW: PxContext = { canvasW: width, canvasH: height, refSize: item.parentW };
    const ctxH: PxContext = { canvasW: width, canvasH: height, refSize: item.parentH };

    const nodeName = props.name ?? props.id ?? null;
    if (nodeName && !props.slot) nodeIndexByName[nodeName] = ni;
    if (props.slot && nodeIndexByName[props.slot] === undefined) nodeIndexByName[props.slot] = ni;

    const kindStr = el.type;
    let kind = NODE_BOX;
    if (kindStr === "text") kind = NODE_TEXT;
    else if (kindStr === "pill-list") kind = NODE_PILL_LIST;
    else if (kindStr === "image") kind = NODE_IMAGE;

    let flags = 0;
    let xflags = 0;

    const isRow =
      kind === NODE_PILL_LIST ||
      String(style.flexDirection ?? (kind === NODE_BOX ? "row" : "column")).toLowerCase() === "row";
    if (isRow) flags |= FLAG_FLEX_ROW;
    if (String(style.flexWrap ?? "").toLowerCase() === "wrap") flags |= FLAG_FLEX_WRAP;
    if (String(style.position ?? "").toLowerCase() === "absolute") flags |= FLAG_POS_ABS;
    if (props.uppercase || String(style.textTransform ?? "").toLowerCase() === "uppercase") {
      flags |= FLAG_UPPERCASE;
    }
    if (props.hideIfEmpty !== false) flags |= FLAG_HIDE_IF_EMPTY;
    if (props.ellipsis || String(style.textOverflow ?? "").toLowerCase() === "ellipsis") {
      xflags |= XFLAG_ELLIPSIS;
    }
    if (Number(style.flexShrink ?? 0) > 0) xflags |= XFLAG_FLEX_SHRINK;

    const fgColor = style.color ?? item.inheritedColor;
    const bgRaw = style.backgroundColor ?? style.background ?? null;
    const rootGrad = ni === 0 && solidBg ? parseLinearGradient(bgRaw) : null;
    let bgRgba = 0;
    let effFgRgbaOverride: number | null = null;
    let rootGradAngle = 0;
    if (rootGrad) {
      manifestFlags |= MFLAG_ROOT_GRAD;
      bgRgba = rootGrad.c0;
      effFgRgbaOverride = rootGrad.c1;
      rootGradAngle = rootGrad.angle;
      flags |= FLAG_HAS_BG;
    } else if (bgRaw && !String(bgRaw).includes("gradient")) {
      bgRgba = parseColorRgba(bgRaw);
      if (bgRgba >>> 24 > 0) flags |= FLAG_HAS_BG;
    }

    const border = parseBorder(style);
    if (border.width > 0 && border.rgba >>> 24 > 0) flags |= FLAG_HAS_BORDER;

    const pad = parsePadding(style, ctxW);
    const gapVal = parsePx(style.gap, 0, ctxW);
    const rowGap = parsePx(style.rowGap, gapVal, ctxH);
    const colGap = parsePx(style.columnGap, gapVal, ctxW);
    const gapMain = Math.max(0, Math.min(255, Math.round(isRow ? colGap : rowGap)));
    const gapCross = Math.max(0, Math.min(255, Math.round(isRow ? rowGap : colGap)));

    const opacity =
      style.opacity != null
        ? Math.max(0, Math.min(255, Math.round(Number(style.opacity) * 255)))
        : 255;

    let slotIdx = NONE_U16;
    let staticStr = { off: 0, len: 0 };
    let fontSlot = 0;
    let altFont1 = NONE_U8;
    let altFont2 = NONE_U8;
    let spriteIdx = NONE_U8;
    let lsQ8 = 0;
    const baseOff = rootGrad ? rootGradAngle : Math.round(parsePx(props.baselineOffset, 0));

    if (props.letterSpacingPx != null) {
      lsQ8 = Math.round(Number(props.letterSpacingPx) * 256);
    }

    if (kind === NODE_TEXT) {
      fontSlot = resolveNodeFont(el, style, item.inheritedFont);
      const slotName = props.slot ?? (props.name && el.children.length === 0 ? props.name : null);
      if (slotName && !(inlineValues && inlineValues[slotName] === undefined && el.children.length > 0)) {
        if (isRuntime && inlineValues && inlineValues[slotName] !== undefined) {
          flags |= FLAG_STATIC_TEXT;
          staticStr = addStaticString(inlineValues[slotName] ?? "");
        } else if (!isRuntime) {
          slotIdx = ensureSlot(slotName, "text");
        } else {
          const txt = el.children.map((c) => (typeof c === "string" ? c : "")).join("");
          if (txt.length > 0) {
            flags |= FLAG_STATIC_TEXT;
            staticStr = addStaticString(txt);
          }
        }
      } else {
        const txt = el.children.map((c) => (typeof c === "string" ? c : "")).join("");
        if (txt.length > 0) {
          flags |= FLAG_STATIC_TEXT;
          staticStr = addStaticString(txt);
        }
      }
      if (Array.isArray(props.sizeSteps) && props.sizeSteps.length > 0) {
        xflags |= XFLAG_WIDTH_STEP;
        const baseCfg = fontSlotList[fontSlot] ?? {
          font: defaultFont,
          size: 20,
          weight: 400,
          lineHeight: 24,
          letterSpacing: 0,
        };
        const resolveStep = (step: number | string | Partial<FontSlotSpec> | undefined): number => {
          if (typeof step === "string" && fontSlotIndexByName[step] !== undefined) {
            return fontSlotIndexByName[step]!;
          }
          if (typeof step === "number") {
            const ratio = step / (baseCfg.size || 20);
            return registerFontSlot({
              font: baseCfg.font,
              size: step,
              weight: baseCfg.weight,
              lineHeight: Math.round((baseCfg.lineHeight || step * 1.2) * ratio),
              letterSpacing: baseCfg.letterSpacing,
            });
          }
          if (step && typeof step === "object") {
            if (step.font && fontSlotIndexByName[step.font] !== undefined) {
              return fontSlotIndexByName[step.font]!;
            }
            return registerFontSlot({ ...baseCfg, ...step });
          }
          return NONE_U8;
        };
        altFont1 = resolveStep(props.sizeSteps[0]);
        if (props.sizeSteps[1] != null) altFont2 = resolveStep(props.sizeSteps[1]);
      }
    } else if (kind === NODE_PILL_LIST) {
      const ps = props.pillStyle ?? style;
      fontSlot = resolveNodeFont(el, ps, item.inheritedFont);
      const slotName = props.slot ?? props.name;
      if (isRuntime && Array.isArray(props.items)) {
        const inlineName = `__list_${ni}`;
        slotIdx = ensureSlot(inlineName, "list");
        if (inlineValues) inlineValues[inlineName] = props.items;
      } else if (slotName) {
        slotIdx = ensureSlot(slotName, "list");
      }
      if (props.pillStyle) {
        const pbg = ps.backgroundColor ? parseColorRgba(ps.backgroundColor) : 0;
        const pbd = parseBorder(ps);
        const ppad = parsePadding(ps, ctxW);
        const pfg = ps.color ? parseColorRgba(ps.color) : parseColorRgba(fgColor);
        const pRadius = Math.max(
          0,
          Math.min(255, Math.round(parsePx(ps.borderRadius, parsePx(style.borderRadius, 0)))),
        );
        let pFlags = flags;
        if (pbg >>> 24 > 0) pFlags |= FLAG_HAS_BG;
        if (pbd.width > 0 && pbd.rgba >>> 24 > 0) pFlags |= FLAG_HAS_BORDER;
        flags = pFlags;
        Object.assign(pad, ppad);
        props._pillBgRgba = pbg;
        props._pillFgRgba = pfg;
        props._pillBorder = pbd;
        props._pillRadius = pRadius;
      }
    } else if (kind === NODE_IMAGE) {
      const slotName = props.slot ?? props.name;
      if (slotName && !(isRuntime && inlineValues && inlineValues[slotName] === undefined && props.sprite)) {
        slotIdx = ensureSlot(slotName, "image");
      }
      if (props.sprite != null && spriteIndexByName.has(props.sprite)) {
        spriteIdx = spriteIndexByName.get(props.sprite)!;
      }
    }

    const nodeW = Math.round(parsePx(style.width ?? props.width, 0, ctxW));
    const nodeH = Math.round(parsePx(style.height ?? props.height, 0, ctxH));
    let maxW = Math.round(parsePx(style.maxWidth ?? props.maxWidth, 0, ctxW));
    const maxH = Math.round(parsePx(style.maxHeight ?? props.maxHeight, 0, ctxH));
    // Match CSS wrapping behavior: in runtime HTML mode, unconstrained text/pill-lists
    // inside a parent with known inner width wrap to parentW instead of overflowing.
    if (
      isRuntime &&
      (kind === NODE_TEXT || kind === NODE_PILL_LIST) &&
      nodeW === 0 &&
      maxW === 0 &&
      item.parentW > 0 &&
      item.parentIsCol
    ) {
      maxW = Math.round(item.parentW);
    }

    let firstChild = NONE_U16;
    let childCount = 0;
    if (kind === NODE_BOX) {
      const elemKids = (el.children ?? []).filter(
        (c): c is ElementNode => c != null && typeof c === "object",
      );
      if (elemKids.length > 0) {
        firstChild = queue.length;
        childCount = elemKids.length;
        const innerW = (nodeW > 0 ? nodeW : item.parentW) - pad.left - pad.right;
        const innerH = (nodeH > 0 ? nodeH : item.parentH) - pad.top - pad.bottom;
        // In a non-wrapping row in runtime HTML mode, give flexGrow children the remaining width
        // after subtracting explicit-width siblings & gaps so they never push siblings off-screen.
        let growKidW = 0;
        if (isRuntime && isRow && !(flags & FLAG_FLEX_WRAP)) {
          let fixedSum = 0;
          let growSum = 0;
          for (const kid of elemKids) {
            const ks = kid.props?.style ?? {};
            if (String(ks.position ?? "").toLowerCase() === "absolute") continue;
            const kg = Number(ks.flexGrow ?? 0);
            const kw = Math.round(
              parsePx(ks.width ?? kid.props?.width, 0, {
                canvasW: width,
                canvasH: height,
                refSize: innerW,
              }),
            );
            if (kg > 0) growSum += kg;
            else if (kw > 0) fixedSum += kw;
          }
          const gaps = elemKids.length > 1 ? gapMain * (elemKids.length - 1) : 0;
          if (growSum > 0) {
            growKidW = Math.max(0, Math.floor((innerW - fixedSum - gaps) / growSum));
          }
        }
        for (const kid of elemKids) {
          const ks = kid.props?.style ?? {};
          const kg = Number(ks.flexGrow ?? 0);
          const kidParentW = growKidW > 0 && kg > 0 ? growKidW * kg : Math.max(0, innerW);
          if (growKidW > 0 && kg > 0 && !ks.maxWidth && !ks.width) {
            kid.props = { ...kid.props, maxWidth: kidParentW, style: { ...ks, maxWidth: kidParentW } };
          }
          queue.push({
            el: kid,
            inheritedColor: fgColor,
            inheritedFont:
              style.fontFamily && (isRuntime || fontNames.includes(style.fontFamily))
                ? style.fontFamily
                : item.inheritedFont,
            parentW: Math.max(0, kidParentW),
            parentH: Math.max(0, innerH),
            parentIsCol: !isRow,
          });
          nodes.push(null);
        }
      }
    }

    const effFgRgba = effFgRgbaOverride ?? props._pillFgRgba ?? parseColorRgba(fgColor);
    const effBgRgba = props._pillBgRgba ?? bgRgba;
    const effBorder = props._pillBorder ?? border;
    const effRadius =
      props._pillRadius ?? Math.max(0, Math.min(255, Math.round(parsePx(style.borderRadius, 0))));

    nodes[ni] = {
      kind,
      flags,
      xflags,
      maxLines: Math.max(0, Math.min(255, Number(props.maxLines ?? style.WebkitLineClamp ?? 0))),
      alignItems: parseAlign(style.alignItems),
      justifyContent: parseJustify(style.justifyContent),
      textAlign: parseAlign(style.textAlign ?? "left"),
      flexGrow: Math.max(0, Math.min(255, Math.round(Number(style.flexGrow ?? 0)))),
      slotIdx,
      firstChild,
      childCount,
      fontSlot,
      x: Math.round(parsePx(style.left ?? style.x ?? props.x, 0, ctxW)),
      y: Math.round(parsePx(style.top ?? style.y ?? props.y, 0, ctxH)),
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
    };
  }

  const header = new Uint8Array(32);
  const hdv = new DataView(header.buffer);
  hdv.setUint32(0, MANIFEST_MAGIC, true);
  hdv.setUint16(4, 2, true);
  hdv.setUint16(6, 0, true);
  hdv.setUint16(8, width, true);
  hdv.setUint16(10, height, true);
  hdv.setUint16(12, nodes.length, true);
  hdv.setUint16(14, slotNames.length, true);
  hdv.setUint16(16, 1, true);
  hdv.setUint16(18, bandHeight, true);
  hdv.setUint32(20, parseColorRgba(debugColor), true);
  hdv.setUint32(24, 32, true);
  hdv.setUint32(28, manifestFlags, true);

  const nodeBuf = new Uint8Array(nodes.length * NODE_STRIDE);
  const ndv = new DataView(nodeBuf.buffer);
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]!;
    const o = i * NODE_STRIDE;
    nodeBuf[o] = n.kind;
    nodeBuf[o + 1] = n.flags;
    nodeBuf[o + 2] = 0;
    nodeBuf[o + 3] = n.maxLines;
    nodeBuf[o + 4] = n.alignItems;
    nodeBuf[o + 5] = n.justifyContent;
    nodeBuf[o + 6] = n.textAlign;
    nodeBuf[o + 7] = n.flexGrow;
    ndv.setUint16(o + 8, n.slotIdx, true);
    ndv.setUint16(o + 10, n.firstChild, true);
    ndv.setUint16(o + 12, n.childCount, true);
    ndv.setUint16(o + 14, n.fontSlot, true);
    ndv.setInt16(o + 16, n.x, true);
    ndv.setInt16(o + 18, n.y, true);
    ndv.setInt16(o + 20, n.width, true);
    ndv.setInt16(o + 22, n.height, true);
    ndv.setInt16(o + 24, n.maxWidth, true);
    ndv.setInt16(o + 26, n.maxHeight, true);
    nodeBuf[o + 28] = n.padTop;
    nodeBuf[o + 29] = n.padRight;
    nodeBuf[o + 30] = n.padBottom;
    nodeBuf[o + 31] = n.padLeft;
    nodeBuf[o + 32] = n.gapMain;
    nodeBuf[o + 33] = n.gapCross;
    nodeBuf[o + 34] = n.borderWidth;
    nodeBuf[o + 35] = n.borderRadius;
    ndv.setUint32(o + 36, n.fgRgba >>> 0, true);
    ndv.setUint32(o + 40, n.bgRgba >>> 0, true);
    ndv.setUint32(o + 44, n.borderRgba >>> 0, true);
    nodeBuf[o + 48] = n.opacity;
    nodeBuf[o + 49] = n.altFont1;
    nodeBuf[o + 50] = n.altFont2;
    nodeBuf[o + 51] = n.spriteIdx;
    ndv.setInt16(o + 52, n.lsQ8, true);
    ndv.setInt16(o + 54, n.baseOff, true);
    ndv.setUint16(o + 56, n.staticStrOff, true);
    ndv.setUint16(o + 58, n.staticStrLen, true);
    ndv.setUint16(o + 60, NONE_U16, true);
    ndv.setUint16(o + 62, n.xflags, true);
  }

  const totalLen = header.length + nodeBuf.length + staticStrLen;
  const manifest = new Uint8Array(totalLen);
  manifest.set(header, 0);
  manifest.set(nodeBuf, header.length);
  let sp = header.length + nodeBuf.length;
  for (const s of staticStrings) {
    manifest.set(s, sp);
    sp += s.length;
  }

  return {
    manifest,
    fontSlotList,
    slotNames,
    slotKinds,
    nodeIndexByName,
    nodeCount: nodes.length,
  };
}

/**
 * Compile an arbitrary per-request HTML/CSS string directly into `BOGF` v2 IR + `BOGP` payload.
 * Runs in ~0.1–0.3 ms with zero Resvg / Yoga / Node built-in dependencies.
 */
export function compileHtmlToRuntimeIR(
  html: string,
  {
    meta,
    width = meta?.width ?? 1200,
    height = meta?.height ?? 630,
    bandHeight = meta?.bandHeight ?? 16,
    debugColor = "#38bdf8",
    solidBg = true,
    debug = false,
    values = {},
  }: CompileHtmlRuntimeOptions = {},
): CompileHtmlRuntimeResult {
  const { tree } = parseTemplateHtml(html);
  const spriteIndexByName = new Map<string, number>(Object.entries(meta?.sprites ?? {}));
  const inlineValues: Record<string, SlotValue> = { ...values };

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
  });

  // Encode only the dynamic slots referenced by the HTML (pill lists / inline RGBA images / sprites)
  const slots: Array<{ kind: number; bytes: Uint8Array | null }> = [];
  let totalPayload = PAYLOAD_HDR_SIZE;
  for (let i = 0; i < ir.slotNames.length; i++) {
    const name = ir.slotNames[i]!;
    const kindHint = ir.slotKinds[i];
    const raw = inlineValues[name];
    if (raw == null) {
      slots.push({ kind: PSLOT_TEXT, bytes: null });
      totalPayload += 5;
    } else if (kindHint === "image" && typeof raw === "object" && "data" in raw && raw.data) {
      const px = raw.data instanceof Uint8Array ? raw.data : new Uint8Array(raw.data);
      const buf = new Uint8Array(4 + px.length);
      const dv = new DataView(buf.buffer);
      dv.setUint16(0, raw.width, true);
      dv.setUint16(2, raw.height, true);
      buf.set(px, 4);
      slots.push({ kind: PSLOT_RGBA, bytes: buf });
      totalPayload += 5 + buf.length;
    } else if (kindHint === "image") {
      const idx = typeof raw === "number" ? raw : (spriteIndexByName.get(String(raw)) ?? NONE_U16);
      const buf = new Uint8Array(2);
      new DataView(buf.buffer).setUint16(0, idx, true);
      slots.push({ kind: PSLOT_SPRITE, bytes: buf });
      totalPayload += 5 + 2;
    } else if (Array.isArray(raw)) {
      const bytes = textEncoder.encode(raw.filter(Boolean).map(String).join(LIST_SEP));
      slots.push({ kind: PSLOT_LIST, bytes });
      totalPayload += 5 + bytes.length;
    } else {
      const bytes = textEncoder.encode(String(raw));
      slots.push({ kind: kindHint === "list" ? PSLOT_LIST : PSLOT_TEXT, bytes });
      totalPayload += 5 + bytes.length;
    }
  }

  const payload = new Uint8Array(totalPayload);
  const pdv = new DataView(payload.buffer);
  pdv.setUint32(0, PAYLOAD_MAGIC, true);
  payload[4] = debug ? PAYLOAD_DEBUG : 0;
  payload[5] = 0;
  pdv.setUint16(6, slots.length, true);
  pdv.setUint16(8, 0, true);
  pdv.setUint16(10, 0, true);
  let pos = PAYLOAD_HDR_SIZE;
  for (const s of slots) {
    payload[pos] = s.kind;
    const len = s.bytes ? s.bytes.length : 0;
    pdv.setUint32(pos + 1, len, true);
    if (len > 0 && s.bytes) payload.set(s.bytes, pos + 5);
    pos += 5 + len;
  }

  return {
    manifest: ir.manifest,
    payload,
    nodeCount: ir.nodeCount,
    slotCount: ir.slotNames.length,
    width,
    height,
  };
}
