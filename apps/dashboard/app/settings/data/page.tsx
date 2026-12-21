import { redirect } from "next/navigation";
import { getActiveWorkspace } from "@/lib/active-workspace";
import { DataTransfer } from "./data-transfer";

export const dynamic = "force-dynamic";

export default async function DataSettingsPage() {
  const { workspace } = await getActiveWorkspace();
  if (!workspace) redirect("/workspaces");
  if (workspace.role !== "owner" && workspace.role !== "admin") {
    redirect("/settings/general");
  }

  return (
    <div>
      <div className="mb-4">
        <h2 className="text-[18px] font-semibold">Import &amp; export</h2>
        <p className="mt-1 text-[13px] text-muted-foreground">
          Back up or move the configuration of {workspace.name}: workspace settings,
          monitors, notification channels, status pages and maintenance windows.
        </p>
      </div>
      <DataTransfer />
    </div>
  );
}
