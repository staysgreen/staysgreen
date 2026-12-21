import type { Metadata } from "next";
import "./../../status.css";
import { forwardedClientHeaders } from "../../server-ip";

export const metadata: Metadata = { title: "Subscription confirmed" };

const API_URL = process.env.API_URL ?? "http://localhost:3000";

export const dynamic = "force-dynamic";

export default async function ConfirmPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <ConfirmResult token={token} />;
}

async function ConfirmResult({ token }: { token: string }) {
  let state: "confirmed" | "already_confirmed" | "unsubscribed" | "invalid" = "invalid";
  try {
    const res = await fetch(`${API_URL}/v1/public/subscriptions/${encodeURIComponent(token)}/confirm`, {
      method: "GET",
      cache: "no-store",
      headers: await forwardedClientHeaders(),
    });
    if (res.ok) {
      const body = (await res.json()) as { state?: string };
      if (body.state === "confirmed" || body.state === "already_confirmed" || body.state === "unsubscribed") {
        state = body.state;
      }
    }
  } catch {
    state = "invalid";
  }

  const copy = {
    confirmed: {
      title: "Subscription confirmed",
      detail: "You'll get an e-mail on this status page's incidents and recoveries.",
    },
    already_confirmed: {
      title: "You're already subscribed",
      detail: "This e-mail address was already confirmed for updates.",
    },
    unsubscribed: {
      title: "Subscription unavailable",
      detail: "This e-mail address has unsubscribed. Subscribe again from the status page to re-enable updates.",
    },
    invalid: {
      title: "Link invalid or expired",
      detail: "This confirmation link doesn't match an active subscription. Subscribe again from the status page.",
    },
  }[state];

  return (
    <main id="main-content" tabIndex={-1} className="sp-container">
      <div className={`sp-result ${state === "confirmed" || state === "already_confirmed" ? "sp-result-ok" : "sp-result-plain"}`}>
        <h1 className="sp-title">{copy.title}</h1>
        <p className="sp-muted">{copy.detail}</p>
      </div>
    </main>
  );
}
