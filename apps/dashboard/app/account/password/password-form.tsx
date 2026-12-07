"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const ERROR_MESSAGES: Record<string, string> = {
  current_password_required: "Enter your current password.",
  invalid_current_password: "That current password is not correct.",
  invalid_body: "Use a password with at least 8 characters.",
};

export function PasswordForm({ hasPassword }: { hasPassword: boolean }) {
  const router = useRouter();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);

  const mismatch = confirm.length > 0 && next !== confirm;
  const tooShort = next.length > 0 && next.length < 8;
  const canSubmit =
    !busy &&
    next.length >= 8 &&
    next === confirm &&
    (!hasPassword || current.length > 0);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    const res = await fetch("/api/account/password", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ...(hasPassword ? { currentPassword: current } : {}),
        newPassword: next,
      }),
    });
    setBusy(false);
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      toast.error(
        (body?.error && ERROR_MESSAGES[body.error]) ??
          "Could not update your password. Please try again.",
      );
      return;
    }
    setCurrent("");
    setNext("");
    setConfirm("");
    toast.success(hasPassword ? "Password changed." : "Password set.");
    router.refresh();
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4 rounded-lg border border-border p-4">
      {hasPassword && (
        <div className="grid max-w-md gap-2">
          <Label htmlFor="current-password">Current password</Label>
          <Input
            id="current-password"
            type="password"
            autoComplete="current-password"
            required
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
          />
        </div>
      )}
      <div className="grid max-w-md gap-2">
        <Label htmlFor="new-password">New password</Label>
        <Input
          id="new-password"
          type="password"
          autoComplete="new-password"
          required
          minLength={8}
          maxLength={200}
          value={next}
          onChange={(e) => setNext(e.target.value)}
        />
        <p className="text-[12px] text-muted-foreground">At least 8 characters.</p>
        {tooShort && <p className="text-[12px] text-down-text">Use at least 8 characters.</p>}
      </div>
      <div className="grid max-w-md gap-2">
        <Label htmlFor="confirm-password">Confirm new password</Label>
        <Input
          id="confirm-password"
          type="password"
          autoComplete="new-password"
          required
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
        />
        {mismatch && <p className="text-[12px] text-down-text">Passwords do not match.</p>}
      </div>
      <div>
        <Button type="submit" size="sm" disabled={!canSubmit}>
          {busy ? "Saving…" : hasPassword ? "Change password" : "Set password"}
        </Button>
      </div>
    </form>
  );
}
