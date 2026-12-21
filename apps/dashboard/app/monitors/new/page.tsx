import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionToken } from "@/lib/session";
import MonitorForm from "./monitor-form";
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
  title: "New monitor",
};

export const dynamic = "force-dynamic";

export default async function NewMonitorPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const token = await getSessionToken();
  if (!token) redirect("/login");
  const sp = await searchParams;
  const rawTemplate = sp.template;
  const templateId = typeof rawTemplate === "string" ? rawTemplate : null;

  return (
    <div className="mx-auto max-w-xl px-4 py-10">
      <Breadcrumb className="mb-4">
        <BreadcrumbList>
          <BreadcrumbItem>
            <BreadcrumbLink href="/">Monitors</BreadcrumbLink>
          </BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem>
            <BreadcrumbPage>New monitor</BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>

      <h1 className="mb-6 text-[22px] font-semibold leading-none">
        New monitor
      </h1>

      <Card>
        <CardContent className="py-6">
          <MonitorForm initialTemplateId={templateId} />
        </CardContent>
      </Card>
    </div>
  );
}
