import { cloudflare } from "@cloudflare/vite-plugin";
import { cfOg } from "cf-og/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [
    cfOg({
      fonts: {
        newsreader: "../../assets/fonts/newsreader-latin-600-normal.woff",
        jakarta: "../../assets/fonts/plus-jakarta-sans-latin-400-normal.woff",
        mono: "../../assets/fonts/ibm-plex-mono-latin-500-normal.woff",
      },
      // Uncomment and supply your own SVG file (or raw SVG string) for the <6ms fast path:
      // background: "<svg ...>...</svg>",
    }),
    cloudflare(),
  ],
});
