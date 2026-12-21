import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getAccountProfile } from "@/lib/account";
import { ProfileForm } from "./profile-form";

export const metadata: Metadata = {
  title: "Profile",
};

export const dynamic = "force-dynamic";

export default async function AccountProfilePage() {
  const account = await getAccountProfile();
  if (!account) redirect("/login");

  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-[18px] font-semibold">Profile</h2>
        <p className="mt-1 text-[13px] text-muted-foreground">
          Your name is shown to other members of the workspaces you belong to.
        </p>
      </div>
      <ProfileForm email={account.email} name={account.name ?? ""} />
    </section>
  );
}
