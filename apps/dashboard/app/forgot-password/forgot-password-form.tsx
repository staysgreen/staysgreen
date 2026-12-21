"use client";

import Link from "next/link";
import { useState } from "react";
import { Alert, AlertDescription, AlertTitle, Button, Input, Label } from "@staysgreen/ui";
import { CheckCircle2, MailX } from "lucide-react";
import {
  emailDeliveryUnavailableMessage,
  forgotPasswordSuccessMessage,
} from "@/lib/auth-ui";

export function ForgotPasswordForm({ emailAvailable }: { emailAvailable: boolean }) {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        setError(
          body?.error === "invalid_body"
            ? "Enter a valid e-mail address."
            : "Could not send the request. Please try again.",
        );
        return;
      }
      setSent(true);
    } catch {
      setError("Could not reach the server. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  if (sent) {
    return (
      <div className="text-center">
        <div className="mx-auto mb-3 flex size-10 items-center justify-center rounded-full bg-up/10 text-up-text">
          <CheckCircle2 className="size-5" aria-hidden />
        </div>
        <h1 className="text-[17px] font-semibold">
          {emailAvailable ? "Check your inbox" : "Request received"}
        </h1>
        <p className="mt-2 text-[13px] text-muted-foreground">
          {forgotPasswordSuccessMessage(emailAvailable)}
        </p>
        {!emailAvailable && (
          <Alert className="mt-4 text-left">
            <MailX className="text-pending-text" aria-hidden />
            <AlertTitle>E-mail delivery is not configured</AlertTitle>
            <AlertDescription>{emailDeliveryUnavailableMessage()}</AlertDescription>
          </Alert>
        )}
        {/* With SMTP disabled the generic message above already explains the outcome. */}
        <div className="mt-5 flex flex-col gap-2">
          <Button asChild className="w-full">
            <Link href="/login">Back to log in</Link>
          </Button>
          <Button
            type="button"
            variant="ghost"
            className="w-full"
            onClick={() => {
              setSent(false);
              setEmail("");
            }}
          >
            Use a different e-mail
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div>
      <h1 className="text-[17px] font-semibold">Reset your password</h1>
      <p className="mt-1.5 text-[13px] text-muted-foreground">
        Enter your account e-mail and we&apos;ll send you a link to choose a new
        password.
      </p>

      {!emailAvailable && (
        <Alert className="mt-4">
          <MailX className="text-pending-text" aria-hidden />
          <AlertTitle>E-mail delivery is not configured</AlertTitle>
          <AlertDescription>{emailDeliveryUnavailableMessage()}</AlertDescription>
        </Alert>
      )}

      <form onSubmit={submit} className="mt-5">
        <div className="mb-5">
          <Label htmlFor="forgot-email" className="text-[13px]">
            E-mail
          </Label>
          <Input
            id="forgot-email"
            type="email"
            autoComplete="email"
            autoFocus
            required
            maxLength={255}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="ada@example.com"
            className="mt-1.5"
          />
        </div>
        {error && (
          <p role="alert" className="mb-4 text-[12.5px] text-down-text">
            {error}
          </p>
        )}
        <Button type="submit" disabled={busy} className="w-full">
          {busy ? "Sending…" : "Send reset link"}
        </Button>
      </form>

      <p className="mt-5 text-center text-[13px] text-muted-foreground">
        <Link
          href="/login"
          className="underline-offset-4 hover:text-foreground hover:underline focus-visible:underline focus-visible:outline-none"
        >
          Back to log in
        </Link>
      </p>
    </div>
  );
}
