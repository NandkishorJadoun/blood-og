import type { CompiledTemplate, NodeStyleOverride } from "blood-og";
export interface CardValues {
  "badge"?: string | { width: number; height: number; data: Uint8Array } | null;
  "title"?: string | null;
  "description"?: string | null;
  "pills"?: string[] | string | null;
  "eyebrow"?: string | null;
  "avatar"?: string | { width: number; height: number; data: Uint8Array } | null;
  "subtitle"?: string | null;
  "statLabel"?: string | null;
  "host"?: string | null;
}
export type CardNodeName = "root" | "headerRight" | "middle" | "footer" | "badge" | "eyebrowBox" | "subRow" | "title" | "description" | "pills" | "footerMeta" | "eyebrow" | "avatar" | "subtitle" | "statLabel" | "host";
export type CardStyles = Partial<Record<CardNodeName, NodeStyleOverride>>;
export function bindWasm(wasm: WebAssembly.Module): CompiledTemplate;
