"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function ProfileForm({ email, name }: { email: string; name: string }) {
  const router = useRouter();
  const [value, setValue] = useState(name);
  const [busy, setBusy] = useState(false);

  const trimmed = value.trim();
  const dirty = trimmed !== name;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!trimmed || !dirty) return;
    setBusy(true);
    const res = await fetch("/api/account/me", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: trimmed }),
    });
    setBusy(false);
    if (!res.ok) {
      toast.error("Could not update your profile. Please try again.");
      return;
    }
    setValue(trimmed);
    toast.success("Profile updated.");
    router.refresh();
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4 rounded-lg border border-border p-4">
      <div className="grid max-w-md gap-2">
        <Label htmlFor="account-email">E-mail</Label>
        <Input id="account-email" value={email} readOnly disabled />
        <p className="text-[12px] text-muted-foreground">
          Changing your e-mail is not supported yet.
        </p>
      </div>
      <div className="grid max-w-md gap-2">
        <Label htmlFor="account-name">Display name</Label>
        <Input
          id="account-name"
          required
          maxLength={100}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="Ada Lovelace"
        />
      </div>
      <div>
        <Button type="submit" size="sm" disabled={busy || !dirty || !trimmed}>
          {busy ? "Saving…" : "Save"}
        </Button>
      </div>
    </form>
  );
}
