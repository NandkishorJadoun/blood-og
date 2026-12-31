declare module "virtual:cf-og" {
  import type {
    CompiledTemplateMeta,
    HtmlImageResponseOptions,
    HtmlOgRenderer,
    ImageResponse as BaseImageResponse,
  } from "cf-og";

  export const wasm: WebAssembly.Module;
  export const atlas: Uint8Array;
  export const meta: Partial<CompiledTemplateMeta>;
  export const renderer: HtmlOgRenderer;

  // Present when using `background` in `cfOg(...)`
  export const template: Uint8Array;

  export class ImageResponse extends BaseImageResponse {
    constructor(html: string, options?: HtmlImageResponseOptions);
  }
}
