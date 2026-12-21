"use client";

import { useEffect, useRef, useState } from "react";
import { Plus, Search, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import {
  Button,
  Card,
  CardContent,
  Input,
  Label,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@staysgreen/ui";
import { ConfirmAction } from "@/components/confirm-action";
import {
  buildSuppressionsQuery,
  suppressionErrorMessage,
  type EmailSuppression,
  type EmailSuppressionsResponse,
} from "@/lib/email-settings";
import { formatSubscriberDate } from "@/lib/subscribers";

export function SuppressionManager({
  initial,
  canManage,
}: {
  initial: EmailSuppressionsResponse | null;
  canManage: boolean;
}) {
  const [data, setData] = useState<EmailSuppressionsResponse | null>(initial);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [reason, setReason] = useState("");
  const [adding, setAdding] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [busyId, setBusyId] = useState<string | null>(null);
  const lastQuery = useRef(initial ? "" : "__unloaded__");
  const requestSeq = useRef(0);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query.trim()), 280);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    const q = debouncedQuery;
    if (q === lastQuery.current && reloadToken === 0) return;
    const seq = ++requestSeq.current;
    setLoading(true);
    setListError(null);
    fetch(`/api/email-suppressions?${buildSuppressionsQuery(q)}`, { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) throw new Error("load_failed");
        const body = (await res.json()) as EmailSuppressionsResponse;
        if (seq !== requestSeq.current) return;
        lastQuery.current = q;
        setData(body);
      })
      .catch(() => {
        if (seq !== requestSeq.current) return;
        setListError("Could not load the suppression list. Please try again.");
      })
      .finally(() => {
        if (seq === requestSeq.current) setLoading(false);
      });
  }, [debouncedQuery, reloadToken]);

  function refresh() {
    setReloadToken((n) => n + 1);
  }

  async function add(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = email.trim();
    if (!trimmed) {
      setFormError("Enter an e-mail address to suppress.");
      return;
    }
    setAdding(true);
    setFormError(null);
    try {
      const res = await fetch("/api/email-suppressions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: trimmed, ...(reason.trim() ? { reason: reason.trim() } : {}) }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setFormError(suppressionErrorMessage(body.error));
        return;
      }
      toast.success(
        res.status === 201 ? "Address added to the suppression list." : "Address was already suppressed.",
      );
      setEmail("");
      setReason("");
      refresh();
    } catch {
      setFormError("Network error. Please try again.");
    } finally {
      setAdding(false);
    }
  }

  async function remove(row: EmailSuppression) {
    setBusyId(row.id);
    try {
      const res = await fetch(`/api/email-suppressions/${encodeURIComponent(row.id)}`, {
        method: "DELETE",
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(suppressionErrorMessage(body.error));
        return;
      }
      toast.success(`${row.email} removed from the suppression list.`);
      refresh();
    } catch {
      toast.error("Network error. Please try again.");
    } finally {
      setBusyId(null);
    }
  }

  const items = data?.items ?? [];
  const total = data?.total ?? 0;
  const hasSearch = debouncedQuery.length > 0;

  return (
    <div className="space-y-4">
      {canManage ? (
        <form onSubmit={add} className="space-y-2">
          <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_180px_auto] sm:items-end">
            <div className="grid gap-1.5">
              <Label htmlFor="suppression-email">E-mail address</Label>
              <Input
                id="suppression-email"
                type="email"
                required
                maxLength={255}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="bounced@example.com"
                disabled={adding}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="suppression-reason">Reason (optional)</Label>
              <Input
                id="suppression-reason"
                maxLength={100}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="manual"
                disabled={adding}
              />
            </div>
            <Button type="submit" size="sm" disabled={adding || !email.trim()}>
              <Plus data-icon="inline-start" />
              {adding ? "Adding…" : "Add suppression"}
            </Button>
          </div>
          {formError && (
            <p className="text-[12px] text-down-text" role="alert">
              {formError}
            </p>
          )}
          <p className="text-[12px] text-muted-foreground">
            Normalized to lowercase. Suppressed addresses are skipped for status-page subscriber
            notifications, weekly digests and monitor alert e-mails in this workspace.
          </p>
        </form>
      ) : (
        <p className="text-[12px] text-muted-foreground">
          Read-only view — workspace owners and admins can add or remove suppressions.
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[12.5px] text-muted-foreground" data-testid="suppression-count">
          {total} suppressed address{total === 1 ? "" : "es"}
        </p>
        <div className="relative w-full sm:w-[240px]">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search suppressions…"
            aria-label="Search suppression list"
            className="h-8 pl-8 pr-8 text-[13px]"
          />
          {query && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => setQuery("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          )}
        </div>
      </div>

      {listError && !data ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
            <p className="text-sm text-muted-foreground">{listError}</p>
            <Button variant="outline" size="sm" onClick={refresh}>
              Try again
            </Button>
          </CardContent>
        </Card>
      ) : items.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-2 py-12 text-center">
            <p className="text-sm font-medium">
              {hasSearch ? "No suppressions match your search" : "No suppressed addresses"}
            </p>
            <p className="max-w-sm text-[13px] text-muted-foreground">
              {hasSearch
                ? "Try a different e-mail fragment."
                : "Add addresses that should never receive automated e-mails from this workspace."}
            </p>
            {hasSearch && (
              <Button variant="outline" size="sm" onClick={() => setQuery("")}>
                Clear search
              </Button>
            )}
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="space-y-2 md:hidden">
            {items.map((row) => (
              <div
                key={row.id}
                data-testid="suppression-card"
                className="rounded-lg border border-border bg-card px-3 py-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="min-w-0 font-mono text-[12.5px] [overflow-wrap:anywhere]">{row.email}</p>
                  {canManage && (
                    <ConfirmAction
                      trigger={
                        <Button variant="ghost" size="sm" disabled={busyId === row.id}>
                          <Trash2 data-icon="inline-start" />
                          Remove
                        </Button>
                      }
                      title="Remove this suppression?"
                      description={`Automated e-mails to ${row.email} will be delivered again. Make sure the address is usable first.`}
                      confirmLabel="Remove"
                      onConfirm={() => remove(row)}
                    />
                  )}
                </div>
                <p className="mt-1.5 text-[11.5px] text-muted-foreground">
                  {row.reason} · added {formatSubscriberDate(row.createdAt)} ·{" "}
                  {row.createdByEmail ?? (row.createdBy ? "user" : "automatic")}
                </p>
              </div>
            ))}
          </div>

          <Card className={`hidden py-0 md:block ${loading ? "opacity-70 transition-opacity" : ""}`}>
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="pl-4">E-mail</TableHead>
                  <TableHead className="w-[120px]">Reason</TableHead>
                  <TableHead className="w-[210px]">Added / by</TableHead>
                  {canManage && (
                    <TableHead className="w-[110px] pr-4 text-right">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((row) => (
                  <TableRow key={row.id} data-testid="suppression-row">
                    <TableCell className="max-w-[230px] py-2.5 pl-4 font-mono text-[12.5px]">
                      <span className="block truncate" title={row.email}>
                        {row.email}
                      </span>
                    </TableCell>
                    <TableCell className="py-2.5 text-[12.5px]">{row.reason}</TableCell>
                    <TableCell className="py-2.5 text-[12.5px] text-muted-foreground">
                      <span className="block">{formatSubscriberDate(row.createdAt)}</span>
                      <span className="block max-w-[180px] truncate text-[11.5px]">
                        {row.createdByEmail ?? (row.createdBy ? "user" : "Automatic (SMTP bounce)")}
                      </span>
                    </TableCell>
                    {canManage && (
                      <TableCell className="whitespace-nowrap py-2.5 pr-4 text-right">
                        <ConfirmAction
                          trigger={
                            <Button variant="ghost" size="sm" disabled={busyId === row.id}>
                              <Trash2 data-icon="inline-start" />
                              Remove
                            </Button>
                          }
                          title="Remove this suppression?"
                          description={`Automated e-mails to ${row.email} will be delivered again. Make sure the address is usable first.`}
                          confirmLabel="Remove"
                          onConfirm={() => remove(row)}
                        />
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
        </>
      )}

      {data && total > items.length && (
        <p className="text-[11.5px] text-muted-foreground">
          Showing the first {items.length} of {total} entries — refine the search to narrow it down.
        </p>
      )}
      {listError && data && (
        <p className="text-[12px] text-down-text" role="alert">
          {listError}
        </p>
      )}
    </div>
  );
}
