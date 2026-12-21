/**
 * Workspace-scoped status-page subscriber administration (dashboard).
 *
 * Mounted at `/v1/status-pages/:id/subscribers`. Reads are available to any
 * workspace member; mutations + CSV export require admin+. Responses never
 * include subscriber bearer tokens.
 */
import { Hono, type Context } from "hono";
import pino from "pino";
import type { Mailer } from "@staysgreen/mailer";
import {
  publicPageUrl,
  sendEmail,
  subscribeEmailMessage,
  subscriptionUrl,
} from "@staysgreen/mailer";
import type { Repos } from "./repositories";
import type { AppEnv } from "./app";
import type { RateLimiter } from "./rate-limit";
import { canManage } from "./roles";
import { audit } from "./audit";
import {
  deriveSubscriberStatus,
  parseSubscriberListQuery,
  subscribersToCsv,
} from "./subscriber-admin";

const logger = pino({ level: process.env.LOG_LEVEL ?? "info" });

export interface SubscriberRouteOptions {
  mailer: Mailer | null;
  statuspagePublicUrl?: string | null;
  resendLimiter: RateLimiter;
}

/** Safe projection for API responses: never includes the subscriber token. */
function presentSubscriber(row: {
  id: string;
  statusPageId: string;
  email: string;
  confirmedAt: Date | null;
  unsubscribedAt: Date | null;
  createdAt: Date;
}) {
  return {
    id: row.id,
    statusPageId: row.statusPageId,
    email: row.email,
    status: deriveSubscriberStatus(row),
    confirmedAt: row.confirmedAt,
    unsubscribedAt: row.unsubscribedAt,
    createdAt: row.createdAt,
  };
}

