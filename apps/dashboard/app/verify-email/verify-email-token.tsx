"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@staysgreen/ui";
import { AlertCircle, CheckCircle2, Loader2 } from "lucide-react";
import {
  classifyVerifyEmailFailure,
  verifyEmailErrorMessage,
  type VerifyEmailFailure,
} from "@/lib/auth-ui";
import { ResendVerification } from "./resend-verification";

type Outcome =
  | { kind: "success" }
  | { kind: "failure"; failure: VerifyEmailFailure }
  | { kind: "error"; message: string };

/**
 * Deduplicates the verification request per token. React StrictMode mounts
 * effects twice in development; without this the second request would hit the
 * single-use token after the first one consumed it.
 */
const inFlight = new Map<string, Promise<Outcome>>();

function verifyTokenOnce(token: string, retry: boolean): Promise<Outcome> {
  if (!retry) {
    const existing = inFlight.get(token);
    if (existing) return existing;
  }
  const request = (async (): Promise<Outcome> => {
    try {
      const res = await fetch("/api/auth/verify-email", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token }),
      });
      if (res.ok) return { kind: "success" };
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      return {
        kind: "failure",
        failure: classifyVerifyEmailFailure(res.status, body?.error),
      };
    } catch {
      return {
        kind: "error",
        message: "Could not reach the server. Check your connection and try again.",
      };
    }
  })();
  inFlight.set(token, request);
  if (inFlight.size > 10) {
    const oldest = inFlight.keys().next().value;
    if (oldest !== undefined) inFlight.delete(oldest);
  }
  return request;
}

export function VerifyEmailToken({
  token,
  accountEmail,
  emailAvailable,
}: {
  token: string;
  accountEmail: string | null;
  emailAvailable: boolean;
}) {
  const router = useRouter();
  const [attempt, setAttempt] = useState(0);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  useEffect(() => {
    let active = true;
    setOutcome(null);
    verifyTokenOnce(token, attempt > 0).then((result) => {
      if (!active) return;
      setOutcome(result);
      if (result.kind === "success") router.refresh();
    });
    return () => {
      active = false;
    };
    // router is stable; re-running only on token change or an explicit retry.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, attempt]);

  if (!outcome) {
    return (
      <div className="text-center" role="status" aria-live="polite">
        <div className="mx-auto mb-3 flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <Loader2 className="size-5 motion-safe:animate-spin" aria-hidden />
        </div>
        <h1 className="text-[17px] font-semibold">Verifying your e-mail…</h1>
        <p className="mt-2 text-[13px] text-muted-foreground">
          This will only take a moment.
        </p>
      </div>
    );
  }

  if (outcome.kind === "success") {
    return (
      <div className="text-center">
        <div className="mx-auto mb-3 flex size-10 items-center justify-center rounded-full bg-up/10 text-up-text">
          <CheckCircle2 className="size-5" aria-hidden />
        </div>
        <h1 className="text-[17px] font-semibold">E-mail verified</h1>
        <p className="mt-2 text-[13px] text-muted-foreground">
          {accountEmail ? (
            <>
              <span className="font-mono text-foreground">{accountEmail}</span> is
              now verified.
            </>
          ) : (
            "Your e-mail address is now verified."
          )}
        </p>
        <Button asChild className="mt-5 w-full">
          <Link href={accountEmail ? "/" : "/login"}>
            {accountEmail ? "Go to dashboard" : "Log in"}
          </Link>
        </Button>
      </div>
    );
  }

  if (outcome.kind === "error" || outcome.failure === "generic") {
    const message =
      outcome.kind === "error"
        ? outcome.message
        : "The server could not complete verification. Please try again.";
    return (
      <div className="text-center">
        <div className="mx-auto mb-3 flex size-10 items-center justify-center rounded-full bg-destructive/10 text-destructive">
          <AlertCircle className="size-5" aria-hidden />
        </div>
        <h1 className="text-[17px] font-semibold">We couldn&apos;t verify your e-mail</h1>
        <p className="mt-2 text-[13px] text-muted-foreground">{message}</p>
        <div className="mt-5 flex flex-col gap-2">
          <Button type="button" onClick={() => setAttempt((n) => n + 1)} className="w-full">
            Try again
          </Button>
          <Button asChild variant="ghost" className="w-full">
            <Link href={accountEmail ? "/" : "/login"}>
              {accountEmail ? "Back to dashboard" : "Back to log in"}
            </Link>
          </Button>
        </div>
      </div>
    );
  }

  const copy = verifyEmailErrorMessage(outcome.failure);
  return (
    <div className="text-center">
      <div className="mx-auto mb-3 flex size-10 items-center justify-center rounded-full bg-destructive/10 text-destructive">
        <AlertCircle className="size-5" aria-hidden />
      </div>
      <h1 className="text-[17px] font-semibold">{copy.title}</h1>
      <p className="mt-2 text-[13px] text-muted-foreground">{copy.description}</p>
      {accountEmail ? (
        <div className="mt-5 text-left">
          <p className="mb-2 text-[12.5px] text-muted-foreground">
            Request a new verification link for{" "}
            <span className="font-mono text-foreground">{accountEmail}</span>:
          </p>
          <ResendVerification emailAvailable={emailAvailable} />
        </div>
      ) : (
        <div className="mt-5 flex flex-col gap-2">
          <p className="text-[13px] text-muted-foreground">
            Log in to request a new verification e-mail.
          </p>
          <Button asChild className="w-full">
            <Link href="/login?next=/verify-email">Log in</Link>
          </Button>
        </div>
      )}
      <p className="mt-4 text-center text-[13px] text-muted-foreground">
        <Link
          href={accountEmail ? "/" : "/login"}
          className="underline-offset-4 hover:text-foreground hover:underline focus-visible:underline focus-visible:outline-none"
        >
          {accountEmail ? "Back to dashboard" : "Back to log in"}
        </Link>
      </p>
    </div>
  );
}
