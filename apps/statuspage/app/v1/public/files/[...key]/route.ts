/**
 * Same-origin proxy for branding files stored in R2 (private bucket).
 *
 * The API serves them at /v1/public/files/*, but that host is
 * container-internal in dev; the browser must be able to load logos from
 * the statuspage origin itself, so we stream through here.
 */
const API_URL = process.env.API_URL ?? "http://localhost:3000";

interface RouteParams {
  params: Promise<{ key: string[] }>;
}

export async function GET(_req: Request, { params }: RouteParams): Promise<Response> {
  const { key } = await params;
  const path = key.join("/");
  if (!path.startsWith("status-pages/") || path.includes("..")) {
    return new Response("not found", { status: 404 });
  }
  const res = await fetch(`${API_URL}/v1/public/files/${path}`, { cache: "no-store" });
  if (!res.ok) return new Response("not found", { status: 404 });
  const headers = new Headers({
    "cache-control": res.headers.get("cache-control") ?? "public, max-age=3600",
  });
  const contentType = res.headers.get("content-type");
  if (contentType) headers.set("content-type", contentType);
  return new Response(res.body, { status: res.status, headers });
}

export const dynamic = "force-dynamic";
