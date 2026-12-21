import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { apiFetch } from "@/lib/api";
import { getActiveWorkspace } from "@/lib/active-workspace";
import { getSessionToken } from "@/lib/session";
import { SettingsNav } from "./settings-nav";

export const metadata: Metadata = {
  title: "Settings",
};

export const dynamic = "force-dynamic";

export default async function SettingsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const token = await getSessionToken();
  if (!token) redirect("/login");

  const { workspace } = await getActiveWorkspace();
  if (!workspace) redirect("/workspaces");

  const canManage = workspace.role === "owner" || workspace.role === "admin";
  const mcpRes = await apiFetch("/v1/mcp/meta");
  const mcpEnabled = mcpRes.ok;

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:py-10">
      <div className="mb-6">
        <h1 className="text-[22px] font-semibold leading-none">Settings</h1>
        <p className="mt-2 text-[13px] text-muted-foreground">
          {workspace.name} · your role: {workspace.role}
        </p>
      </div>

      <div className="grid grid-cols-1 gap-6 md:grid-cols-[200px_minmax(0,1fr)] md:gap-8">
        <div className="min-w-0 max-w-full">
          <SettingsNav canManage={canManage} mcpEnabled={mcpEnabled} />
        </div>
        <div className="min-w-0 max-w-full">{children}</div>
      </div>
    </div>
  );
}
