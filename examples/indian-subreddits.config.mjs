import fs from "node:fs";
import { Box, Text, PillList, Image } from "../packages/cf-og/dist/build.js";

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

// Static chrome: radial glow, card surface with drop shadow, brand logo & divider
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

const fallbackFonts = [];
const dejavuPath = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf";
if (fs.existsSync(dejavuPath)) {
  fallbackFonts.push(fs.readFileSync(dejavuPath));
}

// Declarative Mini-Flex IR tree (workers-og style flexbox, zero manual pixel coordinates for content!)
const tree = Box(
  {
    name: "root",
    style: {
      position: "relative",
      width: 1200,
      height: 630,
      flexDirection: "column",
    },
  },
  // Header right eyebrow pill (badge icon + dynamic pill text)
  Box(
    {
      name: "headerRight",
      style: {
        position: "absolute",
        left: 650,
        top: 90,
        width: 442,
        height: 36,
        flexDirection: "row",
        justifyContent: "flex-end",
        alignItems: "center",
        gap: 10,
      },
    },
    Image({
      name: "badge",
      slot: "badge",
      sprite: "verified",
      style: { width: 24, height: 24, borderRadius: 12 },
    }),
    Box(
      {
        name: "eyebrowBox",
        style: {
          flexDirection: "row",
          alignItems: "center",
          height: 32,
          paddingX: 14,
          backgroundColor: THEME.accentSoft,
          borderRadius: 6,
        },
      },
      Text({
        name: "eyebrow",
        slot: "eyebrow",
        font: "mono15",
        uppercase: true,
        maxLines: 1,
        letterSpacingPx: 1.2,
        style: { color: THEME.accentText },
      }),
    ),
  ),
  // Middle vertically auto-centered flex column
  Box(
    {
      name: "middle",
      style: {
        position: "absolute",
        left: 108,
        top: 152,
        width: 984,
        height: 320,
        flexDirection: "column",
        justifyContent: "center",
        alignItems: "start",
        gap: 14,
      },
    },
    // Optional avatar + subtitle row
    Box(
      {
        name: "subRow",
        style: {
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
        },
      },
      Image({
        name: "avatar",
        slot: "avatar",
        hideIfEmpty: true,
        style: { width: 32, height: 32, borderRadius: 16 },
      }),
      Text({
        name: "subtitle",
        slot: "subtitle",
        font: "mono17",
        maxLines: 1,
        hideIfEmpty: true,
        style: { color: THEME.accentText, maxWidth: 940 },
      }),
    ),
    // Dynamic title with width-measured font-size stepping + ellipsis truncation
    Text({
      name: "title",
      slot: "title",
      font: "title60",
      sizeSteps: ["title52", "title44"],
      maxLines: 2,
      ellipsis: true,
      style: { color: THEME.ink, width: 984, maxWidth: 984 },
    }),
    // Multi-line wrapping description supporting explicit \n and Unicode
    Text({
      name: "description",
      slot: "description",
      font: "desc25",
      maxLines: 3,
      ellipsis: true,
      style: { color: THEME.muted, width: 984, maxWidth: 984 },
    }),
  ),
  // Footer row: wrapping tag pill list on left, stats + host on right
  Box(
    {
      name: "footer",
      style: {
        position: "absolute",
        left: 108,
        top: 500,
        width: 984,
        height: 76,
        flexDirection: "row",
        justifyContent: "space-between",
        alignItems: "center",
        gap: 20,
      },
    },
    PillList({
      name: "pills",
      slot: "pills",
      font: "mono15",
      baselineOffset: 20,
      style: {
        flexWrap: "wrap",
        maxWidth: 590,
        gap: 10,
        rowGap: 8,
        height: 30,
      },
      pillStyle: {
        color: THEME.ink,
        backgroundColor: THEME.page,
        borderWidth: 1,
        borderColor: THEME.line,
        borderRadius: 6,
        paddingX: 12,
      },
    }),
    Box(
      {
        name: "footerMeta",
        style: {
          flexDirection: "row",
          alignItems: "center",
          gap: 18,
        },
      },
      Text({
        name: "statLabel",
        slot: "statLabel",
        font: "mono16",
        maxLines: 1,
        style: { color: THEME.ink },
      }),
      Text({
        name: "host",
        slot: "host",
        font: "mono15",
        maxLines: 1,
        style: { color: THEME.muted },
      }),
    ),
  ),
);

export default {
  width: 1200,
  height: 630,
  bandHeight: 16,
  filterMode: "none",
  alphaBits: 8,
  backgroundColor: THEME.page,
  debugColor: "#c8431a",
  templateSvg,
  tree,
  fonts: {
    newsreader: fs.readFileSync("assets/fonts/newsreader-latin-600-normal.woff"),
    jakarta: fs.readFileSync("assets/fonts/plus-jakarta-sans-latin-400-normal.woff"),
    mono: fs.readFileSync("assets/fonts/ibm-plex-mono-latin-500-normal.woff"),
  },
  fallbackFonts,
  fontSlots: {
    title60: { font: "newsreader", size: 60, weight: 600, lineHeight: 66, letterSpacing: -0.02 },
    title52: { font: "newsreader", size: 52, weight: 600, lineHeight: 58, letterSpacing: -0.02 },
    title44: { font: "newsreader", size: 44, weight: 600, lineHeight: 50, letterSpacing: -0.02 },
    desc25: { font: "jakarta", size: 25, weight: 400, lineHeight: 36, letterSpacing: 0.0 },
    mono15: { font: "mono", size: 15, weight: 500, lineHeight: 20, letterSpacing: 0.0 },
    mono16: { font: "mono", size: 16, weight: 500, lineHeight: 22, letterSpacing: 0.0 },
    mono17: { font: "mono", size: 17, weight: 500, lineHeight: 22, letterSpacing: 0.02 },
  },
  sprites: {
    verified: { svg: VERIFIED_SVG, width: 24 },
    spark: { svg: SPARK_SVG, width: 24 },
  },
};
