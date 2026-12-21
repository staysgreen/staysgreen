import Link from "next/link";
import { Button } from "@staysgreen/ui";
import { CheckCircle2, Mail } from "lucide-react";
import type { AccountProfile } from "@/lib/account";
import { ResendVerification } from "./resend-verification";

export function VerifyEmailStatus({
  account,
  emailAvailable,
}: {
  account: AccountProfile | null;
  emailAvailable: boolean;
}) {
  if (!account) {
    return (
      <div className="text-center">
        <div className="mx-auto mb-3 flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <Mail className="size-5" aria-hidden />
        </div>
        <h1 className="text-[17px] font-semibold">Verify your e-mail</h1>
        <p className="mt-2 text-[13px] text-muted-foreground">
          Open the verification link from your e-mail to verify your address.
          To request a new link, log in first.
        </p>
        <div className="mt-5 flex flex-col gap-2">
          <Button asChild className="w-full">
            <Link href="/login?next=/verify-email">Log in</Link>
          </Button>
        </div>
      </div>
    );
  }

  if (account.emailVerified) {
    return (
      <div className="text-center">
        <div className="mx-auto mb-3 flex size-10 items-center justify-center rounded-full bg-up/10 text-up-text">
          <CheckCircle2 className="size-5" aria-hidden />
        </div>
        <h1 className="text-[17px] font-semibold">E-mail verified</h1>
        <p className="mt-2 text-[13px] text-muted-foreground">
          <span className="font-mono text-foreground">{account.email}</span> is
          verified.
        </p>
        <div className="mt-5 flex flex-col gap-2">
          <Button asChild className="w-full">
            <Link href="/">Go to dashboard</Link>
          </Button>
          <Button asChild variant="ghost" className="w-full">
            <Link href="/account">Account settings</Link>
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="text-center">
      <div className="mx-auto mb-3 flex size-10 items-center justify-center rounded-full bg-pending/10 text-pending-text">
        <Mail className="size-5" aria-hidden />
      </div>
      <h1 className="text-[17px] font-semibold">Verify your e-mail</h1>
      <p className="mt-2 text-[13px] text-muted-foreground">
        {emailAvailable ? (
          <>
            We sent a verification link to{" "}
            <span className="font-mono text-foreground">{account.email}</span>.
            Open it to verify your address. The link is valid for 24 hours.
          </>
        ) : (
          <>
            <span className="font-mono text-foreground">{account.email}</span> is
            not verified yet. E-mail delivery is not configured on this server,
            so a verification link cannot be sent.
          </>
        )}
      </p>
      <div className="mt-5 text-left">
        <ResendVerification emailAvailable={emailAvailable} />
      </div>
      <p className="mt-4 text-center text-[13px] text-muted-foreground">
        <Link
          href="/account"
          className="underline-offset-4 hover:text-foreground hover:underline focus-visible:underline focus-visible:outline-none"
        >
          Back to account settings
        </Link>
      </p>
    </div>
  );
}
