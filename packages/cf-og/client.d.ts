declare module 'virtual:cf-og' {
  import type {
    ImageResponse as BaseImageResponse,
    CompiledTemplateMeta,
    HtmlImageResponseOptions,
    HtmlOgRenderer,
    OgInput,
  } from 'cf-og'

  export const wasm: WebAssembly.Module
  export const atlas: Uint8Array
  export const meta: Partial<CompiledTemplateMeta>
  export const renderer: HtmlOgRenderer

  // Present when using `background` in `cfOg(...)`
  export const template: Uint8Array

  /** Render an HTML string or JSX element to a PNG Response. */
  export class ImageResponse extends BaseImageResponse {
    constructor(input: OgInput, options?: HtmlImageResponseOptions)
  }
}
