import fs from "node:fs";

// Demonstrates workers-og-style HTML + inline CSS + embedded <svg> chrome compilation
const templateHtml = `
<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#0f172a"/>
      <stop offset="100%" stop-color="#1e293b"/>
    </linearGradient>
    <radialGradient id="orb" cx="85%" cy="15%" r="55%">
      <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.28"/>
      <stop offset="100%" stop-color="#0f172a" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="1200" height="630" fill="url(#bg)"/>
  <rect width="1200" height="630" fill="url(#orb)"/>
</svg>
<div style="display: flex; flex-direction: column; justify-content: space-between; width: 1200px; height: 630px; padding: 72px 84px;">
  <div style="display: flex; flex-direction: row; align-items: center; gap: 14px;">
    <div style="display: flex; padding: 8px 16px; background-color: #38bdf826; border: 1px solid #38bdf866; border-radius: 99px;">
      <slot name="badge" data-uppercase="true" style="font-family: mono; font-size: 16px; color: #7dd3fc; font-weight: 500;" />
    </div>
  </div>
  <div style="display: flex; flex-direction: column; gap: 18px; width: 1032px;">
    <slot name="title" data-max-lines="2" data-size-steps="56,46" data-ellipsis="true" style="font-family: newsreader; font-size: 68px; line-height: 1.1; color: #f8fafc; width: 1032px; max-width: 1032px;" />
    <slot name="subtitle" data-max-lines="2" style="font-family: jakarta; font-size: 28px; line-height: 1.4; color: #cbd5e1; width: 920px; max-width: 920px;" />
  </div>
  <div style="display: flex; flex-direction: row; justify-content: space-between; align-items: center; width: 1032px;">
    <pill-list name="tags" data-baseline-offset="21" style="display: flex; flex-wrap: wrap; max-width: 720px; gap: 10px; height: 32px;" data-pill-style="font-family: mono; font-size: 15px; color: #e2e8f0; background-color: #334155; border: 1px solid #475569; border-radius: 6px; padding: 0 12px;" />
    <slot name="author" style="font-family: mono; font-size: 18px; color: #94a3b8;" />
  </div>
</div>
`;

const fallbackFonts = [];
const dejavuPath = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf";
if (fs.existsSync(dejavuPath)) {
  fallbackFonts.push(fs.readFileSync(dejavuPath));
}

export default {
  width: 1200,
  height: 630,
  bandHeight: 16,
  filterMode: "none",
  alphaBits: 8,
  backgroundColor: "#0f172a",
  templateHtml,
  fonts: {
    newsreader: fs.readFileSync("assets/fonts/newsreader-latin-600-normal.woff"),
    jakarta: fs.readFileSync("assets/fonts/plus-jakarta-sans-latin-400-normal.woff"),
    mono: fs.readFileSync("assets/fonts/ibm-plex-mono-latin-500-normal.woff"),
  },
  fallbackFonts,
};
