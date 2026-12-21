import { redirect } from "next/navigation";
import { Card, CardContent } from "@staysgreen/ui";
import { BrandLockup } from "@/components/brand";
import { getPendingTwoFactorToken, getSessionToken } from "@/lib/session";
import TwoFactorChallengeForm from "./two-factor-form";

export const dynamic = "force-dynamic";

export default async function TwoFactorLoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const session = await getSessionToken();
  if (session) redirect("/");
  const pending = await getPendingTwoFactorToken();
  if (!pending) redirect("/login");

  const { next } = await searchParams;
  const nextPath = next && next.startsWith("/") && !next.startsWith("//") ? next : "/";

  return (
    <div className="flex min-h-[calc(100vh-56px)] flex-col items-center justify-center px-4 py-12 sm:py-16">
      <div className="mb-6 flex flex-col items-center gap-2.5">
        <BrandLockup size={28} vertical />
      </div>
      <Card className="w-full max-w-sm">
        <CardContent className="py-6">
          <TwoFactorChallengeForm nextPath={nextPath} />
        </CardContent>
      </Card>
    </div>
  );
}
