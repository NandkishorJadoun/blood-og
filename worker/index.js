import wasm from "../dist/blood_og.wasm";
import { bindWasm } from "../assets/out/index.js";
import { ImageResponse } from "../src-js/index.js";

const compiled = bindWasm(wasm);

export default {
  async fetch(request) {
    const sp = new URL(request.url).searchParams;
    const pills = [sp.get("p0"), sp.get("p1"), sp.get("p2")].filter(Boolean);
    const hasCustomPills = sp.has("p0") || sp.has("p1") || sp.has("p2");

    return new ImageResponse(
      compiled,
      {
        eyebrow: sp.get("eyebrow") ?? "COMMUNITY DOSSIER",
        subtitle: sp.get("subtitle") ?? "Bangalore",
        title: sp.get("title") ?? "r/bangalore",
        description:
          sp.get("desc") ??
          "News, city questions, local recommendations, and daily discussion from Bengaluru residents across tech, traffic, food, and events.",
        pills: hasCustomPills ? pills : ["Karnataka", "City", "English"],
        statLabel: sp.get("stat") ?? "820K members",
        host: sp.get("host") ?? "indiansubreddits.com",
      },
      {
        debug: sp.get("debug") === "1",
        timingHeaders: true,
        headers: {
          "cache-control": "no-store",
        },
      },
    );
  },
};
