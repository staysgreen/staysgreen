import { AuthShell } from "@/components/auth-shell";
import { ResetPasswordForm } from "./reset-password-form";

export const dynamic = "force-dynamic";

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const token = (await searchParams).token?.trim() || null;
  return (
    <AuthShell logo="wordmark">
      <ResetPasswordForm token={token} />
    </AuthShell>
  );
}
