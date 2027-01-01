import { ImageResponse } from "virtual:cf-og";

function Badge({ label }: { label: string }) {
  return (
    <span
      style={{
        fontFamily: "mono",
        fontSize: "16px",
        color: "#7dd3fc",
        textTransform: "uppercase",
      }}
    >
      {label}
    </span>
  );
}

export default {
  async fetch(request: Request): Promise<Response> {
    const sp = new URL(request.url).searchParams;
    const title = sp.get("title") ?? "Hello from JSX + cf-og";
    const subtitle =
      sp.get("subtitle") ??
      "Dynamic JSX rendered on Cloudflare Workers via virtual:cf-og.";

    return new ImageResponse(
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          width: "100vw",
          height: "100vh",
          padding: "72px",
          gap: "20px",
          background: "linear-gradient(180deg,#0f172a,#1e293b)",
        }}
      >
        <Badge label="CF-OG + JSX" />
        <h1
          style={{
            fontFamily: "newsreader",
            fontSize: "44px",
            color: "#f8fafc",
            WebkitLineClamp: 2,
            textOverflow: "ellipsis",
          }}
        >
          {title}
        </h1>
        <p
          style={{
            fontFamily: "jakarta",
            fontSize: "24px",
            color: "#cbd5e1",
            WebkitLineClamp: 3,
          }}
        >
          {subtitle}
        </p>
      </div>,
      { width: 1200, height: 630, timingHeaders: true },
    );
  },
};
