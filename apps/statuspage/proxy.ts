import { NextResponse, type NextRequest } from "next/server";
import {
  buildCsp,
  buildSecurityHeaders,
  checkCsrf,
  isHttpsRequest,
  securitySettings,
} from "./app/security";

/**
 * Next.js proxy: CSRF check for state-changing /api/* routes (the public
 * subscribe proxy) and security headers on every page/API/badge response.
 */
export function proxy(request: NextRequest): NextResponse {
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
