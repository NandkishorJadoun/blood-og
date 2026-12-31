import wasm from "../dist/blood_og.wasm";
import { bindWasm } from "../assets/out/index.js";
import { ImageResponse } from "../src-js/index.js";

const compiled = bindWasm(wasm);

export default {
  async fetch(request) {
    const sp = new URL(request.url).searchParams;
    const pills = [sp.get("p0"), sp.get("p1"), sp.get("p2"), sp.get("p3")].filter(Boolean);
    const hasCustomPills = sp.has("p0") || sp.has("p1") || sp.has("p2") || sp.has("p3");
    const accent = sp.get("accent");

    const styles = accent
      ? {
          eyebrow: { color: accent },
          eyebrowBox: { borderColor: accent },
        }
      : undefined;

    return new ImageResponse(
      compiled,
      {
        eyebrow: sp.get("eyebrow") ?? "COMMUNITY DOSSIER",
        subtitle: sp.get("subtitle") ?? "Bangalore · Karnataka",
        title: sp.get("title") ?? "r/bangalore",
        description:
          sp.get("desc") ??
          "News, city questions, local recommendations, café guides, and daily discussion — from ₹120 filter coffee to tech & transit.",
        pills: hasCustomPills ? pills : ["Karnataka", "City", "English", "Bengaluru"],
        statLabel: sp.get("stat") ?? "820K members",
        host: sp.get("host") ?? "indiansubreddits.com",
        badge: sp.get("badge") ?? "verified",
      },
      {
        debug: sp.get("debug") === "1",
        styles,
        timingHeaders: true,
        headers: {
          "cache-control": "no-store",
        },
      },
    );
  },
};
