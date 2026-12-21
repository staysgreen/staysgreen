"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  Button,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@staysgreen/ui";

export function InviteForm({
  workspaceId,
  autoFocus = false,
}: {
  workspaceId: string;
  /** Onboarding deep link (?invite=1#invite) focuses the e-mail input. */
  autoFocus?: boolean;
}) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("member");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const emailRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (autoFocus) emailRef.current?.focus();
  }, [autoFocus]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    const res = await fetch(`/api/workspaces/${workspaceId}/invites`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, role }),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      const message =
        body.error === "already_a_member"
          ? "This user is already a member of the workspace."
          : "Could not send the invitation. Please try again.";
      setError(message);
      toast.error(message);
      setBusy(false);
      return;
    }
    setEmail("");
    setBusy(false);
    toast.success(`Invitation sent to ${email}.`);
    router.refresh();
  }

  return (
    <form onSubmit={submit} aria-busy={busy || undefined}>
      {error && (
        <p
          role="alert"
          className="mb-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-[12.5px] text-destructive"
        >
          {error}
        </p>
      )}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
        <Input
          ref={emailRef}
          required
          type="email"
          autoFocus={autoFocus}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="teammate@example.com"
          aria-label="Invite e-mail"
          aria-invalid={error ? true : undefined}
          className="sm:flex-[2] font-mono text-[13px]"
        />
        <Select value={role} onValueChange={setRole}>
          <SelectTrigger
            aria-label="Invite role"
            className="w-full sm:w-[130px] sm:flex-none"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="admin">Admin</SelectItem>
            <SelectItem value="member">Member</SelectItem>
            <SelectItem value="viewer">Viewer</SelectItem>
          </SelectContent>
        </Select>
        <Button type="submit" disabled={busy} aria-busy={busy || undefined} className="sm:flex-none">
          {busy ? "Inviting…" : "Invite"}
        </Button>
      </div>
    </form>
  );
}
