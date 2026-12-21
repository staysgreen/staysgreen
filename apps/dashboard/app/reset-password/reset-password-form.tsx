"use client";

import Link from "next/link";
import { useState } from "react";
import { Button, Input, Label } from "@staysgreen/ui";
import { AlertCircle, CheckCircle2 } from "lucide-react";
import {
  canSubmitPasswordForm,
  classifyResetPasswordFailure,
  resetLinkErrorMessage,
  validateNewPassword,
  validatePasswordConfirmation,
} from "@/lib/auth-ui";

type Stage = "form" | "success" | "expired" | "invalid";

export function ResetPasswordForm({ token }: { token: string | null }) {
  const [stage, setStage] = useState<Stage>(token ? "form" : "invalid");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const passwordError = password.length > 0 ? validateNewPassword(password) : null;
  const confirmError = validatePasswordConfirmation(password, confirm);
  const canSubmit = canSubmitPasswordForm(password, confirm) && !busy && Boolean(token);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit || !token) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token, password }),
      });
      if (res.ok) {
        setPassword("");
        setConfirm("");
        setStage("success");
        return;
      }
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      const kind = classifyResetPasswordFailure(res.status, body?.error);
      if (kind === "expired" || kind === "invalid") {
        setStage(kind);
        return;
      }
      if (kind === "invalid_body") {
        setError("Use a password with at least 8 characters (max 200).");
        return;
      }
      setError("Could not reset your password. Please try again.");
    } catch {
      setError("Could not reach the server. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  if (stage === "success") {
    return (
      <div className="text-center">
        <div className="mx-auto mb-3 flex size-10 items-center justify-center rounded-full bg-up/10 text-up-text">
          <CheckCircle2 className="size-5" aria-hidden />
        </div>
        <h1 className="text-[17px] font-semibold">Password updated</h1>
        <p className="mt-2 text-[13px] text-muted-foreground">
          Your password has been changed and every signed-in device has been
          signed out. Log in with your new password.
        </p>
        <Button asChild className="mt-5 w-full">
          <Link href="/login">Log in</Link>
        </Button>
      </div>
    );
  }

  if (stage === "expired" || stage === "invalid") {
    const copy = resetLinkErrorMessage(stage);
    return (
      <div className="text-center">
        <div className="mx-auto mb-3 flex size-10 items-center justify-center rounded-full bg-destructive/10 text-destructive">
          <AlertCircle className="size-5" aria-hidden />
        </div>
        <h1 className="text-[17px] font-semibold">{copy.title}</h1>
        <p className="mt-2 text-[13px] text-muted-foreground">{copy.description}</p>
        <div className="mt-5 flex flex-col gap-2">
          <Button asChild className="w-full">
            <Link href="/forgot-password">Request a new reset link</Link>
          </Button>
          <Button asChild variant="ghost" className="w-full">
            <Link href="/login">Back to log in</Link>
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div>
      <h1 className="text-[17px] font-semibold">Choose a new password</h1>
      <p className="mt-1.5 text-[13px] text-muted-foreground">
        Your reset link is valid for 60 minutes and can only be used once.
      </p>

      <form onSubmit={submit} className="mt-5">
        <div className="mb-4">
          <Label htmlFor="reset-password" className="text-[13px]">
            New password
          </Label>
          <Input
            id="reset-password"
            type="password"
            autoComplete="new-password"
            autoFocus
            required
            minLength={8}
            maxLength={200}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-invalid={passwordError ? true : undefined}
            aria-describedby={passwordError ? "reset-password-error" : "reset-password-hint"}
            className="mt-1.5"
          />
          {passwordError ? (
            <p id="reset-password-error" className="mt-1.5 text-[12px] text-down-text">
              {passwordError}
            </p>
          ) : (
            <p id="reset-password-hint" className="mt-1.5 text-[12px] text-muted-foreground">
              At least 8 characters.
            </p>
          )}
        </div>

        <div className="mb-5">
          <Label htmlFor="reset-password-confirm" className="text-[13px]">
            Confirm new password
          </Label>
          <Input
            id="reset-password-confirm"
            type="password"
            autoComplete="new-password"
            required
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            aria-invalid={confirmError ? true : undefined}
            aria-describedby={confirmError ? "reset-password-confirm-error" : undefined}
            className="mt-1.5"
          />
          {confirmError && (
            <p id="reset-password-confirm-error" className="mt-1.5 text-[12px] text-down-text">
              {confirmError}
            </p>
          )}
        </div>

        {error && (
          <p role="alert" className="mb-4 text-[12.5px] text-down-text">
            {error}
          </p>
        )}
        <Button type="submit" disabled={!canSubmit} className="w-full">
          {busy ? "Updating…" : "Update password"}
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
