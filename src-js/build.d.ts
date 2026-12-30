import type { CompiledTemplateMeta } from "./index.js";

export interface LoadGoogleFontOptions {
  family: string;
  weight?: number;
  text?: string;
  cacheDir?: string;
}

export interface FontSlotSpec {
  font: string;
  size: number;
  weight?: number;
  lineHeight: number;
  letterSpacing?: number;
}

export interface PaletteRampSpec {
  fg: string | [number, number, number];
  bg: string | [number, number, number];
}

export interface GroupSpec {
  id: string;
  x: number;
  yMin: number;
  yMax: number;
  align?: "top" | "center";
}

export interface SizeStepSpec {
  font: string;
  minLength: number;
}

export interface SlotSpec {
  name: string;
  kind: "text" | "pill" | "pill-list" | "rect";
  group?: string;
  align?: "left" | "center" | "right";
  uppercase?: boolean;
  hideIfEmpty?: boolean;
  font?: string;
  sizeSteps?: SizeStepSpec[];
  ramp?: string;
  bg?: string;
  bgAaRamp?: string;
  borderColor?: string;
  borderAaRamp?: string;
  radius?: number;
  x?: number;
  y?: number;
  width?: number;
  maxWidth?: number;
  height?: number;
  padX?: number;
  gap?: number;
  maxLines?: number;
  letterSpacingPx?: number;
  baselineOffset?: number;
}

export interface TemplateSpec {
  width: number;
  height: number;
  templateSvg: string;
  fonts: Record<string, Uint8Array | ArrayBuffer>;
  fontSlots: Record<string, FontSlotSpec>;
  ramps: Record<string, PaletteRampSpec>;
  solids: Record<string, string | [number, number, number]>;
  debugRamp?: string;
  debugColor?: string;
  groups?: GroupSpec[];
  slots: SlotSpec[];
  codepoints?: number[];
}

export interface CompiledAssets {
  template: Uint8Array;
  palette: Uint8Array;
  atlas: Uint8Array;
  manifest: Uint8Array;
  meta: CompiledTemplateMeta;
  writeTo(outDir: string): void;
}

export function loadGoogleFont(options: LoadGoogleFontOptions): Promise<Buffer>;
export function woffToSfnt(input: Uint8Array | ArrayBuffer): Buffer;
export function compileTemplate(spec: TemplateSpec): Promise<CompiledAssets>;
