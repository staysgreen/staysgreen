"use client";

import { useState } from "react";
import { Send } from "lucide-react";
import { Button } from "@staysgreen/ui";
import { emailTestError } from "@/lib/subscribers";

/**
 * Sends a branded test e-mail to the signed-in user's own address through the
 * server's SMTP configuration. Shows a clear success/failure message; when
 * SMTP is unset the button stays visible but disabled with a hint.
 */
export function TestEmailButton({
  configured,
  recipient,
}: {
  configured: boolean;
  recipient: string | null;
}) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<
    { kind: "success"; message: string } | { kind: "error"; message: string } | null
  >(null);

  async function send() {
    if (!configured || busy) return;
    setBusy(true);
    setResult(null);
    try {
      const res = await fetch("/api/email/test", { method: "POST" });
      const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (res.ok && body.ok) {
        setResult({
          kind: "success",
          message: `Test e-mail sent to ${recipient ?? "your account e-mail"}. Check your inbox.`,
        });
      } else {
        setResult({ kind: "error", message: emailTestError(body.error) });
      }
    } catch {
      setResult({ kind: "error", message: "Network error. Please try again." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          size="sm"
          onClick={() => void send()}
          disabled={!configured || busy || !recipient}
          title={
            !configured
              ? "E-mail is disabled on this server (SMTP_HOST not set)"
              : !recipient
                ? "Your account e-mail could not be loaded"
                : undefined
          }
        >
          <Send data-icon="inline-start" />
          {busy ? "Sending…" : "Send test e-mail"}
        </Button>
        {recipient && (
          <span className="text-[12px] text-muted-foreground">
            To: <span className="font-mono">{recipient}</span>
          </span>
        )}
      </div>
      {result && (
        <p
          role={result.kind === "error" ? "alert" : "status"}
          data-testid="email-test-result"
          className={`rounded-md border px-3 py-2 text-[12.5px] ${
            result.kind === "success"
              ? "border-up/30 bg-up/10 text-up-text"
              : "border-down/30 bg-down/10 text-down-text"
          }`}
        >
          {result.message}
        </p>
      )}
    </div>
  );
}
