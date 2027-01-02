declare module 'virtual:cf-og' {
  import type {
    ImageResponse as BaseImageResponse,
    CfOgMeta,
    HtmlImageResponseOptions,
    HtmlOgRenderer,
    OgInput,
  } from 'cf-og'

  export const wasm: WebAssembly.Module
  export const atlas: Uint8Array
  export const meta: CfOgMeta
  export const renderer: HtmlOgRenderer

  // Present when using `background` in `cfOg(...)`; otherwise `undefined`.
  export const template: Uint8Array | undefined

  /** Render an HTML string or JSX element to a PNG Response. */
  export class ImageResponse extends BaseImageResponse {
    constructor(input: OgInput, options?: HtmlImageResponseOptions)
  }
}
