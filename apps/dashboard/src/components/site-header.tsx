import Link from "next/link";
import { TopNav } from "./top-nav";
import { PaletteTrigger } from "./command-palette";
import { NotificationBell } from "./notification-bell";
import { MobileNav } from "./mobile-nav";
import { UserMenu } from "./user-menu";
import { VerifyEmailBanner } from "./verify-email-banner";
import { WorkspaceSwitcher } from "./workspace-switcher";
import { BrandHeaderLockup } from "./brand";
import { apiFetch, normalizeWorkspaces } from "@/lib/api";
import { getWorkspaceId } from "@/lib/session";

/** Slim Vercel-style top bar: StaysGreen lockup, mono product name, hairline border. */
export async function SiteHeader() {
  const [selected, res, meRes] = await Promise.all([
    getWorkspaceId(),
    apiFetch("/v1/workspaces"),
    apiFetch("/v1/auth/me"),
  ]);
  const workspaces = res.ok ? normalizeWorkspaces(await res.json()) : [];
  const active =
    (selected && workspaces.find((w) => w.id === selected)) || workspaces[0];
  const me = meRes.ok
    ? ((await meRes.json()) as { email?: string; emailVerified?: boolean })
    : null;

  return (
    <header className="sticky top-0 z-40 border-b border-border bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/80">
      <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-2 px-3 sm:gap-4 sm:px-4">
        <div className="flex min-w-0 items-center gap-1.5 sm:gap-4 md:gap-6">
          <MobileNav workspaces={workspaces} activeId={active?.id ?? null} />
          <Link href="/" className="flex shrink-0 items-center gap-2.5">
            <BrandHeaderLockup />
          </Link>
          <TopNav />
          <WorkspaceSwitcher
            workspaces={workspaces}
            activeId={active?.id ?? null}
          />
        </div>

        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          <div className="hidden sm:block">
            <PaletteTrigger />
          </div>
          <NotificationBell />
          <UserMenu email={me?.email} />
        </div>
      </div>
      {me?.emailVerified === false && <VerifyEmailBanner />}
    </header>
  );
}
