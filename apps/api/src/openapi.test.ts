import { describe, expect, it } from "vitest";
import type { Database } from "@staysgreen/db";
import { createApp } from "./app";
import { loadOpenApiSpec } from "./openapi";
import type { Repos } from "./repositories";

const JWT_SECRET = "unit-test-secret-0123456789abcdef";
const fakeDb = { db: { execute: async () => ({}) }, pool: {} } as unknown as Database;

describe("OpenAPI specification", () => {
  const spec = loadOpenApiSpec() as {
    openapi: string;
    info: { title: string; version: string };
    servers: Array<{ url: string }>;
    tags: Array<{ name: string }>;
    paths: Record<string, Record<string, unknown>>;
    components: {
      securitySchemes: Record<string, unknown>;
      parameters: Record<string, unknown>;
      schemas: Record<string, unknown>;
      responses: Record<string, unknown>;
    };
  };

  it("is an OpenAPI 3.1 document with auth schemes, workspace header, error shapes and main paths", () => {
    expect(spec.openapi).toBe("3.1.0");
    expect(spec.info.title).toContain("StaysGreen");
    expect(spec.info.version).toBeTruthy();
    expect(spec.servers.length).toBeGreaterThan(0);

    expect(spec.components.securitySchemes.sessionCookie).toMatchObject({ type: "apiKey", in: "cookie", name: "mos_session" });
    expect(spec.components.securitySchemes.sessionJwt).toMatchObject({ type: "http", scheme: "bearer" });
    expect(spec.components.securitySchemes.patBearer).toMatchObject({ type: "http", scheme: "bearer" });
    expect(spec.components.parameters.WorkspaceIdHeader).toMatchObject({ name: "x-workspace-id", in: "header" });
    expect(spec.components.responses.Unauthorized).toBeDefined();
    expect(spec.components.responses.Forbidden).toBeDefined();
    expect(spec.components.schemas.Error).toBeDefined();
    expect(spec.components.schemas.ApiToken).toBeDefined();

    for (const path of [
      "/health",
      "/ready",
      "/openapi.json",
      "/v1/auth/login",
      "/v1/auth/me",
      "/v1/api-tokens",
      "/v1/api-tokens/{id}",
      "/v1/workspaces",
      "/v1/workspaces/{id}/audit-logs",
      "/v1/monitors",
      "/v1/monitors/{id}",
      "/v1/monitors/{id}/regenerate-token",
      "/v1/monitors/{id}/incidents/{incidentId}/updates",
      "/v1/maintenance-windows",
      "/v1/notification-channels",
      "/v1/status-pages",
      "/v1/status-pages/{id}/domains/{domainId}/verify",
      "/v1/notifications",
      "/v1/public/status-pages/{slug}",
      "/v1/public/status-pages/{slug}/history",
      "/v1/public/status-pages/{slug}/feed",
      "/v1/public/status-pages/{slug}/badge.svg",
      "/v1/public/domains/{host}",
      "/v1/push/{token}",
    ]) {
      expect(spec.paths[path], `missing path ${path}`).toBeDefined();
    }
  });

  it("has resolvable $refs, unique operation ids and responses on every operation", () => {
    const refs: string[] = [];
    const operationIds: string[] = [];
    const walk = (value: unknown): void => {
      if (Array.isArray(value)) {
        for (const item of value) walk(item);
      } else if (value && typeof value === "object") {
        const obj = value as Record<string, unknown>;
        if (typeof obj.$ref === "string") refs.push(obj.$ref);
        for (const child of Object.values(obj)) walk(child);
      }
    };
    walk(spec);
    expect(refs.length).toBeGreaterThan(50);

    const resolve = (pointer: string): unknown => {
      const parts = pointer.replace(/^#\//, "").split("/");
      let current: unknown = spec;
      for (const part of parts) {
        if (!current || typeof current !== "object") return undefined;
        current = (current as Record<string, unknown>)[part];
      }
      return current;
    };
    for (const refValue of new Set(refs)) {
      expect(refValue.startsWith("#/"), `external ref not allowed: ${refValue}`).toBe(true);
      expect(resolve(refValue), `dangling ref ${refValue}`).toBeDefined();
    }

    const methods = new Set(["get", "post", "put", "patch", "delete", "head", "options"]);
    for (const [path, item] of Object.entries(spec.paths)) {
      for (const [method, operationRaw] of Object.entries(item)) {
        if (!methods.has(method)) continue;
        const operation = operationRaw as {
          operationId?: string;
          responses?: Record<string, unknown>;
          security?: unknown[];
        };
        expect(operation.operationId, `${method} ${path} missing operationId`).toBeTruthy();
        operationIds.push(operation.operationId!);
        expect(Object.keys(operation.responses ?? {}).length, `${method} ${path} missing responses`).toBeGreaterThan(0);
      }
    }
    expect(new Set(operationIds).size).toBe(operationIds.length);

    // Public endpoints are explicitly unauthenticated; authenticated ones list PAT + session.
    const statusOp = spec.paths["/v1/public/status-pages/{slug}"]!.get as { security: unknown[] };
    expect(statusOp.security).toEqual([]);
    const monitorsOp = spec.paths["/v1/monitors"]!.get as { security: Array<Record<string, unknown>> };
    expect(monitorsOp.security).toEqual(expect.arrayContaining([{ patBearer: [] }, { sessionJwt: [] }]));
  });

  it("serves the spec publicly at /openapi.json and /v1/openapi.json", async () => {
    const app = createApp({
      db: fakeDb,
      jwtSecret: JWT_SECRET,
      repos: {} as Repos,
    });
    for (const path of ["/openapi.json", "/v1/openapi.json"]) {
      const res = await app.request(path, { headers: { authorization: "Bearer garbage" } });
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("application/json");
      expect(res.headers.get("cache-control")).toContain("max-age");
      const body = (await res.json()) as { openapi: string; paths: Record<string, unknown> };
      expect(body.openapi).toBe("3.1.0");
      expect(body.paths["/v1/monitors"]).toBeDefined();
    }
  });
});
