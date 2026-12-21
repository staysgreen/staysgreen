import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { apiFetch } from "@/lib/api";
import { getAccountProfile } from "@/lib/account";
import { SessionsList, type AccountSession } from "./sessions-list";

export const metadata: Metadata = {
  title: "Sessions",
};

export const dynamic = "force-dynamic";

interface ApiSession {
  id: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  userAgent: string | null;
  ip: string | null;
  current: boolean;
}

function formatDate(iso: string): string {
  // Fixed timezone keeps server and client markup identical.
  return `${new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(new Date(iso))} UTC`;
}

function describeDevice(userAgent: string | null): string {
  if (!userAgent) return "Unknown device";
  const ua = userAgent.toLowerCase();
  let browser = "Browser";
  if (ua.includes("edg/")) browser = "Edge";
  else if (ua.includes("firefox/")) browser = "Firefox";
  else if (ua.includes("chrome/") || ua.includes("crios/")) browser = "Chrome";
  else if (ua.includes("safari/")) browser = "Safari";

  let os = "Unknown OS";
  if (ua.includes("windows")) os = "Windows";
  else if (ua.includes("android")) os = "Android";
  else if (ua.includes("iphone") || ua.includes("ipad") || ua.includes("ios")) os = "iOS";
  else if (ua.includes("mac os")) os = "macOS";
  else if (ua.includes("linux")) os = "Linux";

  return `${browser} on ${os}`;
}

export default async function AccountSessionsPage() {
  const account = await getAccountProfile();
  if (!account) redirect("/login");

  const res = await apiFetch("/v1/auth/sessions");
  const raw = res.ok ? ((await res.json()) as ApiSession[]) : [];
  const sessions: AccountSession[] = raw.map((session) => ({
    id: session.id,
    device: describeDevice(session.userAgent),
    ip: session.ip,
    createdAt: formatDate(session.createdAt),
    lastSeenAt: formatDate(session.lastSeenAt),
    current: session.current,
  }));

  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-[18px] font-semibold">Sessions</h2>
        <p className="mt-1 text-[13px] text-muted-foreground">
          Devices signed in to your account. Revoke anything you don&apos;t recognise.
        </p>
      </div>
      <SessionsList sessions={sessions} />
    </section>
  );
}
