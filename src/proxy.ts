/**
 * CORS for the static marketing site (sahbi.tn) that calls these APIs.
 *
 * The static export cannot host API routes, so its forms call the Vercel
 * deployment cross-origin. Only an explicit origin allowlist gets the
 * `Access-Control-Allow-Origin` header: the two sahbi.tn hosts, the Vercel
 * deployment, and localhost during development.
 *
 * No credentials are allowed: the browser never sends cookies, the account
 * code travels in the request body/query like before.
 */

import { NextResponse, type NextRequest } from "next/server";

const STATIC_ORIGINS = new Set([
  "https://sahbi.tn",
  "https://www.sahbi.tn",
  "https://sahbi-tn.vercel.app",
]);

function allowedOrigin(origin: string | null): string | null {
  if (!origin) return null;
  if (STATIC_ORIGINS.has(origin)) return origin;
  // Local preview of the static site (any port, dev only).
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return origin;
  return null;
}

export function proxy(request: NextRequest): NextResponse {
  const origin = allowedOrigin(request.headers.get("origin"));

  if (request.method === "OPTIONS") {
    const response = new NextResponse(null, { status: 204 });
    if (origin) {
      response.headers.set("Access-Control-Allow-Origin", origin);
      response.headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      response.headers.set("Access-Control-Allow-Headers", "content-type, authorization");
      response.headers.set("Access-Control-Max-Age", "600");
    }
    response.headers.append("Vary", "Origin");
    return response;
  }

  const response = NextResponse.next();
  if (origin) {
    response.headers.set("Access-Control-Allow-Origin", origin);
  }
  response.headers.append("Vary", "Origin");
  return response;
}

export const config = {
  matcher: [
    "/api/account",
    "/api/chat",
    "/api/email/:path*",
    "/api/session",
    "/api/inviter",
    "/api/payments/:path*",
  ],
};
