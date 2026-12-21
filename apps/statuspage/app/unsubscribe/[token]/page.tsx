import type { Metadata } from "next";
import "./../../status.css";
import { forwardedClientHeaders } from "../../server-ip";

export const metadata: Metadata = { title: "Unsubscribe" };

const API_URL = process.env.API_URL ?? "http://localhost:3000";

export const dynamic = "force-dynamic";

export default async function UnsubscribePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <UnsubscribeResult token={token} />;
}

async function UnsubscribeResult({ token }: { token: string }) {
  let state: "unsubscribed" | "invalid" = "invalid";
  try {
    // One-click unsubscribe: the e-mail link is the bearer credential, so a
    // plain GET (this SSR page) exercising the idempotent unsubscribe endpoint
    // is the simplest safe flow — no forms, no client JS.
    const res = await fetch(`${API_URL}/v1/public/subscriptions/${encodeURIComponent(token)}/unsubscribe`, {
      method: "POST",
      cache: "no-store",
      headers: await forwardedClientHeaders(),
    });
    if (res.ok) state = "unsubscribed";
  } catch {
    state = "invalid";
  }

  return (
    <main id="main-content" tabIndex={-1} className="sp-container">
      <div className={`sp-result ${state === "unsubscribed" ? "sp-result-ok" : "sp-result-plain"}`}>
        <h1 className="sp-title">{state === "unsubscribed" ? "You've been unsubscribed" : "Link invalid"}</h1>
        <p className="sp-muted">
          {state === "unsubscribed"
            ? "You will no longer receive status update e-mails. You can re-subscribe any time on the status page."
            : "This unsubscribe link doesn't match an active subscription."}
        </p>
      </div>
    </main>
  );
}
