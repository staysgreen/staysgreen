"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

export interface AccountSession {
  id: string;
  device: string;
  ip: string | null;
  createdAt: string;
  lastSeenAt: string;
  current: boolean;
}

export function SessionsList({ sessions }: { sessions: AccountSession[] }) {
  const router = useRouter();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [revokingOthers, setRevokingOthers] = useState(false);

  async function revoke(id: string) {
    setBusyId(id);
    const res = await fetch(`/api/account/sessions/${id}`, { method: "DELETE" });
    setBusyId(null);
    if (!res.ok) {
      toast.error("Could not revoke that session.");
      return;
    }
    toast.success("Session revoked.");
    router.refresh();
  }

  async function revokeOthers() {
    setRevokingOthers(true);
    const res = await fetch("/api/account/sessions/revoke-others", { method: "POST" });
    setRevokingOthers(false);
    if (!res.ok) {
      toast.error("Could not sign out the other devices.");
      return;
    }
    toast.success("Other devices signed out.");
    router.refresh();
  }

  const hasOthers = sessions.some((session) => !session.current);

  return (
    <div className="space-y-3">
      <ul className="divide-y divide-border rounded-lg border border-border">
        {sessions.map((session) => (
          <li key={session.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="flex items-center gap-2 text-[13.5px] font-medium">
                {session.device}
                {session.current && (
                  <span className="rounded-full border border-border px-2 py-0.5 text-[11px] font-medium text-up-text">
                    This device
                  </span>
                )}
              </p>
              <p className="mt-1 text-[12px] text-muted-foreground">
                Last active {session.lastSeenAt}
                {session.ip ? ` · ${session.ip}` : ""}
              </p>
              <p className="text-[12px] text-muted-foreground">Signed in {session.createdAt}</p>
            </div>
            {!session.current && (
              <Button
                variant="outline"
                size="sm"
                disabled={busyId === session.id}
                onClick={() => revoke(session.id)}
              >
                {busyId === session.id ? "Revoking…" : "Revoke"}
              </Button>
            )}
          </li>
        ))}
        {sessions.length === 0 && (
          <li className="p-4 text-[13px] text-muted-foreground">No active sessions found.</li>
        )}
      </ul>
      <Button
        variant="outline"
        size="sm"
        disabled={!hasOthers || revokingOthers}
        onClick={revokeOthers}
      >
        {revokingOthers ? "Signing out…" : "Sign out other devices"}
      </Button>
    </div>
  );
}
