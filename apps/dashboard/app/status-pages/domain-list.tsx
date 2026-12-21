"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button, Input, Separator } from "@staysgreen/ui";
import { ConfirmAction } from "@/components/confirm-action";
import { copyText } from "@/lib/clipboard";
import { Copy, RotateCw } from "lucide-react";

export function CreateDomain({
  statusPageId,
  refresh,
}: {
  statusPageId: string;
  /** Optional local refetch (used by the designer, which owns domain state). */
  refresh?: () => void;
}) {
  const router = useRouter();
  const [domain, setDomain] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const res = await fetch(`/api/status-pages/${statusPageId}/domains`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ domain }),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      toast.error(
        body.error === "domain_in_use"
          ? "This domain is already used by another status page."
          : body.error === "domain_already_added"
            ? "This domain is already added to this page."
            : "Invalid domain.",
      );
      setBusy(false);
      return;
    }
    setDomain("");
    setBusy(false);
    toast.success("Domain added.");
    router.refresh();
    refresh?.();
  }

  return (
    <form onSubmit={submit} className="flex items-start gap-2">
      <Input
        required
        value={domain}
        onChange={(e) => setDomain(e.target.value)}
        placeholder="status.customer.com"
        aria-label="Custom domain"
        className="flex-1 font-mono text-[13px]"
      />
      <Button type="submit" variant="outline" size="sm" disabled={busy} className="h-9">
        {busy ? "..." : "Add domain"}
      </Button>
    </form>
  );
}

interface DomainRow {
  id: string;
  domain: string;
  status: string;
  verificationToken: string;
  lastError: string | null;
}

export function DomainList({
  statusPageId,
  domains,
  refresh,
}: {
  statusPageId: string;
  domains: DomainRow[];
  /** Optional local refetch (used by the designer, which owns domain state). */
  refresh?: () => void;
}) {
  const router = useRouter();
  const [busyId, setBusyId] = useState<string | null>(null);

  async function verify(domainId: string) {
    setBusyId(domainId);
    const res = await fetch(`/api/status-pages/${statusPageId}/domains/${domainId}`, {
      method: "POST",
    });
    setBusyId(null);
    if (!res.ok) {
      toast.error("Could not check the DNS records. Please try again.");
    } else {
      const body = (await res.json().catch(() => ({}))) as { status?: string };
      if (body.status === "verified") {
        toast.success("Domain verified.");
      } else {
        toast.error(
          "Domain not verified yet — check the DNS TXT record and try again.",
        );
      }
    }
    router.refresh();
    refresh?.();
  }

  async function remove(domainId: string) {
    setBusyId(domainId);
    const res = await fetch(`/api/status-pages/${statusPageId}/domains/${domainId}`, {
      method: "DELETE",
    });
    setBusyId(null);
    if (!res.ok) {
      toast.error("Could not remove the domain. Please try again.");
      return;
    }
    toast.success("Domain removed.");
    router.refresh();
    refresh?.();
  }

  async function copyToken(domainId: string, token: string) {
    if (await copyText(token)) {
      toast.success("Verification token copied.");
    } else {
      toast.error("Could not copy the verification token.");
    }
  }

  if (domains.length === 0) {
    return (
      <p className="mt-3 text-[12.5px] text-muted-foreground">
        No custom domains yet.
      </p>
    );
  }

  return (
    <div className="mt-3">
      {domains.map((d, i) => (
        <div key={d.id}>
          {i > 0 && <Separator className="my-3" />}
          <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <span className="min-w-0 break-all font-mono text-[13px] font-medium">
                {d.domain}
              </span>
              <span
                className={`inline-flex shrink-0 items-center gap-1.5 text-[12px] ${
                  d.status === "verified"
                    ? "text-up-text"
                    : d.status === "failed"
                      ? "text-down-text"
                      : "text-pending-text"
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`size-1.5 rounded-full ${
                    d.status === "verified"
                      ? "bg-up"
                      : d.status === "failed"
                        ? "bg-down"
                        : "bg-pending"
                  }`}
                />
                {d.status}
              </span>
            </div>
            <span className="ml-auto inline-flex shrink-0 gap-1.5">
              {d.status !== "verified" && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busyId === d.id}
                  onClick={() => verify(d.id)}
                  aria-label={`Verify domain ${d.domain}`}
                >
                  <RotateCw className="size-3" />
                  {busyId === d.id ? "..." : "Verify"}
                </Button>
              )}
              <ConfirmAction
                trigger={
                  <Button
                    variant="destructive"
                    size="sm"
                    disabled={busyId === d.id}
                    aria-label={`Remove domain ${d.domain}`}
                  >
                    Remove
                  </Button>
                }
                title="Remove this domain?"
                description={`The status page will stop being served from ${d.domain}.`}
                confirmLabel="Remove"
                onConfirm={() => remove(d.id)}
              />
            </span>
          </div>
          {d.lastError && (
            <div className="mt-1 break-words text-[12px] text-muted-foreground">
              last error: {d.lastError}
            </div>
          )}
          {d.status !== "verified" && (
            <div className="mt-2 space-y-1.5 text-[12px] text-muted-foreground">
              <div>
                <div>TXT name:</div>
                <code className="block break-all font-mono text-[11.5px]">
                  _monitoring-verify.{d.domain}
                </code>
              </div>
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span>token:</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={() => copyToken(d.id, d.verificationToken)}
                  >
                    <Copy className="size-3" />
                    copy
                  </Button>
                </div>
                <code className="block break-all font-mono text-[11.5px]">
                  {d.verificationToken}
                </code>
              </div>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
