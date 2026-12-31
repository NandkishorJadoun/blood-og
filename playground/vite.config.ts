import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cloudflare } from "@cloudflare/vite-plugin";
import { cfOg } from "cf-og/vite";
import { defineConfig } from "vite";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fontsDir = path.resolve(__dirname, "../assets/fonts");

const THEME = {
  page: "#f7f4ee",
  ink: "#181615",
  muted: "#645e56",
  line: "#ded7ca",
  accentText: "#a93511",
  accentSoft: "#f5e6dc",
};

const templateSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <defs>
    <radialGradient id="glow" cx="50%" cy="-10%" r="65%" gradientUnits="objectBoundingBox">
      <stop offset="0%" stop-color="#c8431a" stop-opacity="0.16"/>
      <stop offset="100%" stop-color="#f7f4ee" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="accentBar" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#c8431a"/>
      <stop offset="100%" stop-color="#e87e3a"/>
    </linearGradient>
    <filter id="cardShadow" x="-10%" y="-10%" width="120%" height="125%">
      <feDropShadow dx="0" dy="12" stdDeviation="16" flood-color="#181615" flood-opacity="0.06"/>
    </filter>
  </defs>
  <rect width="1200" height="630" fill="#f7f4ee"/>
  <rect width="1200" height="630" fill="url(#glow)"/>
  <rect x="60" y="46" width="1080" height="538" rx="16" ry="16"
        fill="#fffdf9" stroke="#ded7ca" stroke-width="1.5" filter="url(#cardShadow)"/>
  <rect x="60" y="46" width="1080" height="6" rx="3" fill="url(#accentBar)"/>
  <rect x="108" y="86" width="44" height="44" rx="10" ry="10" fill="#c8431a"/>
  <text x="130" y="117" text-anchor="middle"
        font-family="Newsreader" font-size="24" font-weight="600" fill="#fffdf9">r/</text>
  <text x="166" y="117"
        font-family="Newsreader" font-size="26" font-weight="600" letter-spacing="-0.26" fill="#181615">Indian Subreddits</text>
  <line x1="108" y1="491" x2="1092" y2="491" stroke="#eae4d9" stroke-width="1.5"/>
</svg>`;

const VERIFIED_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">
  <circle cx="12" cy="12" r="11" fill="#c8431a"/>
  <path d="M7 12.5l3.2 3.2L17 9" fill="none" stroke="#fffdf9" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

const SPARK_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">
  <path d="M12 2l2.6 6.4L21 11l-6.4 2.6L12 20l-2.6-6.4L3 11l6.4-2.6z" fill="#2563eb"/>
</svg>`;

const fallbackFonts: Buffer[] = [];
const dejavuPath = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf";
if (fs.existsSync(dejavuPath)) fallbackFonts.push(fs.readFileSync(dejavuPath));

export default defineConfig({
  plugins: [
    cfOg({
      maxWidth: 1200,
      maxHeight: 630,
      template: {
        width: 1200,
        height: 630,
        bandHeight: 16,
        filterMode: "none",
        alphaBits: 8,
        backgroundColor: THEME.page,
        debugColor: "#c8431a",
        templateSvg,
        templateHtml: `
<div name="root" style="position: relative; width: 1200px; height: 630px; flex-direction: column;">
  <div name="headerRight" style="position: absolute; left: 650px; top: 90px; width: 442px; height: 36px; flex-direction: row; justify-content: flex-end; align-items: center; gap: 10px;">
    <img name="badge" data-slot="badge" data-sprite="verified" style="width: 24px; height: 24px; border-radius: 12px;" />
    <div name="eyebrowBox" style="flex-direction: row; align-items: center; height: 32px; padding: 0 14px; background-color: ${THEME.accentSoft}; border-radius: 6px;">
      <slot name="eyebrow" data-slot="eyebrow" font="mono15" data-uppercase="true" data-max-lines="1" style="color: ${THEME.accentText};" />
    </div>
  </div>
  <div name="middle" style="position: absolute; left: 108px; top: 152px; width: 984px; height: 320px; flex-direction: column; justify-content: center; align-items: start; gap: 14px;">
    <div name="subRow" style="flex-direction: row; align-items: center; gap: 12px;">
      <img name="avatar" data-slot="avatar" data-hide-if-empty="true" style="width: 32px; height: 32px; border-radius: 16px;" />
      <slot name="subtitle" data-slot="subtitle" font="mono17" data-max-lines="1" data-hide-if-empty="true" style="color: ${THEME.accentText}; max-width: 940px;" />
    </div>
    <slot name="title" data-slot="title" font="title60" data-size-steps="52,44" data-max-lines="2" data-ellipsis="true" style="color: ${THEME.ink}; width: 984px; max-width: 984px;" />
    <slot name="description" data-slot="description" font="desc25" data-max-lines="3" data-ellipsis="true" style="color: ${THEME.muted}; width: 984px; max-width: 984px;" />
  </div>
  <div name="footer" style="position: absolute; left: 108px; top: 500px; width: 984px; height: 76px; flex-direction: row; justify-content: space-between; align-items: center; gap: 20px;">
    <pill-list name="pills" data-slot="pills" font="mono15" data-baseline-offset="20" style="flex-wrap: wrap; max-width: 590px; gap: 10px; row-gap: 8px; height: 30px;" data-pill-style="color: ${THEME.ink}; background-color: ${THEME.page}; border: 1px solid ${THEME.line}; border-radius: 6px; padding: 0 12px;" />
    <div name="footerMeta" style="flex-direction: row; align-items: center; gap: 18px;">
      <slot name="statLabel" data-slot="statLabel" font="mono16" data-max-lines="1" style="color: ${THEME.ink};" />
      <slot name="host" data-slot="host" font="mono15" data-max-lines="1" style="color: ${THEME.muted};" />
    </div>
  </div>
</div>`,
        fonts: {
          newsreader: fs.readFileSync(path.join(fontsDir, "newsreader-latin-600-normal.woff")),
          jakarta: fs.readFileSync(path.join(fontsDir, "plus-jakarta-sans-latin-400-normal.woff")),
          mono: fs.readFileSync(path.join(fontsDir, "ibm-plex-mono-latin-500-normal.woff")),
        },
        fallbackFonts,
        fontSlots: {
          title60: { font: "newsreader", size: 60, weight: 600, lineHeight: 66, letterSpacing: -0.02 },
          desc25: { font: "jakarta", size: 25, weight: 400, lineHeight: 36, letterSpacing: 0 },
          mono15: { font: "mono", size: 15, weight: 500, lineHeight: 20, letterSpacing: 0 },
          mono16: { font: "mono", size: 16, weight: 500, lineHeight: 22, letterSpacing: 0 },
          mono17: { font: "mono", size: 17, weight: 500, lineHeight: 22, letterSpacing: 0.02 },
        },
        sprites: {
          verified: { svg: VERIFIED_SVG, width: 24 },
          spark: { svg: SPARK_SVG, width: 24 },
        },
      },
    }),
    cloudflare(),
  ],
});
