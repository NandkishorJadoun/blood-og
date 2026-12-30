import { defineConfig } from "cf/config";

export default defineConfig({
	worker: {
		name: "blood-og-bench",
		compatibilityDate: "2026-01-01",
		entrypoint: "worker/index.js",
		observability: {
			enabled: true,
		},
	},
});
