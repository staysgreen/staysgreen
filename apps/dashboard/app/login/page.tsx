import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSessionToken } from "@/lib/session";
import AuthForm from "./auth-form";
import { Card, CardContent } from "@staysgreen/ui";
import { BrandLockup } from "@/components/brand";

export const metadata: Metadata = {
  title: "Log in",
};

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const token = await getSessionToken();
  if (token) redirect("/");

  return (
    <div className="flex min-h-[calc(100vh-56px)] flex-col items-center justify-center px-4 py-16">
      <h1 className="sr-only">Sign in or create a StaysGreen account</h1>
      <div className="mb-6 flex flex-col items-center gap-2.5">
        <BrandLockup size={28} vertical />
      </div>
      <Card className="w-full max-w-sm">
        <CardContent className="py-6">
          <AuthForm />
        </CardContent>
      </Card>
    </div>
  );
}
