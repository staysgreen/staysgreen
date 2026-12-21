import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { getSessionToken } from "@/lib/session";
import AcceptInvite from "./accept-invite";
import { CenteredCardSkeleton } from "@/components/skeletons";
import { Card, CardContent } from "@staysgreen/ui";
import { BrandLockup } from "@/components/brand";

export const metadata: Metadata = {
  title: "Workspace invitation",
};

export const dynamic = "force-dynamic";

export default function InvitePage(props: {
  searchParams: Promise<{ token?: string }>;
}) {
  return (
    <Suspense fallback={<CenteredCardSkeleton />}>
      <InviteContent {...props} />
    </Suspense>
  );
}

async function InviteContent({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const token = (await searchParams).token;
  const session = await getSessionToken();

  // not logged in → login first, then come back here
  if (!session)
    redirect(`/login?next=/invite${token ? `%3Ftoken%3D${token}` : ""}`);

  return (
    <div className="flex min-h-[calc(100vh-56px)] flex-col items-center justify-center px-4 py-16">
      <div className="mb-6 flex flex-col items-center gap-2.5">
        <BrandLockup size={28} vertical />
      </div>
      <Card className="w-full max-w-sm">
        <CardContent className="py-6">
          <h1 className="mb-4 text-[15px] font-semibold">Workspace invitation</h1>
          {token ? (
            <AcceptInvite token={token} />
          ) : (
            <p className="text-sm text-down-text">
              This invite link is invalid (no token provided).
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
