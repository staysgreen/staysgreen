/**
 * Dashboard e-mail settings API: SMTP test-send + workspace suppression list.
 * Credentials/config never leave the server — only a boolean status and
 * machine-readable failure codes are returned.
 */
import { Hono } from "hono";
import pino from "pino";
import type { Mailer } from "@staysgreen/mailer";
import { sendEmail, testEmailMessage } from "@staysgreen/mailer";
import type { Repos } from "./repositories";
import type { AppEnv } from "./app";
import { canManage } from "./roles";
import { audit } from "./audit";
import { parseSuppressionListQuery } from "./subscriber-admin";
import { createEmailSuppressionSchema } from "./validation";

const logger = pino({ level: process.env.LOG_LEVEL ?? "info" });

/** Mounted at `/v1/email`. */
export function createEmailRoutes(repos: Repos, mailer: Mailer | null): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  routes.get("/status", async (c) => {
    const user = await repos.getUserById(c.get("userId"));
    return c.json({
      configured: Boolean(mailer),
      recipient: user?.email ?? null,
    });
  });

  /** Sends a branded test message to the signed-in user's own address. */
  routes.post("/test", async (c) => {
    if (!mailer) return c.json({ ok: false, error: "smtp_not_configured" }, 503);
    const user = await repos.getUserById(c.get("userId"));
    if (!user) return c.json({ ok: false, error: "not_found" }, 404);
    const workspace = await repos.getWorkspace(c.get("workspaceId")).catch(() => null);
    const message = testEmailMessage({
      recipientEmail: user.email,
      workspaceName: workspace?.name ?? null,
    });
    const result = await sendEmail(mailer, user.email, message);
    if (!result.ok) {
      logger.warn(
        { workspaceId: c.get("workspaceId"), error: result.error },
        "test e-mail delivery failed",
      );
      await audit(
        c,
        repos,
        "email.test_failed",
        { type: "email" },
        { email: user.email, error: result.error ?? "delivery_failed" },
      );
      return c.json({ ok: false, error: result.error ?? "delivery_failed" }, 502);
    }
    await audit(c, repos, "email.test_sent", { type: "email" }, { email: user.email });
    return c.json({ ok: true });
  });

  return routes;
}

/** Mounted at `/v1/email-suppressions`. */
export function createEmailSuppressionRoutes(repos: Repos): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  routes.get("/", async (c) => {
    const parsed = parseSuppressionListQuery(c.req.query());
    if (!parsed.ok) return c.json({ error: parsed.error }, 400);
    const { q, limit, offset } = parsed.value;
    const page = await repos.listEmailSuppressions(c.get("workspaceId"), { q, limit, offset });
    return c.json({ ...page, q: q ?? null, limit, offset });
  });

  routes.post("/", async (c) => {
    if (!canManage(c.get("role"))) return c.json({ error: "forbidden" }, 403);
    const body = createEmailSuppressionSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) {
      return c.json({ error: "invalid_body", details: body.error.flatten() }, 400);
    }
    const { suppression, created } = await repos.addEmailSuppression({
      workspaceId: c.get("workspaceId"),
      email: body.data.email,
      reason: body.data.reason ?? "manual",
      createdBy: c.get("userId"),
    });
    if (created) {
      await audit(
        c,
        repos,
        "email_suppression.created",
        { type: "email_suppression", id: suppression.id },
        { email: suppression.email, reason: suppression.reason },
      );
    }
    return c.json(suppression, created ? 201 : 200);
  });

  routes.delete("/:id", async (c) => {
    if (!canManage(c.get("role"))) return c.json({ error: "forbidden" }, 403);
    const id = c.req.param("id");
    if (!id) return c.json({ error: "invalid_id" }, 400);
    const existing = await repos.getEmailSuppression(c.get("workspaceId"), id);
    if (!existing) return c.json({ error: "not_found" }, 404);
    const deleted = await repos.deleteEmailSuppression(c.get("workspaceId"), id);
    if (!deleted) return c.json({ error: "not_found" }, 404);
    await audit(
      c,
      repos,
      "email_suppression.deleted",
      { type: "email_suppression", id },
      { email: existing.email, reason: existing.reason },
    );
    return c.json({ deleted: true });
  });

  return routes;
}
