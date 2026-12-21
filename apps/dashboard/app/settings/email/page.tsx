import { redirect } from "next/navigation";
import { apiFetch } from "@/lib/api";
import { getActiveWorkspace } from "@/lib/active-workspace";
import type { EmailSuppressionsResponse } from "@/lib/email-settings";
import {
  Badge,
  Card,
  CardContent,
  CardHeader,
  MicroLabel,
} from "@staysgreen/ui";
import { TestEmailButton } from "./test-email-button";
import { SuppressionManager } from "./suppression-manager";

export const dynamic = "force-dynamic";

export default async function EmailSettingsPage() {
  const { workspace } = await getActiveWorkspace();
  if (!workspace) redirect("/workspaces");
  const canManage = workspace.role === "owner" || workspace.role === "admin";

  const [statusRes, suppressionsRes] = await Promise.all([
    apiFetch("/v1/email/status"),
    apiFetch("/v1/email-suppressions?limit=100&offset=0"),
  ]);
  const status = statusRes.ok
    ? ((await statusRes.json()) as { configured: boolean; recipient: string | null })
    : { configured: false, recipient: null };
  const suppressions = suppressionsRes.ok
    ? ((await suppressionsRes.json()) as EmailSuppressionsResponse)
    : null;

  return (
    <div className="space-y-4">
      <div className="mb-2">
        <h2 className="text-[18px] font-semibold">E-mail</h2>
        <p className="mt-1 text-[13px] text-muted-foreground">
          Deliverability settings for invites, digests, subscriber notifications and monitor alerts
          in {workspace.name}.
        </p>
      </div>

      <Card>
        <CardHeader>
          <MicroLabel className="block">Delivery status</MicroLabel>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[13.5px] font-medium" data-testid="email-status-label">
              {status.configured ? "SMTP configured" : "E-mail disabled"}
            </span>
            <Badge
              variant="outline"
              className={`h-5 rounded-full px-2 text-[11px] ${
                status.configured
                  ? "border-up/30 bg-up/10 text-up-text"
                  : "border-border bg-muted/60 text-muted-foreground"
              }`}
            >
              {status.configured ? "Ready" : "Not configured"}
            </Badge>
          </div>
          {status.configured ? (
            <p className="text-[12.5px] text-muted-foreground">
              Outgoing e-mail is enabled through the server&apos;s SMTP configuration. Send a
              branded test message to your own account e-mail to verify delivery.
            </p>
          ) : (
            <p
              className="rounded-md border border-border bg-muted/40 px-3 py-2 text-[12px] text-muted-foreground"
              data-testid="email-status-disabled"
            >
              E-mail is disabled on this server because SMTP_HOST is not set. Invites, digests,
              subscriber notifications, monitor alerts and test messages will not be sent until
              SMTP is configured and the API/worker are restarted.
            </p>
          )}
          <TestEmailButton configured={status.configured} recipient={status.recipient} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <MicroLabel className="block">Suppression list</MicroLabel>
        </CardHeader>
        <CardContent>
          {suppressions ? (
            <SuppressionManager initial={suppressions} canManage={canManage} />
          ) : (
            <p className="text-[12px] text-muted-foreground">
              The suppression list could not be loaded. Reload the page to try again.
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
