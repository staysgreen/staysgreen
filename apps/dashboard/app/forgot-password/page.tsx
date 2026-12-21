import { getPublicFeatures } from "@/lib/features";
import { AuthShell } from "@/components/auth-shell";
import { ForgotPasswordForm } from "./forgot-password-form";

export const dynamic = "force-dynamic";

export default async function ForgotPasswordPage() {
  const features = await getPublicFeatures();
  return (
    <AuthShell logo="wordmark">
      <ForgotPasswordForm emailAvailable={features.email} />
    </AuthShell>
  );
}
