import { redirect } from "next/navigation";
import { apiFetch } from "@/lib/api";
import { getSessionToken } from "@/lib/session";
import { Card, CardContent } from "@staysgreen/ui";
import { BrandLockup } from "@/components/brand";
import { OAuthConsent } from "./oauth-consent";

export const dynamic = "force-dynamic";

export default async function OAuthAuthorizePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const raw = await searchParams;
  const params: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "string") params[key] = value;
  }
  const qs = new URLSearchParams(params).toString();

  const token = await getSessionToken();
  if (!token) {
    const next = `/oauth/authorize${qs ? `?${qs}` : ""}`;
    redirect(`/login?next=${encodeURIComponent(next)}`);
  }

  const res = await apiFetch(`/v1/mcp/oauth/authorize-info${qs ? `?${qs}` : ""}`);
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as
      | { error?: string; error_description?: string }
      | null;
    return (
      <div className="mx-auto flex min-h-[calc(100vh-56px)] max-w-lg flex-col items-center justify-center px-4 py-12">
        <div className="mb-6 flex flex-col items-center gap-2.5">
          <BrandLockup size={28} vertical />
        </div>
        <Card className="w-full">
          <CardContent className="py-6">
            <p className="text-[14px] font-medium">Authorization request could not be processed</p>
            <p className="mt-2 text-[12.5px] text-muted-foreground">
              {body?.error_description ?? body?.error ?? "The request is invalid or expired."}
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }
  const info = await res.json();
  return <OAuthConsent info={info} params={params} />;
}
