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

export interface RendererOptions {
  maxPayloadBytes?: number;
}

export interface RenderOptions {
  debug?: boolean;
  styles?: CardStylesMap;
}

export interface OgRenderer {
  memoryBytes(): number;
  render(
    values?: Record<string, SlotValue> & { styles?: CardStylesMap },
    options?: RenderOptions,
  ): RenderResult;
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

export function createRenderer(
  compiled: CompiledTemplate,
  options?: RendererOptions,
): OgRenderer;

export class ImageResponse extends Response {
  constructor(
    compiled: CompiledTemplate,
    values?: Record<string, SlotValue> & { styles?: CardStylesMap },
    options?: ImageResponseOptions,
  );
}
