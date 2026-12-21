"use client";

import { useState } from "react";

/**
 * Subscribe to status page updates (double opt-in).
 *
 * Posts to the same-origin Next route handler (`/api/subscribe`) which proxies
 * to the public API. The API intentionally answers identically whether the
 * e-mail is new, already pending or already subscribed — the message below is
 * generic on purpose and never reveals existing subscriptions.
 */
export function SubscribeForm({ slug }: { slug: string }) {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "success" | "error">("idle");
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setState("sending");
    setError(null);
    try {
      const res = await fetch("/api/subscribe", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ slug, email }),
      });
      if (res.ok) {
        setState("success");
        setEmail("");
      } else {
        setState("error");
        setError(
          res.status === 429
            ? "Too many requests — please try again in a minute."
            : "Could not subscribe — please check the e-mail address and try again.",
        );
      }
    } catch {
      setState("error");
      setError("Could not subscribe — please try again later.");
    }
  }

  if (state === "success") {
    return (
      <div className="sp-subscribe">
        <h2 className="sp-section-title">Subscribe to updates</h2>
        <p className="sp-subscribe-success" role="status">
          Check your inbox to confirm your subscription.
        </p>
      </div>
    );
  }

  return (
    <div className="sp-subscribe">
      <h2 className="sp-section-title">Subscribe to updates</h2>
      <p className="sp-muted">Get an e-mail when this status page reports incidents or recoveries.</p>
      <form className="sp-subscribe-form" onSubmit={onSubmit} noValidate={false}>
        <input
          className="sp-subscribe-input"
          type="email"
          name="email"
          autoComplete="email"
          inputMode="email"
          placeholder="you@example.com"
          required
          maxLength={255}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          disabled={state === "sending"}
          aria-label="E-mail address"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "sp-subscribe-error" : undefined}
        />
        <button
          className="sp-subscribe-button"
          type="submit"
          disabled={state === "sending"}
          aria-busy={state === "sending" || undefined}
        >
          {state === "sending" ? "Subscribing…" : "Subscribe"}
        </button>
      </form>
      {error ? (
        <p id="sp-subscribe-error" className="sp-subscribe-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
