import { NextResponse } from "next/server";
import { apiFetch } from "./api";
import { getSessionToken } from "./session";

/**
 * Forwards a JSON request to the authenticated API using the httpOnly session
 * cookie, returning the API's status + JSON body. Shared by the two-factor
 * account proxy routes.
 */
export async function proxyAuthenticatedJson(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<Response> {
  if (!(await getSessionToken())) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const res = await apiFetch(path, {
    method: init.method ?? "GET",
    ...(init.body !== undefined
      ? { headers: { "content-type": "application/json" }, body: JSON.stringify(init.body) }
      : {}),
  });
  return new NextResponse(res.body, {
    status: res.status,
    headers: { "content-type": "application/json" },
  });
}
