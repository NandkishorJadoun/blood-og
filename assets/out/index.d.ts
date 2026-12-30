import type { CompiledTemplate } from "blood-og";
export interface CardValues {
  "eyebrow"?: string | string[] | null;
  "subtitle"?: string | string[] | null;
  "title"?: string | string[] | null;
  "description"?: string | string[] | null;
  "pills"?: string | string[] | null;
  "statLabel"?: string | string[] | null;
  "host"?: string | string[] | null;
}
export function bindWasm(wasm: WebAssembly.Module): CompiledTemplate;
