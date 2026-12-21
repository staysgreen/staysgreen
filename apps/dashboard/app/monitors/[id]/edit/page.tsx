import type { Metadata } from "next";
import Link from "next/link";
import { apiFetch, type Monitor } from "@/lib/api";
import MonitorForm from "../../new/monitor-form";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
  Card,
  CardContent,
} from "@staysgreen/ui";

export const metadata: Metadata = {
  title: "Edit monitor",
};

export const dynamic = "force-dynamic";

export default async function EditMonitorPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const res = await apiFetch(`/v1/monitors/${id}`);

  if (res.status === 401) {
    return (
      <div className="mx-auto max-w-xl px-4 py-10">
        <p className="text-sm text-down-text">Session expired.</p>
        <Link href="/login" className="text-sm underline underline-offset-4">
          Log in →
        </Link>
      </div>
    );
  }
  if (!res.ok) {
    return (
      <div className="mx-auto max-w-xl px-4 py-10">
        <p className="text-sm text-muted-foreground">Monitor not found.</p>
        <Link href="/" className="text-sm underline underline-offset-4">
          ← Back
        </Link>
      </div>
    );
  }

  const monitor = (await res.json()) as Monitor;

  return (
    <div className="mx-auto max-w-xl px-4 py-10">
      <Breadcrumb className="mb-4">
        <BreadcrumbList>
          <BreadcrumbItem>
            <BreadcrumbLink href="/">Monitors</BreadcrumbLink>
          </BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem>
            <BreadcrumbLink href={`/monitors/${monitor.id}`}>
              {monitor.name}
            </BreadcrumbLink>
          </BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem>
            <BreadcrumbPage>Edit</BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>

      <h1 className="mb-6 text-[22px] font-semibold leading-none">
        Edit monitor
      </h1>

      <Card>
        <CardContent className="py-6">
          <MonitorForm monitor={monitor} />
        </CardContent>
      </Card>
    </div>
  );
}
