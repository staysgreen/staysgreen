import { describe, expect, it } from "vitest";
import { canonicalMcpUrl, loadMcpConfig } from "./config";

describe("loadMcpConfig", () => {
  it("defaults to disabled with sane limits and dashboard origin", () => {
    const cfg = loadMcpConfig({}, { dashboardUrl: "https://app.example.com/dashboard" });
    expect(cfg.enabled).toBe(false);
    expect(cfg.publicUrl).toBeNull();
    expect(cfg.allowedOrigins).toEqual(["https://app.example.com"]);
    expect(cfg.rateLimitPerMinute).toBe(120);
    expect(cfg.maxConcurrency).toBe(8);
    expect(cfg.accessTokenTtlSeconds).toBe(3600);
    expect(cfg.refreshTokenTtlDays).toBe(30);
    expect(cfg.dcrEnabled).toBe(true);
    expect(cfg.cimdEnabled).toBe(true);
    expect(cfg.logRetentionDays).toBe(90);
  });

  it("requires MCP_PUBLIC_URL when enabled and rejects invalid URLs", () => {
    expect(() => loadMcpConfig({ MCP_ENABLED: "true" }, { dashboardUrl: "http://localhost:3001" })).toThrow(
      /MCP_PUBLIC_URL is required/,
    );
    expect(() =>
      loadMcpConfig({ MCP_ENABLED: "true", MCP_PUBLIC_URL: "not a url" }, { dashboardUrl: "http://localhost:3001" }),
    ).toThrow(/Invalid MCP_PUBLIC_URL/);
    expect(() =>
      loadMcpConfig({ MCP_ENABLED: "true", MCP_PUBLIC_URL: "ftp://example.com/mcp" }, { dashboardUrl: "http://localhost:3001" }),
    ).toThrow(/Invalid MCP_PUBLIC_URL/);
  });

  it("canonicalizes the MCP URL and parses optional settings", () => {
    const cfg = loadMcpConfig(
      {
        MCP_ENABLED: "yes",
        MCP_PUBLIC_URL: "https://api.example.com/",
        MCP_ALLOWED_ORIGINS: "https://other.example/path, not-a-url, http://localhost:5173",
        MCP_RATE_LIMIT_PER_MINUTE: "60",
        MCP_MAX_CONCURRENCY: "3",
        MCP_ACCESS_TOKEN_TTL_SECONDS: "900",
        MCP_REFRESH_TOKEN_TTL_DAYS: "7",
        MCP_DCR_ENABLED: "false",
        MCP_CIMD_ENABLED: "0",
        MCP_LOG_RETENTION_DAYS: "0",
      },
      { dashboardUrl: "https://app.example.com" },
    );
    expect(cfg.enabled).toBe(true);
    expect(cfg.publicUrl).toBe("https://api.example.com/mcp");
    expect(cfg.allowedOrigins).toContain("https://app.example.com");
    expect(cfg.allowedOrigins).toContain("https://other.example");
    expect(cfg.allowedOrigins).toContain("http://localhost:5173");
    expect(cfg.allowedOrigins).toHaveLength(3);
    expect(cfg.rateLimitPerMinute).toBe(60);
    expect(cfg.maxConcurrency).toBe(3);
    expect(cfg.accessTokenTtlSeconds).toBe(900);
    expect(cfg.refreshTokenTtlDays).toBe(7);
    expect(cfg.dcrEnabled).toBe(false);
    expect(cfg.cimdEnabled).toBe(false);
    expect(cfg.logRetentionDays).toBe(0);
  });

  it("falls back on out-of-range numeric values", () => {
    const cfg = loadMcpConfig(
      {
        MCP_ENABLED: "true",
        MCP_PUBLIC_URL: "http://localhost:3000/mcp",
        MCP_RATE_LIMIT_PER_MINUTE: "0",
        MCP_MAX_CONCURRENCY: "nope",
        MCP_ACCESS_TOKEN_TTL_SECONDS: "10",
        MCP_REFRESH_TOKEN_TTL_DAYS: "9999",
        MCP_LOG_RETENTION_DAYS: "-1",
      },
      { dashboardUrl: "http://bad url" },
    );
    expect(cfg.rateLimitPerMinute).toBe(120);
    expect(cfg.maxConcurrency).toBe(8);
    expect(cfg.accessTokenTtlSeconds).toBe(3600);
    expect(cfg.refreshTokenTtlDays).toBe(30);
    expect(cfg.logRetentionDays).toBe(90);
    expect(cfg.allowedOrigins).toEqual([]);
  });

  it("canonicalMcpUrl strips hash/query and keeps paths", () => {
    expect(canonicalMcpUrl("https://example.com/custom/mcp/?x=1#frag")).toBe("https://example.com/custom/mcp");
    expect(canonicalMcpUrl("https://example.com")).toBe("https://example.com/mcp");
    expect(canonicalMcpUrl("https://user:pass@example.com/mcp")).toBe("https://example.com/mcp");
    expect(canonicalMcpUrl("javascript:alert(1)")).toBeNull();
  });
});
