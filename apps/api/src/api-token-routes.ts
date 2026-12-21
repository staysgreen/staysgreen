import { Hono } from "hono";
import { z } from "zod";
import { audit } from "./audit";
import type { AppEnv } from "./app";
import {
  REST_PRESETS,
  REST_SCOPES,
  apiTokenDto,
  apiTokenPrefixFor,
  generateApiToken,
  hashApiToken,
  isKnownApiScope,
} from "./api-tokens";
import type { Repos } from "./repositories";

const createApiTokenSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    workspaceId: z.guid().nullable().optional(),
    scopes: z.array(z.string().min(1).max(100)).min(1).max(50).optional(),
    preset: z.string().min(1).max(100).optional(),
    /** Omit for the 90-day default; `null` creates a non-expiring token. */
    expiresInDays: z.number().int().min(1).max(3650).nullable().optional(),
  })
  .refine((value) => (value.scopes?.length ?? 0) > 0 || value.preset !== undefined, {
    message: "scopes or preset is required",
  });

const DEFAULT_EXPIRY_DAYS = 90;

/**
 * Personal access token management for the REST API. Mounted under
 * `/v1/api-tokens` after the auth middleware. Token-management routes are
 * session-only for PATs (see apiTokenRouteAccess) so a token can never mint a
 * broader token; `/meta` exposes the scope catalog to the dashboard.
 */
export function createApiTokenRoutes(repos: Repos): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.get("/meta", (c) =>
    c.json({
      scopes: REST_SCOPES,
      presets: REST_PRESETS,
      tokenPrefix: "sg_pat_",
      authHeader: "Authorization: Bearer <token>",
      workspaceHeader: "x-workspace-id",
    }),
  );

  app.get("/", async (c) => {
    const rows = await repos.listApiTokensForUser(c.get("userId"));
    return c.json(rows.map((row) => apiTokenDto(row)));
  });

  app.post("/", async (c) => {
    const body = createApiTokenSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) {
      return c.json({ error: "invalid_body", details: body.error.flatten() }, 400);
    }

    let scopes = body.data.scopes;
    if (!scopes || scopes.length === 0) {
      const preset = REST_PRESETS.find((item) => item.id === body.data.preset);
      if (!preset) return c.json({ error: "unknown_preset" }, 400);
      scopes = [...preset.scopes];
    }
    scopes = [...new Set(scopes)];
    const unknown = scopes.filter((scope) => !isKnownApiScope(scope));
    if (unknown.length > 0) {
      return c.json({ error: "unknown_scopes", unknown }, 400);
    }

    const workspaceId = body.data.workspaceId ?? null;
    if (workspaceId) {
      const member = await repos.getMember(workspaceId, c.get("userId"));
      if (!member) return c.json({ error: "not_a_member" }, 403);
    }

    const expiresInDays =
      body.data.expiresInDays === undefined ? DEFAULT_EXPIRY_DAYS : body.data.expiresInDays;
    const expiresAt =
      expiresInDays === null ? null : new Date(Date.now() + expiresInDays * 24 * 3600 * 1000);

    const raw = generateApiToken();
    const row = await repos.createApiToken({
      userId: c.get("userId"),
      workspaceId,
      tokenHash: hashApiToken(raw),
      tokenPrefix: apiTokenPrefixFor(raw),
      name: body.data.name,
      scopes,
      expiresAt,
    });

    await audit(
      c,
      repos,
      "api_token.created",
      { type: "api_token", id: row.id },
      {
        name: row.name,
        scopes,
        workspaceId,
        tokenPrefix: row.tokenPrefix,
        expiresAt: row.expiresAt,
      },
      { workspaceId: workspaceId ?? c.get("workspaceId") },
    );

    c.header("cache-control", "no-store");
    c.header("pragma", "no-cache");
    return c.json({ token: raw, item: apiTokenDto(row) }, 201);
  });

  app.delete("/:id", async (c) => {
    const parsedId = z.guid().safeParse(c.req.param("id"));
    if (!parsedId.success) return c.json({ error: "invalid_id" }, 400);
    const id = parsedId.data;
    const row = await repos.getApiTokenForUser(id, c.get("userId"));
    if (!row) return c.json({ error: "not_found" }, 404);

    if (!row.revokedAt) {
      const revoked = await repos.revokeApiToken(id, c.get("userId"));
      if (!revoked) return c.json({ error: "not_found" }, 404);
      await audit(
        c,
        repos,
        "api_token.revoked",
        { type: "api_token", id },
        { name: row.name, tokenPrefix: row.tokenPrefix, scopes: row.scopes },
        { workspaceId: row.workspaceId ?? c.get("workspaceId") },
      );
    }
    return c.json({ revoked: true });
  });

  return app;
}
