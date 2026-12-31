export interface AtlasFontInfo {
  font: string;
  size: number;
  weight?: number;
  lineHeight: number;
  letterSpacing?: number;
}

export interface CompiledTemplateMeta {
  version: number;
  colorMode: "rgb";
  width: number;
  height: number;
  bandHeight: number;
  bandCount: number;
  filterMode: "none" | "sub";
  nodeCount: number;
  slots: string[];
  slotKinds: Array<"text" | "list" | "image">;
  nodes: Record<string, number>;
  sprites: Record<string, number>;
  fontSlots: number;
  fonts?: AtlasFontInfo[];
  templateDeflateBytes: number;
}

export interface CompiledTemplate {
  wasm: WebAssembly.Module;
  template: Uint8Array | ArrayBuffer;
  atlas: Uint8Array | ArrayBuffer;
  manifest: Uint8Array | ArrayBuffer;
  meta: CompiledTemplateMeta;
}

export interface RgbaImageInput {
  width: number;
  height: number;
  data: Uint8Array | ArrayBuffer;
}

export type SlotValue = string | string[] | RgbaImageInput | number | null | undefined;

export interface NodeStyleOverride {
  visible?: boolean;
  color?: string | number | [number, number, number, number?];
  backgroundColor?: string | number | [number, number, number, number?];
  borderColor?: string | number | [number, number, number, number?];
  opacity?: number;
  sprite?: string | number;
}

export type CardStylesMap = Record<string, NodeStyleOverride>;

export interface RenderResult {
  png: Uint8Array;
  cold: boolean;
}

export interface HtmlRenderResult extends RenderResult {
  nodeCount: number;
  irBytes: number;
}

export interface RendererOptions {
  maxPayloadBytes?: number;
}

export interface HtmlRendererConfig {
  wasm: WebAssembly.Module;
  atlas: Uint8Array | ArrayBuffer;
  template?: Uint8Array | ArrayBuffer | null;
  meta: Partial<CompiledTemplateMeta> & {
    fonts?: AtlasFontInfo[];
    sprites?: Record<string, number>;
  };
  maxWidth?: number;
  maxHeight?: number;
  bandHeight?: number;
  maxNodes?: number;
  maxSlots?: number;
  maxManifestBytes?: number;
  maxPayloadBytes?: number;
}

export interface RenderOptions {
  debug?: boolean;
  styles?: CardStylesMap;
}

export interface HtmlRenderOptions {
  width?: number;
  height?: number;
  debug?: boolean;
  debugColor?: string;
  values?: Record<string, SlotValue>;
  useTemplate?: boolean;
}

export interface OgRenderer {
  memoryBytes(): number;
  render(
    values?: Record<string, SlotValue> & { styles?: CardStylesMap },
    options?: RenderOptions,
  ): RenderResult;
}

export interface HtmlOgRenderer {
  memoryBytes(): number;
  render(html: string, options?: HtmlRenderOptions): HtmlRenderResult;
}

export interface ImageResponseOptions {
  status?: number;
  statusText?: string;
  headers?: HeadersInit;
  debug?: boolean;
  styles?: CardStylesMap;
  renderer?: OgRenderer;
  timingHeaders?: boolean;
}

export interface HtmlImageResponseOptions {
  status?: number;
  statusText?: string;
  headers?: HeadersInit;
  width?: number;
  height?: number;
  debug?: boolean;
  debugColor?: string;
  values?: Record<string, SlotValue>;
  useTemplate?: boolean;
  renderer?: HtmlOgRenderer;
  compiled?: CompiledTemplate;
  wasm?: WebAssembly.Module;
  atlas?: Uint8Array | ArrayBuffer;
  meta?: HtmlRendererConfig["meta"];
  maxWidth?: number;
  maxHeight?: number;
  timingHeaders?: boolean;
}

export function compileHtmlToRuntimeIR(
  html: string,
  options?: {
    meta?: HtmlRendererConfig["meta"];
    width?: number;
    height?: number;
    bandHeight?: number;
    debugColor?: string;
    solidBg?: boolean;
    debug?: boolean;
    values?: Record<string, SlotValue>;
  },
): {
  manifest: Uint8Array;
  payload: Uint8Array;
  nodeCount: number;
  slotCount: number;
  width: number;
  height: number;
};

export function createRenderer(
  compiled: CompiledTemplate,
  options?: RendererOptions,
): OgRenderer;

export function createHtmlRenderer(config: HtmlRendererConfig): HtmlOgRenderer;

export class ImageResponse extends Response {
  constructor(
    compiled: CompiledTemplate,
    values?: Record<string, SlotValue> & { styles?: CardStylesMap },
    options?: ImageResponseOptions,
  );
  constructor(html: string, options?: HtmlImageResponseOptions);
}
