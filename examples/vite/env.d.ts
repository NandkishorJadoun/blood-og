declare module "virtual:cf-og" {
  import type {
    CompiledTemplate,
    CompiledTemplateMeta,
    HtmlImageResponseOptions,
    HtmlOgRenderer,
    ImageResponse as BaseImageResponse,
    OgRenderer,
  } from "cf-og";

  export const wasm: WebAssembly.Module;
  export const atlas: Uint8Array;
  export const meta: Partial<CompiledTemplateMeta>;
  export const renderer: HtmlOgRenderer;

  export class ImageResponse extends BaseImageResponse {
    constructor(html: string, options?: HtmlImageResponseOptions);
  }

  // Available when using `config` or `template` mode in cfOg(...)
  export const template: Uint8Array;
  export const manifest: Uint8Array;
  export const compiled: CompiledTemplate;
  export const templateRenderer: OgRenderer;
}
