import { describe, expect, it, vi } from "vitest";
import type { McpToken } from "@staysgreen/db";
import type { Repos } from "../repositories";
import {
  authenticateMcpBearer,
  buildAuthorizationServerMetadata,
  buildProtectedResourceMetadata,
  createStoredMcpToken,
  fetchCimdClient,
  generateAuthCode,
  generateClientId,
  generateOpaqueSecret,
  generatePkcePair,
  hashSecret,
  isSafeRedirectUri,
  isValidAuthorizationCode,
  issuerFor,
  parseScopeList,
  pkceChallenge,
  protectedResourceMetadataUrl,
  resolveOAuthClient,
  tokenPrefixFor,
  validateCimdClientMetadata,
  verifyPkceS256,
  wwwAuthenticate,
} from "./auth";
import type { McpConfig } from "./config";
import { buildMcpCatalog, expandScopes, hasScopes, isKnownScope } from "./scopes";

const config: McpConfig = {
  enabled: true,
  publicUrl: "https://api.example.com/mcp",
  allowedOrigins: [],
  rateLimitPerMinute: 120,
  maxConcurrency: 8,
  accessTokenTtlSeconds: 3600,
  refreshTokenTtlDays: 30,
  dcrEnabled: true,
  cimdEnabled: true,
  logRetentionDays: 90,
};

const catalog = buildMcpCatalog([]);

function token(overrides: Partial<McpToken> = {}): McpToken {
  return {
    id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
    userId: "11111111-1111-1111-1111-111111111111",
    workspaceId: null,
    tokenHash: "hash",
    tokenPrefix: "sgmcp_abcd",
    name: "test",
    kind: "pat",
    scopes: ["monitors:read"],
    resource: "https://api.example.com/mcp",
    clientId: null,
    familyId: null,
    expiresAt: new Date(Date.now() + 60_000),
    revokedAt: null,
    lastUsedAt: null,
    lastUsedIp: null,
    userAgent: null,
    createdAt: new Date(),
    ...overrides,
  };
}

