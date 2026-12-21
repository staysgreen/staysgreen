"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import {
  Alert,
  AlertDescription,
  Button,
  Input,
  Label,
  Tabs,
  TabsList,
  TabsTrigger,
} from "@staysgreen/ui";
import {
  formatRecoveryCodeInput,
  formatTotpInput,
  isValidRecoveryInput,
  isValidTotpInput,
  twoFactorErrorMessage,
} from "@/lib/two-factor";

type Mode = "totp" | "recovery";

export default function TwoFactorChallengeForm({ nextPath }: { nextPath: string }) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<Mode>("totp");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const valid = mode === "totp" ? isValidTotpInput(code) : isValidRecoveryInput(code);

  function changeMode(value: string) {
    const next = value as Mode;
    if (next === mode) return;
    setMode(next);
    setCode("");
    setError(null);
    requestAnimationFrame(() => inputRef.current?.focus());
  }

  function changeCode(raw: string) {
    setError(null);
    setCode(mode === "totp" ? formatTotpInput(raw) : formatRecoveryCodeInput(raw));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/2fa/verify", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code }),
      });
      const body = (await res.json().catch(() => null)) as {
        error?: string;
        attemptsRemaining?: number;
      } | null;
      if (!res.ok) {
        setBusy(false);
        setError(
          twoFactorErrorMessage(
            body?.error,
            "Could not verify that code. Please try again.",
            body?.attemptsRemaining,
          ),
        );
        inputRef.current?.focus();
        inputRef.current?.select();
        return;
      }
      router.replace(nextPath);
      router.refresh();
    } catch {
      setBusy(false);
      setError("Could not reach the server. Please try again.");
    }
  }

  async function backToLogin() {
    setLeaving(true);
    try {
      await fetch("/api/auth/2fa", { method: "DELETE" });
    } catch {
      // cookie will be overwritten by the next login attempt regardless
    }
    router.push("/login");
  }

  return (
    <form onSubmit={submit} data-testid="two-factor-form">
      <div className="mb-5 flex flex-col items-center gap-2.5 text-center">
        <span className="flex size-10 items-center justify-center rounded-full bg-muted text-foreground">
          <ShieldCheck className="size-5" aria-hidden="true" />
        </span>
        <div>
          <h1 className="text-[17px] font-semibold leading-tight">Two-factor authentication</h1>
          <p className="mt-1 text-[13px] text-muted-foreground">
            {mode === "totp"
              ? "Enter the 6-digit code from your authenticator app to finish signing in."
              : "Enter one of the recovery codes you saved when you enabled two-factor authentication."}
          </p>
        </div>
      </div>

      <Tabs value={mode} onValueChange={changeMode} className="mb-5">
        <TabsList className="grid w-full grid-cols-2">
          <TabsTrigger value="totp" data-testid="two-factor-tab-totp">
            Authenticator app
          </TabsTrigger>
          <TabsTrigger value="recovery" data-testid="two-factor-tab-recovery">
            Recovery code
          </TabsTrigger>
        </TabsList>
      </Tabs>

      {error && (
        <Alert variant="destructive" id="two-factor-error" className="mb-4" data-testid="two-factor-error">
          <AlertDescription className="text-[12.5px]">{error}</AlertDescription>
        </Alert>
      )}

      <div className="mb-5">
        <Label htmlFor="two-factor-code" className="text-[13px]">
          {mode === "totp" ? "6-digit code" : "Recovery code"}
        </Label>
        <Input
          ref={inputRef}
          id="two-factor-code"
          name="code"
          type="text"
          inputMode={mode === "totp" ? "numeric" : "text"}
          autoComplete="one-time-code"
          autoCapitalize={mode === "recovery" ? "characters" : "off"}
          autoCorrect="off"
          spellCheck={false}
          autoFocus
          required
          maxLength={mode === "totp" ? 6 : 11}
          value={code}
          onChange={(e) => changeCode(e.target.value)}
          placeholder={mode === "totp" ? "000000" : "XXXXX-XXXXX"}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "two-factor-error" : undefined}
          data-testid="two-factor-code-input"
          className={
            mode === "totp"
              ? "mt-1.5 h-10 text-center font-mono text-[18px] tracking-[0.4em] placeholder:tracking-[0.3em]"
              : "mt-1.5 h-10 text-center font-mono text-[16px] tracking-[0.12em] uppercase"
          }
        />
        {mode === "recovery" && (
          <p className="mt-1.5 text-[12px] text-muted-foreground">
            Each recovery code can be used once.
          </p>
        )}
      </div>

      <Button type="submit" disabled={!valid || busy} className="w-full" data-testid="two-factor-submit">
        {busy ? "Verifying…" : "Verify and sign in"}
      </Button>

      <div className="mt-4 border-t border-border pt-4 text-center">
        <button
          type="button"
          onClick={() => void backToLogin()}
          disabled={leaving || busy}
          data-testid="two-factor-back"
          className="inline-flex items-center gap-1.5 rounded-sm text-[12.5px] text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-50"
        >
          <ArrowLeft className="size-3.5" aria-hidden="true" />
          {leaving ? "Returning…" : "Back to sign in"}
        </button>
      </div>
    </form>
  );
}
