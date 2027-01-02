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
  borderStyle?: string
  borderTop?: string
  borderRight?: string
  borderBottom?: string
  borderLeft?: string
  borderTopWidth?: number | string
  borderRightWidth?: number | string
  borderBottomWidth?: number | string
  borderLeftWidth?: number | string
  borderTopColor?: string
  borderRightColor?: string
  borderBottomColor?: string
  borderLeftColor?: string
  borderTopStyle?: string
  borderRightStyle?: string
  borderBottomStyle?: string
  borderLeftStyle?: string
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
  sprite?: string
  style?: StyleSpec
  maxLines?: number
  ellipsis?: boolean
  uppercase?: boolean
  hideIfEmpty?: boolean
  x?: number
  y?: number
  width?: number
  height?: number
  maxWidth?: number
  maxHeight?: number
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

export interface RgbaImageInput {
  width: number
  height: number
  data: Uint8Array | ArrayBuffer
}

export type SlotValue = string | RgbaImageInput | number | null | undefined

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
  spriteIndexByName?: Map<string, number>
  fontCatalog?: AtlasFontInfo[]
  solidBg?: boolean
  inlineValues?: Record<string, SlotValue> | null
  onWarning?: (message: string) => void
}

export interface CompileTreeResult {
  manifest: Uint8Array
  slotNames: string[]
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
  fontSize?: number
  rootFontSize?: number
}

export interface LinearGradient {
  angle: number
  c0: number
  c1: number
}

export interface BoxSides {
  top: number
  right: number
  bottom: number
  left: number
}

export type Padding = BoxSides
export type Margin = BoxSides
