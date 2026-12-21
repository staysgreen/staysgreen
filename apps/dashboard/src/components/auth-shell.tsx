import type { ReactNode } from "react";
import { Card, CardContent } from "@staysgreen/ui";
import { BrandLockup, BrandWordmark } from "./brand";

/** Centered single-card layout shared by the auth / account-security screens. */
export function AuthShell({
  children,
  logo = "lockup",
}: {
  children: ReactNode;
  /** Wordmark is the full light/dark logo asset; lockup pairs the mark + label. */
  logo?: "lockup" | "wordmark";
}) {
  return (
    <div className="flex min-h-[calc(100vh-56px)] flex-col items-center justify-center px-4 py-16">
      <div className="mb-6 flex flex-col items-center gap-2.5">
        {logo === "wordmark" ? <BrandWordmark /> : <BrandLockup size={28} vertical />}
      </div>
      <Card className="w-full max-w-sm">
        <CardContent className="py-6">{children}</CardContent>
      </Card>
    </div>
  );
}
