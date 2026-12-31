import wasm from "../dist/blood_og.wasm";
import { bindWasm } from "../assets/out/index.js";
import { ImageResponse, createHtmlRenderer } from "../src-js/index.js";

const compiled = bindWasm(wasm);
const htmlRenderer = createHtmlRenderer({
  wasm,
  atlas: compiled.atlas,
  meta: compiled.meta,
  maxWidth: 1200,
  maxHeight: 630,
});

function buildDynamicHtml(tpl, sp) {
  const title = sp.get("title") ?? "Dynamic HTML inside 10 ms CPU";
  const subtitle =
    sp.get("subtitle") ??
    "Arbitrary per-request HTML/CSS parsed straight to Mini-Flex IR — rendered in 24-bit RGB truecolor.";
  const badge = sp.get("badge") ?? "PER-REQUEST HTML";

  if (tpl === "split") {
    return `
      <div style="display:flex;flex-direction:row;width:100vw;height:100vh;padding:64px;gap:48px;align-items:center;background:linear-gradient(135deg, #0f172a, #1e3a8a);">
        <div style="display:flex;flex-direction:column;flex-grow:1;gap:18px;">
          <div style="display:flex;padding:6px 14px;background-color:#38bdf833;border:1px solid #38bdf888;border-radius:99px;">
            <span style="font-family:mono;font-size:15px;color:#bae6fd;text-transform:uppercase;">${badge}</span>
          </div>
          <h1 data-max-lines="2" data-ellipsis="true" style="font-family:newsreader;font-size:52px;color:#f8fafc;">${title}</h1>
          <p data-max-lines="3" style="font-family:jakarta;font-size:25px;color:#cbd5e1;">${subtitle}</p>
        </div>
        <div style="display:flex;flex-direction:column;width:300px;padding:28px;gap:14px;background-color:#0f172a99;border:1px solid #60a5fa66;border-radius:16px;">
          <img data-sprite="spark" style="width:24px;height:24px;" />
          <span style="font-family:mono;font-size:16px;color:#7dd3fc;">Workers Free</span>
          <span style="font-family:newsreader;font-size:44px;color:#ffffff;">~3 ms</span>
          <span style="font-family:jakarta;font-size:25px;color:#94a3b8;">0 B growth · ₹0</span>
        </div>
      </div>
    `;
  }

  if (tpl === "compact") {
    return `
      <div style="display:flex;flex-direction:column;justify-content:space-between;width:100%;height:100%;padding:48px;background:linear-gradient(180deg, #fffdf9, #f5e6dc);">
        <div style="display:flex;flex-direction:row;align-items:center;gap:12px;">
          <img data-sprite="verified" style="width:24px;height:24px;border-radius:12px;" />
          <span style="font-family:mono;font-size:16px;color:#a93511;text-transform:uppercase;">${badge}</span>
        </div>
        <h1 data-max-lines="2" style="font-family:newsreader;font-size:44px;color:#181615;">${title}</h1>
        <pill-list data-items="800×420,No template.bin,Pure Blood" data-baseline-offset="20" style="display:flex;flex-wrap:wrap;gap:10px;height:30px;" data-pill-style="font-family:mono;font-size:15px;color:#181615;background-color:#fffdf9;border:1px solid #ded7ca;border-radius:6px;padding:0 12px;" />
      </div>
    `;
  }

  return `
    <div style="display:flex;flex-direction:column;justify-content:space-between;width:100vw;height:100vh;padding:72px 84px;background:linear-gradient(135deg, #111827, #312e81);">
      <div style="display:flex;flex-direction:row;justify-content:space-between;align-items:center;width:100%;">
        <div style="display:flex;padding:8px 16px;background-color:#a5b4fc2b;border:1px solid #a5b4fc66;border-radius:99px;">
          <span style="font-family:mono;font-size:15px;color:#c7d2fe;text-transform:uppercase;">${badge}</span>
        </div>
        <img data-sprite="spark" style="width:24px;height:24px;" />
      </div>
      <div style="display:flex;flex-direction:column;gap:20px;width:100%;">
        <h1 data-max-lines="2" data-size-steps="52,44" data-ellipsis="true" style="font-family:newsreader;font-size:60px;color:#f9fafb;width:100%;">${title}</h1>
        <p data-max-lines="3" style="font-family:jakarta;font-size:25px;color:#d1d5db;width:92%;">${subtitle}</p>
      </div>
      <div style="display:flex;flex-direction:row;justify-content:space-between;align-items:center;width:100%;">
        <pill-list data-items="HTML -> BOGF,No Resvg,Linear Gradient,₹ € £" data-baseline-offset="20" style="display:flex;flex-wrap:wrap;gap:10px;height:30px;" data-pill-style="font-family:mono;font-size:15px;color:#e0e7ff;background-color:#1e1b4b;border:1px solid #4338ca;border-radius:6px;padding:0 12px;" />
        <span style="font-family:mono;font-size:16px;color:#9ca3af;">blood-og.dev</span>
      </div>
    </div>
  `;
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const sp = url.searchParams;

    // Dynamic arbitrary per-request HTML/CSS mode (GET /html or POST /html)
    if (url.pathname === "/html") {
      const tpl = sp.get("tpl") ?? "hero";
      const customHtml =
        request.method === "POST"
          ? await request.text()
          : (sp.get("html") ?? buildDynamicHtml(tpl, sp));
      const width = Number(sp.get("w") ?? (tpl === "compact" ? 800 : 1200));
      const height = Number(sp.get("h") ?? (tpl === "compact" ? 420 : 630));

      return new ImageResponse(customHtml, {
        renderer: htmlRenderer,
        width,
        height,
        debug: sp.get("debug") === "1",
        timingHeaders: true,
        headers: { "cache-control": "no-store" },
      });
    }

    // Compiled template mode (static SVG chrome + dirty-band pre-compressed DEFLATE)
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
