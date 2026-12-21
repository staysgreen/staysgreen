import { NextResponse, type NextRequest } from "next/server";
import {
  buildCsp,
  buildSecurityHeaders,
  checkCsrf,
  isHttpsRequest,
  securitySettings,
} from "./app/security";

const API_URL = process.env.API_URL ?? "http://localhost:3000";
const UNSUBSCRIBE_PREFIX = "/unsubscribe/";

/**
 * RFC 8058 one-click unsubscribe: mail clients POST `List-Unsubscribe=One-Click`
 * to the same /unsubscribe/:token URL shown in the e-mail. GET keeps rendering
 * the confirmation page via the page route; POST is proxied to the idempotent
 * public API endpoint (token is the bearer credential).
 */
async function handleOneClickUnsubscribe(request: NextRequest): Promise<NextResponse> {
  const token = request.nextUrl.pathname.slice(UNSUBSCRIBE_PREFIX.length).replace(/\/+$/, "");
  if (!token || token.includes("/")) {
    return new NextResponse("This unsubscribe link doesn't match an active subscription.", {
      status: 404,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }
  try {
    const res = await fetch(
      `${API_URL}/v1/public/subscriptions/${encodeURIComponent(decodeURIComponent(token))}/unsubscribe`,
      { method: "POST", cache: "no-store" },
    );
    if (res.ok) {
      return new NextResponse("You've been unsubscribed.", {
        status: 200,
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }
    return new NextResponse(
      res.status === 404
        ? "This unsubscribe link doesn't match an active subscription."
        : "Unsubscribe temporarily unavailable.",
      {
        status: res.status === 404 ? 404 : 502,
        headers: { "content-type": "text/plain; charset=utf-8" },
      },
    );
  } catch {
    return new NextResponse("Unsubscribe temporarily unavailable.", {
      status: 503,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }
}

/**
 * Next.js proxy: CSRF check for state-changing /api/* routes (the public
 * subscribe proxy), RFC 8058 one-click unsubscribe POST forwarding and
 * security headers on every page/API/badge response.
 */
export async function proxy(request: NextRequest): Promise<NextResponse> {
  const applyHeaders = (response: NextResponse): NextResponse => {
    const settings = securitySettings();
    const isDev = process.env.NODE_ENV !== "production";
    const https = isHttpsRequest({
      url: request.url,
      forwardedProto: request.headers.get("x-forwarded-proto"),
      trustProxy: settings.trustProxy,
    });
    const headers = buildSecurityHeaders({
      isHttps: https,
      csp: buildCsp({ isDev }),
      hstsMaxAgeSeconds: settings.hstsMaxAgeSeconds,
      hstsIncludeSubDomains: settings.hstsIncludeSubDomains,
    });
    for (const [name, value] of Object.entries(headers)) response.headers.set(name, value);
    return response;
  };

  if (
    request.method === "POST" &&
    request.nextUrl.pathname.startsWith(UNSUBSCRIBE_PREFIX)
  ) {
    return applyHeaders(await handleOneClickUnsubscribe(request));
  }

  if (request.nextUrl.pathname.startsWith("/api/")) {
    const csrf = checkCsrf({
      method: request.method,
      url: request.url,
      headers: request.headers,
    });
    if (!csrf.ok) {
      return applyHeaders(NextResponse.json({ error: "csrf_failed" }, { status: 403 }));
    }
  }

  return applyHeaders(NextResponse.next());
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
