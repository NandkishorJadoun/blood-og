import template from "./template.bin";
import palette from "./palette.bin";
import atlas from "./atlas.bin";
import manifest from "./manifest.bin";
import meta from "./meta.json";

export function bindWasm(wasm) {
  return { wasm, template, palette, atlas, manifest, meta };
}
