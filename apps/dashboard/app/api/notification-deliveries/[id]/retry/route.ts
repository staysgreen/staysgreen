import { NextResponse } from "next/server";
import { apiFetch } from "@/lib/api";
import { getSessionToken } from "@/lib/session";

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function POST(_req: Request, { params }: RouteParams): Promise<Response> {
  const token = await getSessionToken();
  if (!token) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await params;

  const res = await apiFetch(`/v1/notification-deliveries/${encodeURIComponent(id)}/retry`, {
    method: "POST",
  });
  const headers: Record<string, string> = { "content-type": "application/json" };
  const retryAfter = res.headers.get("retry-after");
  if (retryAfter) headers["retry-after"] = retryAfter;
  return new NextResponse(res.body, { status: res.status, headers });
}

export const dynamic = "force-dynamic";
