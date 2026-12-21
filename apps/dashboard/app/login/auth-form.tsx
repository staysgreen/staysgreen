"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import {
  Button,
  Input,
  Label,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@staysgreen/ui";
import { toast } from "sonner";

/** Response of GET /api/auth/oauth/github/status (proxied from the API). */
interface OAuthStatus {
  enabled: boolean;
  /** Absolute API URL the browser should open to start the OAuth flow. */
  authorizeUrl?: string;
}

const OAUTH_ERRORS: Record<string, string> = {
  oauth_disabled: "GitHub sign-in is not enabled on this server.",
  oauth_state_mismatch: "GitHub sign-in session expired. Please try again.",
  oauth_email_missing: "GitHub did not share a verified e-mail address.",
  oauth_failed: "GitHub sign-in failed. Please try again.",
};

export default function AuthForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextPath = searchParams.get("next") ?? "/";
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [oauth, setOauth] = useState<OAuthStatus | null>(null);

  // Surface errors the API redirects back with (?error=oauth_*), and probe
  // whether GitHub sign-in is available on this deployment. Both fail soft:
  // an unreachable API just means no button and no toast.
  useEffect(() => {
    const errorCode = searchParams.get("error");
    if (errorCode?.startsWith("oauth_")) {
      const message =
        OAUTH_ERRORS[errorCode] ??
        OAUTH_ERRORS.oauth_failed ??
        "GitHub sign-in failed. Please try again.";
      setError(message);
      toast.error(message);
    }
    let cancelled = false;
    fetch("/api/auth/oauth/github/status")
      .then((res) => (res.ok ? (res.json() as Promise<OAuthStatus>) : null))
      .then((status) => {
        if (!cancelled) setOauth(status?.enabled ? status : { enabled: false });
      })
      .catch(() => {
        if (!cancelled) setOauth({ enabled: false });
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);

    try {
      const res = await fetch(`/api/auth/${mode}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          mode === "register" ? { email, password, name } : { email, password },
        ),
      });

      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: string;
          retryAfterSeconds?: number;
        } | null;
        const retryAfter = Number(res.headers.get("retry-after"));
        const retrySeconds =
          Number.isFinite(retryAfter) && retryAfter > 0
            ? Math.ceil(retryAfter)
            : typeof body?.retryAfterSeconds === "number" && body.retryAfterSeconds > 0
              ? Math.ceil(body.retryAfterSeconds)
              : null;
        const isRateLimited =
          res.status === 429 ||
          body?.error === "too_many_attempts" ||
          body?.error === "rate_limited";
        setError(
          isRateLimited
            ? retrySeconds
              ? `Too many attempts. Please try again in ${Math.ceil(retrySeconds / 60)} minute${Math.ceil(retrySeconds / 60) === 1 ? "" : "s"}.`
              : "Too many attempts. Please wait a moment and try again."
            : body?.error === "email_taken"
              ? "That e-mail address is already registered."
              : body?.error === "invalid_credentials"
                ? "Incorrect e-mail or password."
                : "Something went wrong. Please try again.",
        );
        setBusy(false);
        return;
      }

      const result = (await res.json().catch(() => null)) as {
        requiresTwoFactor?: boolean;
      } | null;
      if (mode === "login" && result?.requiresTwoFactor) {
        const safeNext =
          nextPath.startsWith("/") && !nextPath.startsWith("//") ? nextPath : "/";
        router.push(
          `/login/2fa${safeNext !== "/" ? `?next=${encodeURIComponent(safeNext)}` : ""}`,
        );
        return;
      }

      if (mode === "register") {
        toast.success("Account created. Welcome!");
      }

      const safeNext =
        nextPath.startsWith("/") && !nextPath.startsWith("//") ? nextPath : "/";
      router.replace(safeNext);
      router.refresh();
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
      setBusy(false);
    }
  }

  function fields(target: "login" | "register") {
    const registering = target === "register";
    return (
      <>
        {error && (
          <p
            id="auth-error"
            role="alert"
            className="mb-4 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-[12.5px] text-destructive"
          >
            {error}
          </p>
        )}

        {registering && (
          <div className="mb-4">
            <Label htmlFor="name" className="text-[13px]">
              Name
            </Label>
            <Input
              id="name"
              name="name"
              autoComplete="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Jane Doe"
              className="mt-1.5"
              aria-describedby={error ? "auth-error" : undefined}
              aria-invalid={error ? true : undefined}
            />
          </div>
        )}

        <div className="mb-4">
          <Label htmlFor={`email-${target}`} className="text-[13px]">
            E-mail
          </Label>
          <Input
            id={`email-${target}`}
            name="email"
            type="email"
            autoComplete="email"
            inputMode="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="ada@example.com"
            className="mt-1.5"
            aria-describedby={error ? "auth-error" : undefined}
            aria-invalid={error ? true : undefined}
          />
        </div>

        <div className="mb-6">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor={`password-${target}`} className="text-[13px]">
              Password
            </Label>
            {!registering && (
              <Link
                href="/forgot-password"
                className="rounded-sm text-[12px] text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:underline focus-visible:outline-none"
              >
                Forgot password?
              </Link>
            )}
          </div>
          <Input
            id={`password-${target}`}
            name="password"
            type="password"
            autoComplete={registering ? "new-password" : "current-password"}
            required
            minLength={registering ? 8 : 1}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••"
            className="mt-1.5"
            aria-describedby={
              registering
                ? error
                  ? "auth-password-hint auth-error"
                  : "auth-password-hint"
                : error
                  ? "auth-error"
                  : undefined
            }
            aria-invalid={error ? true : undefined}
          />
          {registering && (
            <p id="auth-password-hint" className="mt-1.5 text-[12px] text-muted-foreground">
              Use at least 8 characters.
            </p>
          )}
        </div>

        <Button type="submit" disabled={busy} aria-busy={busy || undefined} className="w-full">
          {busy
            ? registering
              ? "Creating account…"
              : "Signing in…"
            : registering
              ? "Create account"
              : "Log in"}
        </Button>
      </>
    );
  }

  return (
    <form onSubmit={submit} noValidate={false}>
      <Tabs
        value={mode}
        onValueChange={(v) => {
          setMode(v as "login" | "register");
          setError(null);
        }}
        className="mb-0 gap-0"
      >
        <TabsList className="mb-5 grid w-full grid-cols-2" aria-label="Sign in or register">
          <TabsTrigger value="login">Log in</TabsTrigger>
          <TabsTrigger value="register">Register</TabsTrigger>
        </TabsList>
        <TabsContent value="login">{fields("login")}</TabsContent>
        <TabsContent value="register">{fields("register")}</TabsContent>
      </Tabs>

      {oauth?.enabled && oauth.authorizeUrl && (
        <div className="mt-4">
          <div className="mb-4 flex items-center gap-3 text-xs text-muted-foreground">
            <span className="h-px flex-1 bg-border" />
            or
            <span className="h-px flex-1 bg-border" />
          </div>
          <Button variant="outline" className="w-full" asChild>
            <a href={oauth.authorizeUrl} data-testid="github-oauth-button">
              <svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true">
                <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
              </svg>
              Continue with GitHub
            </a>
          </Button>
        </div>
      )}
    </form>
  );
}
