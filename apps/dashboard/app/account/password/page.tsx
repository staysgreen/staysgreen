import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getAccountProfile } from "@/lib/account";
import { PasswordForm } from "./password-form";

export const metadata: Metadata = {
  title: "Password",
};

export const dynamic = "force-dynamic";

export default async function AccountPasswordPage() {
  const account = await getAccountProfile();
  if (!account) redirect("/login");

  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-[18px] font-semibold">
          {account.hasPassword ? "Change password" : "Set a password"}
        </h2>
        <p className="mt-1 text-[13px] text-muted-foreground">
          {account.hasPassword
            ? "Changing your password signs out every other device."
            : "You signed in with GitHub. Set a password to also sign in with your e-mail."}
        </p>
      </div>
      <PasswordForm hasPassword={account.hasPassword} />
    </section>
  );
}
