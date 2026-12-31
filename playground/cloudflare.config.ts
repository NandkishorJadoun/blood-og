import { defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "cf-og-bench",
    compatibilityDate: "2026-01-01",
    entrypoint: "src/index.js",
    observability: {
      enabled: true,
    },
  },
});
