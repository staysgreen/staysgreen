import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { apiFetch, type StatusPage } from "@/lib/api";
import { getSessionToken } from "@/lib/session";
import StatusPageActions from "@/components/status-page-actions";
import { StatusPagesPageSkeleton } from "@/components/skeletons";
import {
  Button,
  Card,
  CardContent,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@staysgreen/ui";
import { Plus } from "lucide-react";

export const metadata: Metadata = {
  title: "Status pages",
};

export const dynamic = "force-dynamic";

export default function StatusPagesPage() {
  return (
    <Suspense fallback={<StatusPagesPageSkeleton />}>
      <StatusPagesContent />
    </Suspense>
  );
}

async function StatusPagesContent() {
  const token = await getSessionToken();
  if (!token) redirect("/login");

  const res = await apiFetch("/v1/status-pages");
  if (res.status === 401) redirect("/login");
  const pages = res.ok ? ((await res.json()) as StatusPage[]) : [];

  const publicUrlBase = process.env.STATUSPAGE_PUBLIC_URL ?? "";

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:py-10">
      {/* Page head: tight title + summary, actions right (same as Monitors) */}
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-[22px] font-semibold leading-none">
            Status pages
          </h1>
          <p className="mt-2 text-[13px] text-muted-foreground">
            {pages.length} {pages.length === 1 ? "page" : "pages"}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link href="/status-pages/new">
            <Button size="sm">
              <Plus data-icon="inline-start" />
              New status page
            </Button>
          </Link>
        </div>
      </div>

      {pages.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-16 text-center">
            <p className="text-sm text-muted-foreground">
              No status pages yet.
            </p>
            <Link href="/status-pages/new">
              <Button size="sm">
                <Plus data-icon="inline-start" />
                Create your first status page
              </Button>
            </Link>
          </CardContent>
        </Card>
      ) : (
        <>
      {/* Mobile: one card per page, actions wrap under the metadata */}
      <div className="space-y-2 sm:hidden">
        {pages.map((page) => (
          <div
            key={page.id}
            className="rounded-lg border border-border bg-card px-3 py-3"
          >
            <Link
              href={`/status-pages/${page.id}`}
              className="text-[14px] font-medium hover:underline"
            >
              {page.name}
            </Link>
            <p className="mt-1 truncate font-mono text-[12px] text-muted-foreground">
              {publicUrlBase ? `${publicUrlBase}/${page.slug}` : `/${page.slug}`}
            </p>
            <p className="mt-1 text-[11.5px] text-muted-foreground">
              {page.monitorIds.length} monitor
              {page.monitorIds.length === 1 ? "" : "s"} · created{" "}
              {new Date(page.createdAt).toISOString().slice(0, 10)}
            </p>
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              <StatusPageActions
                page={page}
                publicUrlBase={publicUrlBase}
                compact
              />
            </div>
          </div>
        ))}
      </div>

      <Card className="hidden py-0 sm:block">
          <Table aria-label="Status pages">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="pl-4">Name</TableHead>
                <TableHead>URL</TableHead>
                <TableHead className="hidden w-[90px] sm:table-cell">Monitors</TableHead>
                <TableHead className="hidden w-[110px] sm:table-cell">Created</TableHead>
                <TableHead className="w-[380px] pr-4 text-right">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pages.map((page) => (
                <TableRow key={page.id}>
                  <TableCell className="py-2.5 pl-4 font-medium">
                    <Link
                      href={`/status-pages/${page.id}`}
                      className="transition-colors hover:underline"
                    >
                      {page.name}
                    </Link>
                  </TableCell>
                  <TableCell className="max-w-[260px] py-2.5 font-mono text-[12.5px] text-muted-foreground">
                    {publicUrlBase ? (
                      <a
                        href={`${publicUrlBase}/${page.slug}`}
                        target="_blank"
                        rel="noreferrer"
                        className="block truncate transition-colors hover:text-foreground hover:underline"
                        title={`${publicUrlBase}/${page.slug}`}
                      >
                        {publicUrlBase}/{page.slug}
                      </a>
                    ) : (
                      <span className="font-mono">/{page.slug}</span>
                    )}
                  </TableCell>
                  <TableCell className="hidden py-2.5 font-mono text-[12.5px] text-muted-foreground sm:table-cell">
                    {page.monitorIds.length}
                  </TableCell>
                  <TableCell className="hidden py-2.5 font-mono text-[12.5px] text-muted-foreground sm:table-cell">
                    {new Date(page.createdAt).toISOString().slice(0, 10)}
                  </TableCell>
                  <TableCell className="py-2.5 pr-4 text-right">
                    <StatusPageActions page={page} publicUrlBase={publicUrlBase} compact />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
        </>
      )}
    </div>
  );
}
