import QRCode from "qrcode";

export const runtime = "nodejs";

/** Server-rendered QR SVG for account links (no client-side QR library). */
export async function GET(request: Request): Promise<Response> {
  const text = new URL(request.url).searchParams.get("text") ?? "";
  if (text.length === 0 || text.length > 1000) {
    return new Response("Bad request", { status: 400 });
  }
  const svg = await QRCode.toString(text, {
    type: "svg",
    margin: 1,
    width: 220,
    color: { dark: "#16120e", light: "#ffffff" },
  });
  return new Response(svg, {
    headers: {
      "content-type": "image/svg+xml; charset=utf-8",
      "cache-control": "public, max-age=3600",
    },
  });
}
