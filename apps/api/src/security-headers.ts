/**
 * Security response headers shared by the API (HTML/CSS/JS apps have their
 * own CSPs in Next config; the API only serves JSON, feeds, SVG and files).
 */
export interface SecurityHeadersOptions {
  https: boolean;
  hstsMaxAgeSeconds: number;
  hstsIncludeSubDomains: boolean;
}

export const PERMISSIONS_POLICY =
  "accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()";
export const REFERRER_POLICY = "strict-origin-when-cross-origin";

export const API_CONTENT_SECURITY_POLICY = "default-src 'none'; base-uri 'none'; frame-ancestors 'none'";

export function buildSecurityHeaders(options: SecurityHeadersOptions): Record<string, string> {
  const headers: Record<string, string> = {
    "x-content-type-options": "nosniff",
    "referrer-policy": REFERRER_POLICY,
    "permissions-policy": PERMISSIONS_POLICY,
    "x-frame-options": "DENY",
    "content-security-policy": API_CONTENT_SECURITY_POLICY,
  };
  const maxAge = Math.floor(options.hstsMaxAgeSeconds);
  if (options.https && Number.isFinite(maxAge) && maxAge > 0) {
    headers["strict-transport-security"] =
      `max-age=${maxAge}${options.hstsIncludeSubDomains ? "; includeSubDomains" : ""}`;
  }
  return headers;
}