export function createSubscriberRoutes(repos: Repos, options: SubscriberRouteOptions): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  const resendLimiter = options.resendLimiter;
  const mailer = options.mailer;
  const base = options.statuspagePublicUrl ?? null;

  async function ownedPage(c: Context<AppEnv>) {
    const id = c.req.param("id");
    if (!id) return null;
    const page = await repos.getStatusPageById(id);
    if (!page || page.workspaceId !== c.get("workspaceId")) return null;
    return page;
  }

  routes.get("/", async (c) => {
    const page = await ownedPage(c);
    if (!page) return c.json({ error: "not_found" }, 404);
    const parsed = parseSubscriberListQuery(c.req.query());
    if (!parsed.ok) return c.json({ error: parsed.error }, 400);
    const { status, q, limit, offset } = parsed.value;
    const [rows, counts, total] = await Promise.all([
      repos.listStatusPageSubscribers(page.id, { status, q, limit, offset }),
      repos.countStatusPageSubscribers(page.id),
      repos.countStatusPageSubscribersFiltered(page.id, { status, q }),
    ]);
    return c.json({
      items: rows.map(presentSubscriber),
      total,
      counts,
      status,
      q: q ?? null,
      limit,
      offset,
    });
  });

  routes.get("/export", async (c) => {
    if (!canManage(c.get("role"))) return c.json({ error: "forbidden" }, 403);
    const page = await ownedPage(c);
    if (!page) return c.json({ error: "not_found" }, 404);
    const parsed = parseSubscriberListQuery(c.req.query());
    if (!parsed.ok) return c.json({ error: parsed.error }, 400);
    const { status, q } = parsed.value;
    const rows = await repos.listStatusPageSubscribersForExport(page.id, { status, q });
    const csv = subscribersToCsv(
      rows.map((row) => ({
        email: row.email,
        status: deriveSubscriberStatus(row),
        confirmedAt: row.confirmedAt,
        unsubscribedAt: row.unsubscribedAt,
        createdAt: row.createdAt,
      })),
    );
    await audit(
      c,
      repos,
      "status_page_subscribers.exported",
      { type: "status_page", id: page.id },
      { slug: page.slug, status, q: q ?? null, count: rows.length },
    );
    const day = new Date().toISOString().slice(0, 10);
    return c.body(csv, 200, {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${page.slug}-subscribers-${day}.csv"`,
    });
  });

  routes.post("/:subscriberId/resend-confirmation", async (c) => {
    if (!canManage(c.get("role"))) return c.json({ error: "forbidden" }, 403);
    const page = await ownedPage(c);
    if (!page) return c.json({ error: "not_found" }, 404);
    const subscriberId = c.req.param("subscriberId");
    if (!subscriberId) return c.json({ error: "invalid_id" }, 400);
    const subscriber = await repos.getStatusPageSubscriber(page.id, subscriberId);
    if (!subscriber) return c.json({ error: "not_found" }, 404);

    const status = deriveSubscriberStatus(subscriber);
    if (status === "confirmed") return c.json({ error: "already_confirmed" }, 409);
    if (status === "unsubscribed") return c.json({ error: "unsubscribed" }, 409);
    if (!mailer) return c.json({ error: "smtp_not_configured" }, 503);

    const confirmUrl = subscriptionUrl(base, subscriber.token, "confirm");
    const unsubscribeUrl = subscriptionUrl(base, subscriber.token, "unsubscribe");
    if (!confirmUrl) return c.json({ error: "statuspage_url_not_configured" }, 503);

    if (await repos.isEmailSuppressed?.(page.workspaceId, subscriber.email)) {
      return c.json({ error: "email_suppressed" }, 409);
    }

    const key = `${page.workspaceId}:${page.id}:${subscriber.id}`;
    const decision = await resendLimiter.consume(key);
    if (!decision.allowed) {
      c.header("Retry-After", String(decision.retryAfterSeconds));
      return c.json({ error: "rate_limited" }, 429);
    }

    const message = subscribeEmailMessage({
      pageName: page.name,
      pageUrl: publicPageUrl(base, page.slug),
      confirmUrl,
      unsubscribeUrl,
    });
    const result = await sendEmail(mailer, subscriber.email, message);
    if (!result.ok) {
      logger.warn(
        { statusPageId: page.id, subscriberId: subscriber.id, error: result.error },
        "subscriber confirmation resend failed",
      );
      if (result.hardBounce && page.workspaceId && repos.addEmailSuppression) {
        await Promise.resolve(
          repos.addEmailSuppression({
            workspaceId: page.workspaceId,
            email: subscriber.email,
            reason: "hard_bounce",
            createdBy: null,
          }),
        ).catch(() => undefined);
      }
      return c.json({ ok: false, error: result.error ?? "delivery_failed" }, 502);
    }

    await audit(
      c,
      repos,
      "status_page_subscriber.confirmation_resent",
      { type: "status_page_subscriber", id: subscriber.id },
      { email: subscriber.email, statusPageId: page.id, slug: page.slug },
    );
    return c.json({ ok: true });
  });

  routes.post("/:subscriberId/unsubscribe", async (c) => {
    if (!canManage(c.get("role"))) return c.json({ error: "forbidden" }, 403);
    const page = await ownedPage(c);
    if (!page) return c.json({ error: "not_found" }, 404);
    const subscriberId = c.req.param("subscriberId");
    if (!subscriberId) return c.json({ error: "invalid_id" }, 400);
    const subscriber = await repos.getStatusPageSubscriber(page.id, subscriberId);
    if (!subscriber) return c.json({ error: "not_found" }, 404);

    const wasUnsubscribed = Boolean(subscriber.unsubscribedAt);
    const updated = await repos.unsubscribeStatusPageSubscriber(page.id, subscriber.id);
    if (!updated) return c.json({ error: "not_found" }, 404);
    if (!wasUnsubscribed) {
      await audit(
        c,
        repos,
        "status_page_subscriber.unsubscribed",
        { type: "status_page_subscriber", id: subscriber.id },
        { email: subscriber.email, statusPageId: page.id, slug: page.slug },
      );
    }
    return c.json({ ok: true, subscriber: presentSubscriber(updated) });
  });

  routes.delete("/:subscriberId", async (c) => {
    if (!canManage(c.get("role"))) return c.json({ error: "forbidden" }, 403);
    const page = await ownedPage(c);
    if (!page) return c.json({ error: "not_found" }, 404);
    const subscriberId = c.req.param("subscriberId");
    if (!subscriberId) return c.json({ error: "invalid_id" }, 400);
    const subscriber = await repos.getStatusPageSubscriber(page.id, subscriberId);
    if (!subscriber) return c.json({ error: "not_found" }, 404);
    const deleted = await repos.deleteStatusPageSubscriber(page.id, subscriber.id);
    if (!deleted) return c.json({ error: "not_found" }, 404);
    await audit(
      c,
      repos,
      "status_page_subscriber.deleted",
      { type: "status_page_subscriber", id: subscriber.id },
      { email: subscriber.email, statusPageId: page.id, slug: page.slug },
    );
    return c.json({ deleted: true });
  });

  return routes;
}
