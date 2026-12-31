import { ImageResponse } from "virtual:cf-og";

export default {
  async fetch(request: Request): Promise<Response> {
    const sp = new URL(request.url).searchParams;
    const title = sp.get("title") ?? "Hello from Vite + cf-og";
    const subtitle =
      sp.get("subtitle") ??
      "Dynamic HTML/CSS rendered on Cloudflare Workers via virtual:cf-og.";

    return new ImageResponse(
      `<div style="display:flex;flex-direction:column;justify-content:center;width:100vw;height:100vh;padding:72px;gap:20px;background:linear-gradient(180deg,#0f172a,#1e293b);">
         <span style="font-family:mono;font-size:16px;color:#7dd3fc;text-transform:uppercase;">CF-OG + VITE</span>
         <h1 style="font-family:newsreader;font-size:44px;color:#f8fafc;-webkit-line-clamp:2;text-overflow:ellipsis;">${title}</h1>
         <p style="font-family:jakarta;font-size:24px;color:#cbd5e1;-webkit-line-clamp:3;">${subtitle}</p>
       </div>`,
      { width: 1200, height: 630, timingHeaders: true },
    );
  },
};
