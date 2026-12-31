import template from "./template.bin";
import atlas from "./atlas.bin";
import manifest from "./manifest.bin";
import meta from "./meta.json";

export function bindWasm(wasm) {
  return { wasm, template, atlas, manifest, meta };
}
