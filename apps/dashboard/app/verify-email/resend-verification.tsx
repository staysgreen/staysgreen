"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert, AlertDescription, AlertTitle, Button } from "@staysgreen/ui";
import { MailX, Send } from "lucide-react";
import { emailDeliveryUnavailableMessage } from "@/lib/auth-ui";

export function ResendVerification({ emailAvailable }: { emailAvailable: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [alreadyVerified, setAlreadyVerified] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function resend() {
    if (busy || !emailAvailable) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/resend-verification", { method: "POST" });
      if (!res.ok) {
        setError(
          res.status === 401
            ? "Your session has expired. Log in again to request a new link."
            : "Could not send the verification e-mail. Please try again.",
        );
        return;
      }
      const body = (await res.json().catch(() => ({}))) as { alreadyVerified?: boolean };
      if (body.alreadyVerified) {
        setAlreadyVerified(true);
        router.refresh();
        return;
      }
      setSent(true);
    } catch {
      setError("Could not reach the server. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      {!emailAvailable && (
        <Alert className="text-left">
          <MailX className="text-pending-text" aria-hidden />
          <AlertTitle>E-mail delivery is not configured</AlertTitle>
          <AlertDescription>{emailDeliveryUnavailableMessage()}</AlertDescription>
        </Alert>
      )}
      {alreadyVerified && (
        <p
          role="status"
          className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-left text-[13px] text-up-text"
        >
          Your e-mail address is already verified.
        </p>
      )}
      {sent && !alreadyVerified && (
        <p
          role="status"
          className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-left text-[13px] text-up-text"
        >
          Verification e-mail sent. Check your inbox.
        </p>
      )}
      {error && (
        <p role="alert" className="text-left text-[12.5px] text-down-text">
          {error}
        </p>
      )}
      <Button
        type="button"
        onClick={resend}
        disabled={busy || !emailAvailable}
        className="w-full"
      >
        <Send data-icon="inline-start" />
        {busy ? "Sending…" : "Resend verification e-mail"}
      </Button>
    </div>
  );
}