describe("mcp auth helpers", () => {
  it("hashes secrets and builds prefixes", () => {
    const raw = generateOpaqueSecret("sgmcp_");
    expect(raw.startsWith("sgmcp_")).toBe(true);
    expect(hashSecret(raw)).toHaveLength(64);
    expect(tokenPrefixFor(raw)).toContain("sgmcp_");
    expect(hashSecret(raw)).not.toBe(raw);
  });

  it("verifies PKCE S256 and rejects invalid verifiers", () => {
    const { verifier, challenge } = generatePkcePair();
    expect(verifyPkceS256(verifier, challenge)).toBe(true);
    expect(verifyPkceS256("x".repeat(43), challenge)).toBe(false);
    expect(verifyPkceS256(verifier, "short")).toBe(false);
    expect(pkceChallenge(verifier)).toBe(challenge);
  });

  it("validates redirect URIs strictly", () => {
    expect(isSafeRedirectUri("https://client.example/cb")).toBe(true);
    expect(isSafeRedirectUri("http://localhost:3000/cb")).toBe(true);
    expect(isSafeRedirectUri("http://127.0.0.1/cb")).toBe(true);
    expect(isSafeRedirectUri("http://[::1]/cb")).toBe(true);
    expect(isSafeRedirectUri("http://client.example/cb")).toBe(false);
    expect(isSafeRedirectUri("https://client.example/cb#frag")).toBe(false);
    expect(isSafeRedirectUri("https://user:pass@client.example/cb")).toBe(false);
    expect(isSafeRedirectUri("javascript:alert(1)")).toBe(false);
    expect(isSafeRedirectUri("")).toBe(false);
  });

  it("parses scopes with read-only default and rejects unknown names", () => {
    expect(parseScopeList(undefined, catalog)).toEqual(
      catalog.presets.find((p) => p.id === "read_only")!.scopes,
    );
    expect(parseScopeList("monitors:read monitors:write monitors:read", catalog)).toEqual([
      "monitors:read",
      "monitors:write",
    ]);
    expect(parseScopeList("   ", catalog)).toEqual(catalog.presets.find((p) => p.id === "read_only")!.scopes);
    expect(parseScopeList("nope:read", catalog)).toBeNull();
    expect(parseScopeList(123, catalog)).toBeNull();
  });

  it("builds OAuth metadata and WWW-Authenticate headers", () => {
    expect(issuerFor(config)).toBe("https://api.example.com");
    expect(protectedResourceMetadataUrl(config)).toBe(
      "https://api.example.com/.well-known/oauth-protected-resource",
    );
    const prm = buildProtectedResourceMetadata(config, ["monitors:read"]);
    expect(prm.resource).toBe(config.publicUrl);
    expect(prm.authorization_servers).toEqual(["https://api.example.com"]);
    const meta = buildAuthorizationServerMetadata(config, ["monitors:read"]);
    expect(meta.registration_endpoint).toBe("https://api.example.com/oauth/register");
    expect(meta.code_challenge_methods_supported).toEqual(["S256"]);
    const noDcr = buildAuthorizationServerMetadata({ ...config, dcrEnabled: false }, []);
    expect(noDcr.registration_endpoint).toBeUndefined();
    expect(wwwAuthenticate(config, { error: "invalid_token", scope: "monitors:read" })).toContain(
      'scope="monitors:read"',
    );
    expect(wwwAuthenticate(config, { description: 'bad "quote"' })).toContain("bad 'quote'");
  });

  it("creates stored tokens with hashes and validates them", async () => {
    const rows: McpToken[] = [];
    const repos = {
      createMcpToken: vi.fn(async (values: Record<string, unknown>) => {
        const row = { id: "id", revokedAt: null, ...values } as unknown as McpToken;
        rows.push(row);
        return row;
      }),
      getMcpTokenByHash: vi.fn(async (hash: string) => rows.find((r) => r.tokenHash === hash) ?? null),
    } as unknown as Repos;
    const issued = await createStoredMcpToken(repos, {
      userId: "u",
      workspaceId: null,
      name: "pat",
      kind: "pat",
      scopes: ["monitors:read"],
      expiresAt: new Date(Date.now() + 60_000),
      resource: config.publicUrl,
    });
    expect(issued.raw).toContain("sgmcp_");
    expect(issued.row.tokenHash).toBe(hashSecret(issued.raw));
    expect(await authenticateMcpBearer(issued.raw, repos, config)).not.toBeNull();
    expect(await authenticateMcpBearer("wrong", repos, config)).toBeNull();
    expect(await authenticateMcpBearer("", repos, config)).toBeNull();

    // expired, revoked, wrong kind, wrong audience
    const base = rows[0]!;
    for (const bad of [
      { ...base, expiresAt: new Date(Date.now() - 1000) },
      { ...base, revokedAt: new Date() },
      { ...base, kind: "oauth_refresh" },
      { ...base, resource: "https://other.example/mcp" },
    ]) {
      (repos.getMcpTokenByHash as ReturnType<typeof vi.fn>).mockResolvedValueOnce(bad);
      expect(await authenticateMcpBearer(issued.raw, repos, config)).toBeNull();
    }
    (repos.getMcpTokenByHash as ReturnType<typeof vi.fn>).mockResolvedValueOnce(null);
    expect(await authenticateMcpBearer("x".repeat(5000), repos, config)).toBeNull();
  });

  it("validates auth code/client id shapes", () => {
    expect(isValidAuthorizationCode(generateAuthCode())).toBe(true);
    expect(isValidAuthorizationCode("short")).toBe(false);
    expect(generateClientId()).toMatch(/^sgclient_/);
  });

  it("validates CIMD metadata and guards SSRF", async () => {
    const url = "https://client.example/mcp.json";
    const client = validateCimdClientMetadata(
      {
        client_id: url,
        client_name: "Client",
        redirect_uris: ["https://client.example/cb"],
      },
      url,
    );
    expect(client?.name).toBe("Client");
    expect(validateCimdClientMetadata({ client_id: "https://other/x", redirect_uris: [] }, url)).toBeNull();
    expect(validateCimdClientMetadata({ client_id: url, redirect_uris: ["ftp://x"] }, url)).toBeNull();
    expect(
      validateCimdClientMetadata({ client_id: url, redirect_uris: ["https://client.example/cb"] }, url)?.name,
    ).toBe("MCP client");

    expect(await fetchCimdClient("http://client.example/mcp.json")).toBeNull();
    expect(await fetchCimdClient("not a url")).toBeNull();
    expect(
      await fetchCimdClient(url, { lookupFn: async () => [{ address: "127.0.0.1", family: 4 }] }),
    ).toBeNull();
    expect(
      await fetchCimdClient(url, { lookupFn: async () => [{ address: "::1", family: 6 }] }),
    ).toBeNull();

    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({ client_id: url, client_name: "Remote", redirect_uris: ["https://client.example/cb"] }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    const found = await fetchCimdClient(url, {
      lookupFn: async () => [{ address: "93.184.216.34", family: 4 }],
      fetchFn: fetchMock as unknown as typeof fetch,
    });
    expect(found?.name).toBe("Remote");
    // Cached (second call does not refetch)
    const second = await fetchCimdClient(url, { lookupFn: async () => [{ address: "93.184.216.34", family: 4 }] });
    expect(second?.name).toBe("Remote");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const badFetch = vi.fn(async () =>
      new Response("{}", { status: 200, headers: { "content-type": "text/plain" } }),
    );
    expect(
      await fetchCimdClient("https://other-client.example/mcp.json", {
        lookupFn: async () => [{ address: "93.184.216.34", family: 4 }],
        fetchFn: badFetch as unknown as typeof fetch,
      }),
    ).toBeNull();

    const hugeUrl = "https://huge-client.example/mcp.json";
    const hugeFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          client_id: hugeUrl,
          client_name: "Huge",
          redirect_uris: ["https://huge-client.example/cb"],
          padding: "x".repeat(100_000),
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    expect(
      await fetchCimdClient(hugeUrl, {
        lookupFn: async () => [{ address: "93.184.216.34", family: 4 }],
        fetchFn: hugeFetch as unknown as typeof fetch,
      }),
    ).toBeNull();
  });

  it("resolves DCR and CIMD clients", async () => {
    const stored = {
      clientId: "sgclient_abc",
      name: "Stored",
      redirectUris: ["https://client.example/cb"],
      metadataUrl: null,
    };
    const repos = {
      getMcpClient: vi.fn(async (id: string) => (id === stored.clientId ? stored : null)),
    } as unknown as Repos;
    const resolved = await resolveOAuthClient("sgclient_abc", repos, config);
    expect(resolved?.name).toBe("Stored");
    expect(await resolveOAuthClient("unknown", repos, config)).toBeNull();
    expect(await resolveOAuthClient("x".repeat(3000), repos, config)).toBeNull();
    expect(
      await resolveOAuthClient("http://client.example/meta.json", repos, { ...config, cimdEnabled: true }),
    ).toBeNull();
    // CIMD disabled → not fetched
    const fetchFn = vi.fn();
    expect(
      await resolveOAuthClient("https://client.example/meta.json", repos, { ...config, cimdEnabled: false }, {
        fetchFn: fetchFn as never,
      }),
    ).toBeNull();
    expect(fetchFn).not.toHaveBeenCalled();

    const cimdRepos = {
      getMcpClient: vi.fn(async () => null),
    } as unknown as Repos;
    const fetchOk = vi.fn(async () =>
      new Response(
        JSON.stringify({
          client_id: "https://cimd.example/meta.json",
          client_name: "CIMD",
          redirect_uris: ["https://cimd.example/cb"],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    const cimd = await resolveOAuthClient(
      "https://cimd.example/meta.json",
      cimdRepos,
      config,
      {
        lookupFn: async () => [{ address: "93.184.216.34", family: 4 }],
        fetchFn: fetchOk as unknown as typeof fetch,
      },
    );
    expect(cimd?.name).toBe("CIMD");
  });

  it("handles scope expansion/helpers and private IP edge cases", async () => {
    expect(expandScopes(["monitors:write"]).has("monitors:read")).toBe(true);
    expect(hasScopes(["monitors:write"], ["monitors:read"])).toBe(true);
    expect(hasScopes(["workspace:admin"], ["workspace:read"])).toBe(true);
    expect(hasScopes(["monitors:read"], ["monitors:read", "monitors:write"])).toBe(false);
    expect(hasScopes([], [])).toBe(true);
    expect(isKnownScope("monitors:read", catalog.scopes)).toBe(true);
    expect(isKnownScope("nope", catalog.scopes)).toBe(false);

    // More private-IP branches through CIMD validation (public hostname resolving privately).
    const url = "https://private.example/meta.json";
    for (const address of ["10.0.0.1", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "fc00::1", "fe80::1", "::ffff:10.0.0.1", "::ffff:7f00:1", "::ffff:a00:1"]) {
      expect(
        await fetchCimdClient(url, { lookupFn: async () => [{ address, family: 4 }] }),
      ).toBeNull();
    }
    expect(
      await fetchCimdClient("https://localhost/meta.json").catch(() => null),
    ).toBeNull();
  });
});
