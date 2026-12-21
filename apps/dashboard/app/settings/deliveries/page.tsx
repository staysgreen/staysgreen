import { redirect } from "next/navigation";
import {
  apiFetch,
  type Monitor,
  type NotificationChannel,
  type NotificationDeliveriesPage,
} from "@/lib/api";
import { getActiveWorkspace } from "@/lib/active-workspace";
import { getSessionToken } from "@/lib/session";
import {
  buildDeliveryQuery,
  parseDeliverySearchParams,
} from "@/lib/delivery-format";
import NotificationDeliveries from "@/components/notification-deliveries";
import { Card } from "@staysgreen/ui";

export const dynamic = "force-dynamic";

const PAGE_LIMIT = 20;

export default async function DeliveriesSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const token = await getSessionToken();
  if (!token) redirect("/login");

  const { workspace } = await getActiveWorkspace();
  if (!workspace) redirect("/workspaces");

  const sp = await searchParams;
  const filters = parseDeliverySearchParams(sp);
  const query = buildDeliveryQuery(filters, PAGE_LIMIT, 0);

  const [deliveriesRes, channelsRes, monitorsRes] = await Promise.all([
    apiFetch(`/v1/notification-deliveries?${query}`),
    apiFetch("/v1/notification-channels"),
    apiFetch("/v1/monitors"),
  ]);

  if (deliveriesRes.status === 401) redirect("/login");

  const page = deliveriesRes.ok
    ? ((await deliveriesRes.json()) as NotificationDeliveriesPage)
    : null;
  const initialError = deliveriesRes.ok
    ? null
    : deliveriesRes.status === 403
      ? "You don't have access to this workspace's deliveries."
      : `The API returned ${deliveriesRes.status} while loading deliveries.`;
  const channels = channelsRes.ok
    ? ((await channelsRes.json()) as NotificationChannel[]).map((c) => ({
        id: c.id,
        name: c.name,
      }))
    : [];
  const monitors = monitorsRes.ok
    ? ((await monitorsRes.json()) as Monitor[]).map((m) => ({
        id: m.id,
        name: m.name,
      }))
    : [];

  const canRetry = workspace.role !== "viewer";

  return (
    <div>
      <div className="mb-4">
        <h2 className="text-[18px] font-semibold">Notification deliveries</h2>
        <p className="mt-1 text-[13px] text-muted-foreground">
          Every notification sent through your channels, newest first. Retry
          failed deliveries without waiting for the next incident.
        </p>
      </div>
      <Card className="py-0">
        <NotificationDeliveries
          initialDeliveries={page?.deliveries ?? []}
          initialHasMore={page?.hasMore ?? false}
          initialError={initialError}
          initialFilters={filters}
          channels={channels}
          monitors={monitors}
          showFilters
          canRetry={canRetry}
          limit={PAGE_LIMIT}
        />
      </Card>
    </div>
  );
}
