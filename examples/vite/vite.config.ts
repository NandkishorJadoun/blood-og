import { cfOg } from "cf-og/vite";

export default {
  plugins: [
    cfOg({
      fonts: {
        newsreader: "../../assets/fonts/newsreader-latin-600-normal.woff",
        jakarta: "../../assets/fonts/plus-jakarta-sans-latin-400-normal.woff",
        mono: "../../assets/fonts/ibm-plex-mono-latin-500-normal.woff",
      },
      // Uncomment to pre-rasterize & pre-deflate a static SVG background for the <6ms fast path:
      // background: "./og-bg.svg",
    }),
  ],
};
