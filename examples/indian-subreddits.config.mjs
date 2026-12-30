import fs from "node:fs";

const THEME = {
  page: "#f7f4ee",
  surface: "#fffdf9",
  ink: "#181615",
  muted: "#645e56",
  line: "#ded7ca",
  lineSoft: "#eae4d9",
  accent: "#c8431a",
  accentText: "#a93511",
  accentSoft: "#f5e6dc",
  onAccent: "#fffdf9",
};

const templateSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <defs>
    <radialGradient id="glow" cx="50%" cy="-10%" r="65%" gradientUnits="objectBoundingBox">
      <stop offset="0%" stop-color="#c8431a" stop-opacity="0.14"/>
      <stop offset="100%" stop-color="#f7f4ee" stop-opacity="0"/>
    </radialGradient>
    <filter id="cardShadow" x="-10%" y="-10%" width="120%" height="125%">
      <feDropShadow dx="0" dy="12" stdDeviation="16" flood-color="#181615" flood-opacity="0.06"/>
    </filter>
  </defs>
  <rect width="1200" height="630" fill="#f7f4ee"/>
  <rect width="1200" height="630" fill="url(#glow)"/>
  <rect x="60" y="46" width="1080" height="538" rx="16" ry="16"
        fill="#fffdf9" stroke="#ded7ca" stroke-width="1.5" filter="url(#cardShadow)"/>
  <rect x="108" y="86" width="44" height="44" rx="10" ry="10" fill="#c8431a"/>
  <text x="130" y="117" text-anchor="middle"
        font-family="Newsreader" font-size="24" font-weight="600" fill="#fffdf9">r/</text>
  <text x="166" y="117"
        font-family="Newsreader" font-size="26" font-weight="600" letter-spacing="-0.26" fill="#181615">Indian Subreddits</text>
  <line x1="108" y1="491" x2="1092" y2="491" stroke="#eae4d9" stroke-width="1.5"/>
</svg>`;

export default {
  width: 1200,
  height: 630,
  templateSvg,
  fonts: {
    newsreader: fs.readFileSync("assets/fonts/newsreader-latin-600-normal.woff"),
    jakarta: fs.readFileSync("assets/fonts/plus-jakarta-sans-latin-400-normal.woff"),
    mono: fs.readFileSync("assets/fonts/ibm-plex-mono-latin-500-normal.woff"),
  },
  fontSlots: {
    title60: { font: "newsreader", size: 60, weight: 600, lineHeight: 65, letterSpacing: -0.02 },
    title52: { font: "newsreader", size: 52, weight: 600, lineHeight: 56, letterSpacing: -0.02 },
    title44: { font: "newsreader", size: 44, weight: 600, lineHeight: 48, letterSpacing: -0.02 },
    desc25: { font: "jakarta", size: 25, weight: 400, lineHeight: 36, letterSpacing: 0.0 },
    mono15: { font: "mono", size: 15, weight: 500, lineHeight: 20, letterSpacing: 0.0 },
    mono16: { font: "mono", size: 16, weight: 500, lineHeight: 22, letterSpacing: 0.0 },
    mono17: { font: "mono", size: 17, weight: 500, lineHeight: 22, letterSpacing: 0.02 },
  },
  ramps: {
    inkOnSurface: { fg: THEME.ink, bg: THEME.surface },
    mutedOnSurface: { fg: THEME.muted, bg: THEME.surface },
    accentOnSurface: { fg: THEME.accentText, bg: THEME.surface },
    accentOnSoft: { fg: THEME.accentText, bg: THEME.accentSoft },
    inkOnPage: { fg: THEME.ink, bg: THEME.page },
    lineOnSurface: { fg: THEME.line, bg: THEME.surface },
    softOnSurface: { fg: THEME.accentSoft, bg: THEME.surface },
    pageOnSurface: { fg: THEME.page, bg: THEME.surface },
  },
  solids: {
    page: THEME.page,
    surface: THEME.surface,
    line: THEME.line,
    lineSoft: THEME.lineSoft,
    accent: THEME.accent,
    accentSoft: THEME.accentSoft,
    onAccent: THEME.onAccent,
  },
  debugRamp: "accentOnSurface",
  debugColor: "accent",
  groups: [
    { id: "middle", x: 108, yMin: 148, yMax: 478, align: "center" },
  ],
  slots: [
    {
      name: "eyebrow",
      kind: "pill",
      align: "right",
      uppercase: true,
      font: "mono15",
      ramp: "accentOnSoft",
      bg: "accentSoft",
      bgAaRamp: "softOnSurface",
      radius: 6,
      x: 1092,
      y: 108,
      height: 32,
      padX: 14,
      letterSpacingPx: 1.2,
      baselineOffset: 21,
    },
    {
      name: "subtitle",
      kind: "text",
      group: "middle",
      font: "mono17",
      ramp: "accentOnSurface",
      maxWidth: 984,
      maxLines: 1,
      gap: 14,
    },
    {
      name: "title",
      kind: "text",
      group: "middle",
      font: "title60",
      sizeSteps: [
        { font: "title52", minLength: 20 },
        { font: "title44", minLength: 30 },
      ],
      ramp: "inkOnSurface",
      maxWidth: 984,
      maxLines: 2,
      gap: 14,
    },
    {
      name: "description",
      kind: "text",
      group: "middle",
      font: "desc25",
      ramp: "mutedOnSurface",
      maxWidth: 984,
      maxLines: 3,
      gap: 0,
    },
    {
      name: "pills",
      kind: "pill-list",
      font: "mono15",
      ramp: "inkOnPage",
      bg: "page",
      bgAaRamp: "pageOnSurface",
      borderColor: "line",
      borderAaRamp: "lineOnSurface",
      radius: 6,
      x: 108,
      y: 522,
      maxWidth: 640,
      height: 30,
      padX: 12,
      gap: 10,
      baselineOffset: 20,
    },
    {
      name: "statLabel",
      kind: "text",
      align: "right",
      font: "mono16",
      ramp: "inkOnSurface",
      x: 892,
      y: 509,
      maxWidth: 280,
      maxLines: 1,
    },
    {
      name: "host",
      kind: "text",
      align: "right",
      font: "mono15",
      ramp: "mutedOnSurface",
      x: 1092,
      y: 511,
      maxWidth: 320,
      maxLines: 1,
    },
  ],
};
