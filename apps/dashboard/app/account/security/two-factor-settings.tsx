"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Check, Copy, KeyRound, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription, Badge, Button, Input, Label } from "@staysgreen/ui";
import { copyText } from "@/lib/clipboard";
import {
  buildQrSvg,
  formatEnabledDate,
  formatTotpInput,
  groupSecret,
  isValidTotpInput,
  twoFactorErrorMessage,
} from "@/lib/two-factor";

export interface TwoFactorStatus {
  enabled: boolean;
  enabledAt: string | null;
  recoveryCodesRemaining: number;
  hasPassword: boolean;
}

interface Enrollment {
  secret: string;
  otpauthUri: string;
  account: string;
}

type ProofAction = "regenerate" | "disable";
type BusyAction = "setup" | "enable" | "regenerate" | "disable" | null;

export function TwoFactorSettings({ initialStatus }: { initialStatus: TwoFactorStatus }) {
  const router = useRouter();
  const [status, setStatus] = useState<TwoFactorStatus>(initialStatus);
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
  const [enrollCode, setEnrollCode] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [proofAction, setProofAction] = useState<ProofAction | null>(null);
  const [proofPassword, setProofPassword] = useState("");
  const [proofCode, setProofCode] = useState("");
  const [busy, setBusy] = useState<BusyAction>(null);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [enrollError, setEnrollError] = useState<string | null>(null);
  const [proofError, setProofError] = useState<string | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);

  const enabledDate = formatEnabledDate(status.enabledAt);
  const qrSvg = enrollment ? buildQrSvg(enrollment.otpauthUri) : null;
  const canProof =
    Boolean(proofPassword) || proofCode.trim().length >= 4;

  async function startSetup() {
    setBusy("setup");
    setSetupError(null);
    try {
      const res = await fetch("/api/account/2fa/setup", { method: "POST" });
      const body = (await res.json().catch(() => null)) as {
        error?: string;
        secret?: string;
        otpauthUri?: string;
        account?: string;
      } | null;
      if (!res.ok || !body?.secret || !body.otpauthUri) {
        setSetupError(
          twoFactorErrorMessage(
            body?.error,
            "Could not start two-factor setup. Please try again.",
          ),
        );
        return;
      }
      setEnrollment({
        secret: body.secret,
        otpauthUri: body.otpauthUri,
        account: body.account ?? "",
      });
      setEnrollCode("");
      setEnrollError(null);
    } catch {
      setSetupError("Could not reach the server. Please try again.");
    } finally {
      setBusy(null);
    }
  }

  async function copySetupKey() {
    if (!enrollment) return;
    const ok = await copyText(enrollment.secret);
    if (!ok) {
      toast.error("Could not copy the setup key.");
      return;
    }
    setCopiedSecret(true);
    toast.success("Setup key copied.");
    setTimeout(() => setCopiedSecret(false), 2000);
  }

  async function enable(e: React.FormEvent) {
    e.preventDefault();
    if (!isValidTotpInput(enrollCode) || busy) return;
    setBusy("enable");
    setEnrollError(null);
    try {
      const res = await fetch("/api/account/2fa/enable", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code: enrollCode }),
      });
      const body = (await res.json().catch(() => null)) as {
        error?: string;
        recoveryCodes?: string[];
      } | null;
      if (!res.ok || !Array.isArray(body?.recoveryCodes)) {
        setEnrollError(
          twoFactorErrorMessage(
            body?.error,
            "Could not enable two-factor authentication. Please try again.",
          ),
        );
        return;
      }
      setStatus((prev) => ({
        ...prev,
        enabled: true,
        enabledAt: new Date().toISOString(),
        recoveryCodesRemaining: body.recoveryCodes!.length,
      }));
      setEnrollment(null);
      setEnrollCode("");
      setRecoveryCodes(body.recoveryCodes);
      toast.success("Two-factor authentication enabled.");
      router.refresh();
    } catch {
      setEnrollError("Could not reach the server. Please try again.");
    } finally {
      setBusy(null);
    }
  }

  function cancelSetup() {
    setEnrollment(null);
    setEnrollCode("");
    setEnrollError(null);
    setSetupError(null);
  }

  function openProof(action: ProofAction) {
    setProofAction(action);
    setProofPassword("");
    setProofCode("");
    setProofError(null);
  }

  function closeProof() {
    setProofAction(null);
    setProofPassword("");
    setProofCode("");
    setProofError(null);
  }

  async function submitProof(e: React.FormEvent) {
    e.preventDefault();
    if (!proofAction || !canProof || busy) return;
    const payload: { currentPassword?: string; code?: string } = {};
    if (status.hasPassword && proofPassword) payload.currentPassword = proofPassword;
    if (proofCode.trim()) payload.code = proofCode.trim();
    if (!payload.currentPassword && !payload.code) return;

    setBusy(proofAction);
    setProofError(null);
    try {
      const res = await fetch(
        proofAction === "disable"
          ? "/api/account/2fa/disable"
          : "/api/account/2fa/recovery-codes/regenerate",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      const body = (await res.json().catch(() => null)) as {
        error?: string;
        recoveryCodes?: string[];
      } | null;
      if (!res.ok) {
        setProofError(
          twoFactorErrorMessage(
            body?.error,
            "Could not confirm it's you. Please try again.",
          ),
        );
        return;
      }
      if (proofAction === "disable") {
        setStatus((prev) => ({
          ...prev,
          enabled: false,
          enabledAt: null,
          recoveryCodesRemaining: 0,
        }));
        toast.success("Two-factor authentication disabled.");
      } else if (Array.isArray(body?.recoveryCodes)) {
        setStatus((prev) => ({
          ...prev,
          recoveryCodesRemaining: body.recoveryCodes!.length,
        }));
        setRecoveryCodes(body.recoveryCodes);
        toast.success("Recovery codes regenerated.");
      }
      closeProof();
      router.refresh();
    } catch {
      setProofError("Could not reach the server. Please try again.");
    } finally {
      setBusy(null);
    }
  }

  function dismissRecoveryCodes() {
    setRecoveryCodes(null);
    router.refresh();
  }

  if (recoveryCodes) {
    return <RecoveryCodesPanel codes={recoveryCodes} onDone={dismissRecoveryCodes} />;
  }

  return (
    <div className="space-y-4">
      {enrollment && qrSvg ? (
        <div
          className="space-y-4 rounded-lg border border-border p-4"
          data-testid="two-factor-enrollment"
        >
          <div>
            <h3 className="text-[14px] font-semibold">Set up your authenticator app</h3>
            <p className="mt-1 max-w-prose text-[12.5px] text-muted-foreground">
              Scan this QR code with an authenticator app such as 1Password, Bitwarden,
              Google Authenticator or Authy, or enter the setup key manually.
            </p>
          </div>

          <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
            <div
              role="img"
              aria-label="QR code for authenticator setup"
              data-testid="two-factor-qr"
              className="mx-auto w-[168px] shrink-0 rounded-lg border border-border bg-white p-2 [&_svg]:block [&_svg]:h-auto [&_svg]:w-full sm:mx-0"
              dangerouslySetInnerHTML={{ __html: qrSvg }}
            />
            <div className="min-w-0 flex-1 space-y-2">
              <p className="text-[12px] font-medium text-muted-foreground">Setup key</p>
              <div className="flex items-center gap-2 rounded-md border border-border bg-muted/40 px-3 py-2">
                <code
                  className="min-w-0 flex-1 font-mono text-[12.5px] break-words tracking-wide"
                  data-testid="two-factor-setup-key"
                >
                  {groupSecret(enrollment.secret)}
                </code>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => void copySetupKey()}
                  aria-label="Copy setup key"
                  title="Copy setup key"
                  data-testid="two-factor-copy-key"
                >
                  {copiedSecret ? (
                    <Check className="size-3.5" aria-hidden="true" />
                  ) : (
                    <Copy className="size-3.5" aria-hidden="true" />
                  )}
                </Button>
              </div>
              <p className="text-[12px] text-muted-foreground">
                Account: <span className="font-mono">{enrollment.account}</span> · Time-based
                (TOTP, 30 seconds)
              </p>
            </div>
          </div>

          <form onSubmit={enable} className="space-y-3 border-t border-border pt-4">
            <div className="grid max-w-xs gap-2">
              <Label htmlFor="setup-code" className="text-[13px]">
                Verification code
              </Label>
              <Input
                id="setup-code"
                name="code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                autoCorrect="off"
                spellCheck={false}
                required
                maxLength={6}
                value={enrollCode}
                onChange={(e) => {
                  setEnrollError(null);
                  setEnrollCode(formatTotpInput(e.target.value));
                }}
                placeholder="000000"
                aria-invalid={enrollError ? true : undefined}
                data-testid="two-factor-enable-code"
                className="text-center font-mono text-[16px] tracking-[0.3em]"
              />
              <p className="text-[12px] text-muted-foreground">
                Enter the 6-digit code shown in your app to confirm.
              </p>
            </div>
            {enrollError && (
              <Alert
                variant="destructive"
                id="two-factor-enroll-error"
                data-testid="two-factor-enroll-error"
              >
                <AlertDescription className="text-[12.5px]">{enrollError}</AlertDescription>
              </Alert>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                type="submit"
                size="sm"
                disabled={!isValidTotpInput(enrollCode) || busy === "enable"}
                data-testid="two-factor-enable-submit"
              >
                {busy === "enable" ? "Verifying…" : "Verify and enable"}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={cancelSetup}
                disabled={busy === "enable"}
              >
                Cancel
              </Button>
            </div>
          </form>
        </div>
      ) : (
        <div className="space-y-4 rounded-lg border border-border p-4" data-testid="two-factor-status">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="flex items-center gap-2 text-[14px] font-semibold">
                  <ShieldCheck className="size-4 text-muted-foreground" aria-hidden="true" />
                  Authenticator app (TOTP)
                </h3>
                {status.enabled ? (
                  <Badge
                    variant="outline"
                    className="border-up-text/30 text-[11px] font-medium text-up-text"
                    data-testid="two-factor-status-badge"
                  >
                    Enabled
                  </Badge>
                ) : (
                  <Badge
                    variant="outline"
                    className="text-[11px] font-medium text-muted-foreground"
                    data-testid="two-factor-status-badge"
                  >
                    Not enabled
                  </Badge>
                )}
              </div>
              <p className="max-w-prose text-[12.5px] text-muted-foreground">
                {status.enabled
                  ? "A 6-digit code from your authenticator app is required each time you sign in with your password or GitHub."
                  : "Add a second sign-in step using a standard time-based one-time password (TOTP). Generate a secret, scan the QR code with any authenticator app, and confirm a 6-digit code to turn it on."}
              </p>
              {status.enabled && (
                <p className="text-[12px] text-muted-foreground" data-testid="two-factor-meta">
                  {enabledDate ? `Enabled ${enabledDate} · ` : ""}
                  {status.recoveryCodesRemaining} recovery{" "}
                  {status.recoveryCodesRemaining === 1 ? "code" : "codes"} remaining
                </p>
              )}
              {status.enabled && status.recoveryCodesRemaining === 0 && (
                <p className="text-[12px] text-pending-text">
                  You have no recovery codes left. Regenerate them so you don&apos;t get
                  locked out.
                </p>
              )}
            </div>
            {!status.enabled && (
              <Button
                type="button"
                size="sm"
                onClick={() => void startSetup()}
                disabled={busy === "setup"}
                className="self-start sm:shrink-0"
                data-testid="two-factor-setup-button"
              >
                {busy === "setup" ? "Preparing…" : "Set up two-factor authentication"}
              </Button>
            )}
          </div>

          {setupError && (
            <Alert
              variant="destructive"
              data-testid="two-factor-setup-error"
            >
              <AlertDescription className="text-[12.5px]">{setupError}</AlertDescription>
            </Alert>
          )}

          {status.enabled && (
            <div className="flex flex-wrap gap-2 border-t border-border pt-4">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => openProof("regenerate")}
                disabled={proofAction !== null || busy !== null}
                data-testid="two-factor-regenerate-button"
              >
                Regenerate recovery codes
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                onClick={() => openProof("disable")}
                disabled={proofAction !== null || busy !== null}
                data-testid="two-factor-disable-button"
              >
                Disable two-factor authentication
              </Button>
            </div>
          )}
        </div>
      )}

      {proofAction && (
        <div
          className="space-y-4 rounded-lg border border-border p-4"
          data-testid="two-factor-proof-panel"
        >
          <div>
            <h3 className="text-[14px] font-semibold">
              {proofAction === "disable"
                ? "Disable two-factor authentication"
                : "Regenerate recovery codes"}
            </h3>
            <p className="mt-1 max-w-prose text-[12.5px] text-muted-foreground">
              {proofAction === "disable"
                ? "This removes the second sign-in step and invalidates all recovery codes. Confirm it's you to continue."
                : "This invalidates your existing recovery codes and shows a new set once. Confirm it's you to continue."}
            </p>
          </div>

          <form onSubmit={submitProof} className="space-y-3">
            {status.hasPassword && (
              <>
                <div className="grid max-w-sm gap-2">
                  <Label htmlFor="proof-password" className="text-[13px]">
                    Current password
                  </Label>
                  <Input
                    id="proof-password"
                    type="password"
                    autoComplete="current-password"
                    value={proofPassword}
                    onChange={(e) => {
                      setProofError(null);
                      setProofPassword(e.target.value);
                    }}
                    placeholder="••••••••"
                    data-testid="two-factor-proof-password"
                  />
                </div>
                <div className="flex max-w-sm items-center gap-3 text-[11px] tracking-wide text-muted-foreground uppercase">
                  <span className="h-px flex-1 bg-border" />
                  or
                  <span className="h-px flex-1 bg-border" />
                </div>
              </>
            )}
            <div className="grid max-w-sm gap-2">
              <Label htmlFor="proof-code" className="text-[13px]">
                Authenticator or recovery code
              </Label>
              <Input
                id="proof-code"
                type="text"
                inputMode="text"
                autoComplete="one-time-code"
                autoCorrect="off"
                spellCheck={false}
                value={proofCode}
                onChange={(e) => {
                  setProofError(null);
                  setProofCode(
                    e.target.value
                      .toUpperCase()
                      .replace(/[^A-Z0-9-]/g, "")
                      .slice(0, 11),
                  );
                }}
                placeholder="123456 or XXXXX-XXXXX"
                className="font-mono"
                data-testid="two-factor-proof-code"
              />
              <p className="text-[12px] text-muted-foreground">
                {status.hasPassword
                  ? "Use your password, or a code from your authenticator app / a recovery code."
                  : "You sign in with GitHub, so confirm with a code from your authenticator app or a recovery code."}
              </p>
            </div>
            {proofError && (
              <Alert variant="destructive" data-testid="two-factor-proof-error">
                <AlertDescription className="text-[12.5px]">{proofError}</AlertDescription>
              </Alert>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                type="submit"
                size="sm"
                variant={proofAction === "disable" ? "destructive" : "default"}
                disabled={!canProof || busy === proofAction}
                data-testid="two-factor-proof-submit"
              >
                {busy === proofAction
                  ? proofAction === "disable"
                    ? "Disabling…"
                    : "Regenerating…"
                  : proofAction === "disable"
                    ? "Disable two-factor"
                    : "Regenerate codes"}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={closeProof}
                disabled={busy === proofAction}
              >
                Cancel
              </Button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

function RecoveryCodesPanel({
  codes,
  onDone,
}: {
  codes: string[];
  onDone: () => void;
}) {
  const [copied, setCopied] = useState(false);

  async function copyAll() {
    const ok = await copyText(codes.join("\n"));
    if (!ok) {
      toast.error("Could not copy the codes. Select and copy them manually.");
      return;
    }
    setCopied(true);
    toast.success("Recovery codes copied.");
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div
      className="space-y-4 rounded-lg border border-border p-4"
      data-testid="two-factor-recovery-codes"
    >
      <div className="space-y-1">
        <h3 className="flex items-center gap-2 text-[14px] font-semibold">
          <KeyRound className="size-4 text-muted-foreground" aria-hidden="true" />
          Save your recovery codes
        </h3>
        <p className="max-w-prose text-[12.5px] text-muted-foreground">
          Each code can be used once to sign in if you lose access to your authenticator app.{" "}
          <span className="font-medium text-foreground">They won&apos;t be shown again.</span>
        </p>
      </div>

      <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 rounded-md border border-border bg-muted/40 p-3 font-mono text-[12.5px] sm:text-[13px]">
        {codes.map((code) => (
          <div
            key={code}
            className="rounded px-1.5 py-0.5 tracking-wide whitespace-nowrap"
            data-testid="recovery-code"
          >
            {code}
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => void copyAll()}>
          {copied ? (
            <Check className="size-3.5" aria-hidden="true" />
          ) : (
            <Copy className="size-3.5" aria-hidden="true" />
          )}
          {copied ? "Copied" : "Copy all"}
        </Button>
        <Button type="button" size="sm" onClick={onDone} data-testid="recovery-codes-done">
          I&apos;ve saved these codes
        </Button>
      </div>
    </div>
  );
}
