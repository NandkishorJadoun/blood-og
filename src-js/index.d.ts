export interface CompiledTemplateMeta {
  width: number;
  height: number;
  slots: string[];
}

export interface CompiledTemplate {
  wasm: WebAssembly.Module;
  template: Uint8Array | ArrayBuffer;
  palette: Uint8Array | ArrayBuffer;
  atlas: Uint8Array | ArrayBuffer;
  manifest: Uint8Array | ArrayBuffer;
  meta: CompiledTemplateMeta;
}

export interface RenderResult {
  png: Uint8Array;
  cold: boolean;
}

export interface OgRenderer {
  memoryBytes(): number;
  render(
    values: Record<string, string | string[] | null | undefined>,
    options?: { debug?: boolean },
  ): RenderResult;
}

export interface ImageResponseOptions {
  status?: number;
  statusText?: string;
  headers?: HeadersInit;
  debug?: boolean;
  renderer?: OgRenderer;
  timingHeaders?: boolean;
}

export function createRenderer(compiled: CompiledTemplate): OgRenderer;

export class ImageResponse extends Response {
  constructor(
    compiled: CompiledTemplate,
    values?: Record<string, string | string[] | null | undefined>,
    options?: ImageResponseOptions,
  );
}
