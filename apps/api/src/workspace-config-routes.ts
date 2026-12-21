/**
 * Workspace configuration export/import routes (`/v1/workspace-config`).
 *
 * Both endpoints are admin+ only. Export defaults to a redacted, safe-to-share
 * document; `?includeSecrets=true` is an explicit opt-in for self-host
 * migration and is audited + logged. Import is strict (Zod + size limit),
 * supports `?dryRun=true` previews without writing, and applies in a single
 * repository transaction with deterministic key remapping.
 */
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import pino from "pino";
import type { AppEnv } from "./app";
import type { Repos } from "./repositories";
import type { RetentionPolicy } from "./retention-policy";
import { canManage } from "./roles";
import { audit } from "./audit";
import {
  WORKSPACE_CONFIG_MAX_BYTES,
  buildWorkspaceConfig,
  parseWorkspaceConfig,
  planWorkspaceConfigImport,
} from "./config-transfer";

const logger = pino({ level: process.env.LOG_LEVEL ?? "info" });

export interface WorkspaceConfigRouteOptions {
  retentionPolicy?: RetentionPolicy | null;
}

function flag(query: string | undefined): boolean {
  const value = (query ?? "").toLowerCase();
  return value === "true" || value === "1";
}

export function createWorkspaceConfigRoutes(
  repos: Repos,
  options: WorkspaceConfigRouteOptions = {},
): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.get("/export", async (c) => {
    if (!canManage(c.get("role"))) return c.json({ error: "forbidden" }, 403);
    const workspaceId = c.get("workspaceId");
    const includeSecrets = flag(c.req.query("includeSecrets"));

    const [
      workspace,
      monitors,
      notificationChannels,
      monitorChannelMap,
      pages,
      maintenanceWindows,
      incidentTemplates,
    ] = await Promise.all([
      repos.getWorkspace(workspaceId),
      repos.listMonitors(workspaceId),
      repos.listNotificationChannels(workspaceId),
      repos.listMonitorNotificationChannelMap(workspaceId),
      repos.listStatusPages(workspaceId),
      repos.listMaintenanceWindows(workspaceId),
      repos.listIncidentTemplates(workspaceId),
    ]);
    if (!workspace) return c.json({ error: "not_found" }, 404);

    const statusPages = await Promise.all(
      pages.map(async (page) => ({
        page,
        groups: await repos.listStatusPageGroups(page.id),
        monitorAssignments: await repos.listStatusPageMonitors(page.id),
      })),
    );

    const payload = buildWorkspaceConfig(
      {
        workspace: {
          name: workspace.name,
          retentionDays: workspace.retentionDays ?? null,
          digestEnabled: workspace.digestEnabled ?? false,
          digestDay: workspace.digestDay ?? 1,
        },
        monitors,
        notificationChannels,
        monitorChannelMap,
        statusPages,
        maintenanceWindows,
        incidentTemplates,
      },
      { includeSecrets },
    );

    await audit(
      c,
      repos,
      "workspace.config_exported",
      { type: "workspace", id: workspaceId },
      {
        includeSecrets,
        monitors: payload.monitors.length,
        notificationChannels: payload.notificationChannels.length,
        statusPages: payload.statusPages.length,
        maintenanceWindows: payload.maintenanceWindows.length,
        incidentTemplates: payload.incidentTemplates.length,
      },
    );
    if (includeSecrets) {
      logger.warn(
        { workspaceId, userId: c.get("userId") },
        "workspace configuration exported with secrets",
      );
    }

    const date = payload.exportedAt.slice(0, 10);
    return new Response(JSON.stringify(payload, null, 2), {
      headers: {
        "content-type": "application/json; charset=utf-8",
        "content-disposition": `attachment; filename="workspace-config-${date}.json"`,
      },
    });
  });

  app.post(
    "/import",
    bodyLimit({
      maxSize: WORKSPACE_CONFIG_MAX_BYTES,
      onError: (c) =>
        c.json({ error: "payload_too_large", maxBytes: WORKSPACE_CONFIG_MAX_BYTES }, 413),
    }),
    async (c) => {
      if (!canManage(c.get("role"))) return c.json({ error: "forbidden" }, 403);

      const raw = await c.req.text();
      if (new TextEncoder().encode(raw).byteLength > WORKSPACE_CONFIG_MAX_BYTES) {
        return c.json({ error: "payload_too_large", maxBytes: WORKSPACE_CONFIG_MAX_BYTES }, 413);
      }

      let json: unknown;
      try {
        json = JSON.parse(raw);
      } catch {
        return c.json({ error: "invalid_json" }, 400);
      }
      const parsed = parseWorkspaceConfig(json);
      if (!parsed.success) {
        return c.json({ error: "invalid_config", errors: parsed.errors }, 400);
      }
      const config = parsed.data;
      const workspaceId = c.get("workspaceId");
      const dryRun = flag(c.req.query("dryRun"));

      const [
        workspace,
        monitors,
        notificationChannels,
        monitorChannelMap,
        pages,
        maintenanceWindows,
        incidentTemplates,
      ] = await Promise.all([
        repos.getWorkspace(workspaceId),
        repos.listMonitors(workspaceId),
        repos.listNotificationChannels(workspaceId),
        repos.listMonitorNotificationChannelMap(workspaceId),
        repos.listStatusPages(workspaceId),
        repos.listMaintenanceWindows(workspaceId),
        repos.listIncidentTemplates(workspaceId),
      ]);
      if (!workspace) return c.json({ error: "not_found" }, 404);

      const statusPages = await Promise.all(
        pages.map(async (page) => ({
          page,
          groups: await repos.listStatusPageGroups(page.id),
          monitorAssignments: await repos.listStatusPageMonitors(page.id),
        })),
      );

      // Status-page slugs are globally unique: detect conflicts with other
      // workspaces before create/update is attempted.
      const ownSlugs = new Set(pages.map((page) => page.slug));
      const foreignStatusPageSlugs = new Set<string>();
      for (const page of config.statusPages) {
        if (ownSlugs.has(page.slug)) continue;
        const existing = await repos.getStatusPageBySlug(page.slug);
        if (existing && existing.workspaceId !== workspaceId) {
          foreignStatusPageSlugs.add(page.slug);
        }
      }

      // Push tokens are global lookup credentials: record current owners so the
      // planner can refuse to claim another monitor's token.
      const pushTokenOwners = new Map<string, string>();
      for (const monitor of config.monitors) {
        if (monitor.type === "push" && monitor.pushToken) {
          const existing = await repos.getMonitorByPushToken(monitor.pushToken);
          if (existing) pushTokenOwners.set(monitor.pushToken, existing.id);
        }
      }

      const policy = options.retentionPolicy
        ? await options.retentionPolicy.get(workspaceId)
        : null;

      const plan = planWorkspaceConfigImport(config, {
        workspaceId,
        currentSettings: {
          retentionDays: workspace.retentionDays ?? null,
          digestEnabled: workspace.digestEnabled ?? false,
          digestDay: workspace.digestDay ?? 1,
        },
        retentionPolicy: policy,
        monitors,
        notificationChannels,
        monitorChannelMap,
        statusPages,
        maintenanceWindows,
        incidentTemplates,
        foreignStatusPageSlugs,
        pushTokenOwners,
      });

      const responseBody = {
        dryRun,
        ok: plan.ok,
        summary: plan.summary,
        warnings: plan.warnings,
        errors: plan.errors,
      };

      if (dryRun) return c.json(responseBody, 200);
      if (!plan.ok) {
        return c.json({ error: "import_invalid", ...responseBody }, 422);
      }

      try {
        await repos.applyWorkspaceConfigImport(plan.apply, workspaceId, c.get("userId"));
      } catch (err) {
        const code =
          err && typeof err === "object" && "code" in err
            ? (err as { code?: unknown }).code
            : undefined;
        if (code === "23505") {
          return c.json({ error: "import_conflict" }, 409);
        }
        logger.error(
          {
            err: err instanceof Error ? err.message : String(err),
            workspaceId,
          },
          "workspace configuration import failed",
        );
        return c.json({ error: "import_failed" }, 500);
      }

      await audit(
        c,
        repos,
        "workspace.config_imported",
        { type: "workspace", id: workspaceId },
        {
          secretsIncluded: config.secretsIncluded,
          created: plan.summary.totals.created,
          updated: plan.summary.totals.updated,
          skipped: plan.summary.totals.skipped,
        },
      );
      return c.json(responseBody, 200);
    },
  );

  return app;
}
