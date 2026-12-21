"use client";

import { useId, useState } from "react";

/**
 * Shared subscribe form (double opt-in). Posts to the statuspage app's
 * same-origin `/api/subscribe` proxy; the API intentionally answers
 * identically whether the address is new, pending or already subscribed.
 *
 * The designer passes `preview` so submitting shows the success state without
 * touching the network.
 */
export function ThemeSubscribeForm({
  slug,
  preview = false,
}: {
  slug: string;
  preview?: boolean;
}) {
  const inputId = useId();
  const titleId = useId();
  const errorId = useId();
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "success" | "error">("idle");
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (preview) {
      setState("success");
      setEmail("");
      return;
    }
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

  return (
    <section className="spt-subscribe" aria-labelledby={titleId}>
      <h2 id={titleId} className="spt-subscribe-title">
        Subscribe to updates
      </h2>
      <p className="spt-subscribe-desc">
        Get an e-mail when this status page reports incidents or recoveries.
      </p>
      {state === "success" ? (
        <p className="spt-subscribe-success" role="status">
          Check your inbox to confirm your subscription.
        </p>
      ) : (
        <form className="spt-subscribe-form" onSubmit={onSubmit}>
          <label htmlFor={inputId} className="spt-sr-only">
            E-mail address
          </label>
          <input
            id={inputId}
            className="spt-subscribe-input"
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
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
          />
          <button
            className="spt-subscribe-button"
            type="submit"
            disabled={state === "sending"}
            aria-busy={state === "sending" || undefined}
          >
            {state === "sending" ? "Subscribing…" : "Subscribe"}
          </button>
        </form>
      )}
      {error ? (
        <p id={errorId} className="spt-subscribe-error" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}
