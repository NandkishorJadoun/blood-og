import type { CompiledTemplateMeta } from "./index.js";

export interface LoadGoogleFontOptions {
  family: string;
  weight?: number;
  text?: string;
  cacheDir?: string;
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
  paddingY?: number | string;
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
}

export interface ElementProps {
  name?: string;
  id?: string;
  slot?: string;
  font?: string;
  fontSlot?: string;
  sprite?: string;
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
  [key: string]: unknown;
}

export interface ElementNode {
  type: string;
  props: ElementProps;
  children: Array<ElementNode | string>;
}

export type SpriteInput =
  | string
  | { svg: string; width?: number }
  | { width: number; height: number; data: Uint8Array | ArrayBuffer };

export interface TemplateSpec {
  width?: number;
  height?: number;
  bandHeight?: number;
  filterMode?: "none" | "sub";
  alphaBits?: 4 | 8;
  backgroundColor?: string;
  debugColor?: string;
  templateSvg?: string;
  templateHtml?: string;
  tree?: ElementNode;
  fonts: Record<string, Uint8Array | ArrayBuffer>;
  fallbackFonts?: Array<Uint8Array | ArrayBuffer>;
  fontSlots?: Record<string, FontSlotSpec>;
  sprites?: Record<string, SpriteInput>;
  codepoints?: number[];
}

export interface CompiledAssets {
  template: Uint8Array;
  atlas: Uint8Array;
  manifest: Uint8Array;
  meta: CompiledTemplateMeta;
  writeTo(outDir: string): void;
}

export const DEFAULT_CODEPOINTS: number[];

export function loadGoogleFont(options: LoadGoogleFontOptions): Promise<Buffer>;
export function woffToSfnt(input: Uint8Array | ArrayBuffer): Buffer;
export function parseSfntMetrics(sfnt: Buffer): {
  unitsPerEm: number;
  ascender: number;
  descender: number;
  hasGlyph(cp: number): boolean;
  advanceUnits(cp: number): number;
};
export function parseColorRgba(input: string | number[] | null | undefined): number;
export function parseInlineStyle(styleStr: string): StyleSpec;
export function parseTemplateHtml(html: string): { tree: ElementNode; staticSvgs: string[] };
export function h(
  type: string,
  props?: ElementProps,
  ...children: Array<ElementNode | string | null | undefined | false | Array<ElementNode | string>>
): ElementNode;
export function Box(props?: ElementProps, ...children: Array<ElementNode | string | null | undefined | false>): ElementNode;
export function Text(props?: ElementProps, ...children: Array<ElementNode | string | null | undefined | false>): ElementNode;
export function PillList(props?: ElementProps): ElementNode;
export function Image(props?: ElementProps): ElementNode;
export function Slot(props?: ElementProps): ElementNode;
export function compileTemplate(spec: TemplateSpec): Promise<CompiledAssets>;
export function buildFontAtlas(spec: {
  fonts: Record<string, Uint8Array | ArrayBuffer>;
  fallbackFonts?: Array<Uint8Array | ArrayBuffer>;
  fontSlots: Record<string, FontSlotSpec>;
  sprites?: Record<string, SpriteInput>;
  codepoints?: number[];
  alphaBits?: 4 | 8;
  bandHeight?: number;
}): Promise<{ atlas: Uint8Array; meta: Partial<CompiledTemplateMeta> }>;
