/**
 * MCP OAuth 2.1 end-to-end flow against the live API + dashboard:
 *   metadata discovery → DCR client → PKCE authorize → login + consent →
 *   code exchange → scoped tools/list + tools/call → forbidden-scope check →
 *   refresh rotation + reuse-family revocation → consent deny.
 *
 * Requires the API to run with MCP_ENABLED=true and MCP_PUBLIC_URL pointing
 * at `${E2E_API_URL}/mcp` (the CI E2E workflow sets both). If MCP is disabled
 * the spec skips instead of failing so a plain `pnpm dev` stack still runs.
 */
import { expect, test, type APIRequestContext } from "@playwright/test";
import {
  API_URL,
  DASHBOARD_URL,
  MCP_URL,
  apiLogin,
  createMonitorViaApi,
  mcpEnabled,
  newAccount,
  registerAccount,
  uniqueSuffix,
} from "./helpers";

const DASHBOARD_ORIGIN = new URL(DASHBOARD_URL).origin;

interface JsonRpcBody {
  error?: { code?: number; message?: string };
  result?: {
    isError?: boolean;
    tools?: Array<{ name: string }>;
    content?: Array<{ type?: string; text?: string }>;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

async function createPkce(): Promise<{ verifier: string; challenge: string }> {
  const verifier = base64Url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return { verifier, challenge: base64Url(new Uint8Array(digest)) };
}

function rpcBody(method: string, params: Record<string, unknown>, id = 1) {
  return {
    jsonrpc: "2.0",
    id,
    method,
    params: {
      ...params,
      _meta: {
        "io.modelcontextprotocol/protocolVersion": "2026-07-28",
        "io.modelcontextprotocol/clientCapabilities": {},
        "io.modelcontextprotocol/clientInfo": { name: "staysgreen-e2e", version: "1.0.0" },
      },
    },
  };
}

function rpcHeaders(token: string, method: string, params: Record<string, unknown>) {
  const name = typeof params.name === "string" ? params.name : undefined;
  const uri = typeof params.uri === "string" ? params.uri : undefined;
  return {
    authorization: `Bearer ${token}`,
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    "mcp-protocol-version": "2026-07-28",
    "mcp-method": method,
    ...(name || uri ? { "mcp-name": (name ?? uri)! } : {}),
  };
}

async function mcpCall(
  request: APIRequestContext,
  token: string,
  method: string,
  params: Record<string, unknown>,
) {
  return request.post(MCP_URL, {
    headers: rpcHeaders(token, method, params),
    data: rpcBody(method, params),
  });
}

test("MCP OAuth 2.1 flow: discovery, DCR, PKCE consent, scoped tools, refresh rotation", async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  test.skip(!(await mcpEnabled(request)), "MCP is disabled on this stack (set MCP_ENABLED=true and MCP_PUBLIC_URL)");

  const suffix = uniqueSuffix("mcp");
  const account = newAccount("mcp");
  await registerAccount(request, account);
  const jwt = await apiLogin(request, account);

  const monitorName = `MCP Monitor ${suffix}`;
  await createMonitorViaApi(request, jwt, {
    name: monitorName,
    target: "https://example.com",
  });

  // ---- 1. metadata discovery ----
  const prmRes = await request.get(`${API_URL}/.well-known/oauth-protected-resource`);
  expect(prmRes.status()).toBe(200);
  const prm = (await prmRes.json()) as {
    resource: string;
    authorization_servers: string[];
    scopes_supported: string[];
  };
  expect(prm.resource).toBe(MCP_URL);
  expect(prm.authorization_servers).toEqual([API_URL]);
  expect(prm.scopes_supported).toEqual(
    expect.arrayContaining(["monitors:read", "monitors:write", "workspace:read", "maintenance:write"]),
  );

  const pathPrmRes = await request.get(
    `${API_URL}/.well-known/oauth-protected-resource/mcp`,
  );
  expect(pathPrmRes.status()).toBe(200);
  expect(((await pathPrmRes.json()) as { resource: string }).resource).toBe(MCP_URL);

  const asMetaRes = await request.get(`${API_URL}/.well-known/oauth-authorization-server`);
  expect(asMetaRes.status()).toBe(200);
  const asMeta = (await asMetaRes.json()) as {
    issuer: string;
    authorization_endpoint: string;
    token_endpoint: string;
    revocation_endpoint: string;
    registration_endpoint: string;
    code_challenge_methods_supported: string[];
    token_endpoint_auth_methods_supported: string[];
  };
  expect(asMeta.issuer).toBe(API_URL);
  expect(asMeta.authorization_endpoint).toBe(`${API_URL}/oauth/authorize`);
  expect(asMeta.token_endpoint).toBe(`${API_URL}/oauth/token`);
  expect(asMeta.revocation_endpoint).toBe(`${API_URL}/oauth/revoke`);
  expect(asMeta.registration_endpoint).toBe(`${API_URL}/oauth/register`);
  expect(asMeta.code_challenge_methods_supported).toEqual(["S256"]);
  expect(asMeta.token_endpoint_auth_methods_supported).toEqual(["none"]);

  // Unauthenticated MCP requests get a 401 with the RFC 9728 challenge.
  const unauth = await request.post(MCP_URL, {
    headers: { "content-type": "application/json" },
    data: rpcBody("tools/list", {}),
  });
  expect(unauth.status()).toBe(401);
  expect(unauth.headers()["www-authenticate"]).toContain(
    `resource_metadata="${API_URL}/.well-known/oauth-protected-resource"`,
  );

  // ---- 2. dynamic client registration ----
  const clientName = `E2E MCP Client ${suffix}`;
  const redirectUri = "http://127.0.0.1:45789/callback";
  const regRes = await request.post(`${API_URL}/oauth/register`, {
    data: {
      client_name: clientName,
      redirect_uris: [redirectUri],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    },
  });
  if (regRes.status() !== 201) {
    throw new Error(`DCR failed (${regRes.status()}): ${await regRes.text()}`);
  }
  const client = (await regRes.json()) as {
    client_id: string;
    client_name: string;
    redirect_uris: string[];
    token_endpoint_auth_method: string;
  };
  expect(client.client_id).toMatch(/^sgclient_/);
  expect(client.client_name).toBe(clientName);
  expect(client.redirect_uris).toEqual([redirectUri]);
  expect(client.token_endpoint_auth_method).toBe("none");

  const badReg = await request.post(`${API_URL}/oauth/register`, {
    data: { client_name: "Evil", redirect_uris: ["http://evil.example/callback"] },
  });
  expect(badReg.status()).toBe(400);

  // ---- 3. PKCE authorize → dashboard login → consent ----
  const pkce = await createPkce();
  const state = `state-${crypto.randomUUID()}`;
  const authParams: Record<string, string> = {
    response_type: "code",
    client_id: client.client_id,
    redirect_uri: redirectUri,
    scope: "monitors:read workspace:read",
    state,
    code_challenge: pkce.challenge,
    code_challenge_method: "S256",
    resource: MCP_URL,
  };

  const capturedCallbacks: URL[] = [];
  await page.route(/^http:\/\/127\.0\.0\.1:45789\/callback/, async (route) => {
    capturedCallbacks.push(new URL(route.request().url()));
    await route.fulfill({
      status: 200,
      contentType: "text/html",
      body: "<!doctype html><title>MCP callback</title><p>Authorization complete.</p>",
    });
  });

  await page.goto(`${API_URL}/oauth/authorize?${new URLSearchParams(authParams)}`);
  await page.waitForURL(
    (url) => url.origin === DASHBOARD_ORIGIN && url.pathname === "/login",
  );
  const nextParam = new URL(page.url()).searchParams.get("next");
  expect(nextParam).toContain("/oauth/authorize");

  // Log in through the dashboard UI; AuthForm honors ?next=.
  await page.getByLabel("E-mail").fill(account.email);
  await page.getByLabel("Password").fill(account.password);
  await page.getByRole("button", { name: "Log in" }).click();
  await page.waitForURL(
    (url) => url.origin === DASHBOARD_ORIGIN && url.pathname === "/oauth/authorize",
  );

  await expect(page.getByRole("button", { name: "Allow access" })).toBeVisible();
  await expect(page.getByRole("heading", { name: `Authorize ${clientName}` })).toBeVisible();
  await expect(page.getByText(redirectUri)).toBeVisible();
  await expect(page.getByText("Monitors read")).toBeVisible();
  await expect(page.getByText("Workspace read")).toBeVisible();

  await page.getByRole("button", { name: "Allow access" }).click();
  await page.waitForURL(/127\.0\.0\.1:45789\/callback/);
  expect(capturedCallbacks.length).toBeGreaterThan(0);
  const callback = capturedCallbacks[capturedCallbacks.length - 1]!;
  expect(callback.searchParams.get("state")).toBe(state);
  expect(callback.searchParams.get("iss")).toBe(API_URL);
  const code = callback.searchParams.get("code");
  expect(code).toBeTruthy();

  // ---- 4. code exchange with PKCE ----
  const tokenForm = {
    grant_type: "authorization_code",
    client_id: client.client_id,
    code: code!,
    redirect_uri: redirectUri,
    resource: MCP_URL,
  };
  const badVerifier = await request.post(`${API_URL}/oauth/token`, {
    form: { ...tokenForm, code_verifier: "x".repeat(43) },
  });
  expect(badVerifier.status()).toBe(400);
  expect(((await badVerifier.json()) as { error: string }).error).toBe("invalid_grant");

  const tokenRes = await request.post(`${API_URL}/oauth/token`, {
    form: { ...tokenForm, code_verifier: pkce.verifier },
  });
  if (tokenRes.status() !== 200) {
    throw new Error(`token exchange failed (${tokenRes.status()}): ${await tokenRes.text()}`);
  }
  const tokens = (await tokenRes.json()) as {
    access_token: string;
    refresh_token: string;
    token_type: string;
    expires_in: number;
    scope: string;
  };
  expect(tokens.token_type).toBe("Bearer");
  expect(tokens.access_token).toMatch(/^sgmo_/);
  expect(tokens.refresh_token).toMatch(/^sgmr_/);
  expect(tokens.expires_in).toBeGreaterThan(0);
  expect(tokens.scope).toBe("monitors:read workspace:read");

  // Authorization codes are single-use.
  const codeReuse = await request.post(`${API_URL}/oauth/token`, {
    form: { ...tokenForm, code_verifier: pkce.verifier },
  });
  expect(codeReuse.status()).toBe(400);
  expect(((await codeReuse.json()) as { error: string }).error).toBe("invalid_grant");

  // ---- 5. scoped MCP tools ----
  const listRes = await mcpCall(request, tokens.access_token, "tools/list", {});
  expect(listRes.status()).toBe(200);
  const listBody = (await listRes.json()) as JsonRpcBody;
  const toolNames = (listBody.result?.tools ?? []).map((tool) => tool.name);
  expect(toolNames).toEqual(
    expect.arrayContaining(["monitors_list", "monitors_checks", "workspaces_list"]),
  );
  expect(toolNames).not.toContain("monitors_create");
  expect(toolNames).not.toContain("monitors_update");
  expect(toolNames).not.toContain("monitors_delete");

  const callRes = await mcpCall(request, tokens.access_token, "tools/call", {
    name: "monitors_list",
    arguments: {},
  });
  expect(callRes.status()).toBe(200);
  const callBody = (await callRes.json()) as JsonRpcBody;
  expect(callBody.error).toBeUndefined();
  expect(callBody.result?.isError).not.toBe(true);
  expect(JSON.stringify(callBody.result)).toContain(monitorName);

  // Forbidden-scope check: the write tool is neither listed nor callable.
  const forbiddenName = `Forbidden ${suffix}`;
  const forbiddenRes = await mcpCall(request, tokens.access_token, "tools/call", {
    name: "monitors_create",
    arguments: { name: forbiddenName, type: "http", target: "https://example.com" },
  });
  expect(forbiddenRes.status()).toBeLessThan(500);
  const forbiddenText = await forbiddenRes.text();
  let forbiddenBody: JsonRpcBody | null = null;
  try {
    forbiddenBody = JSON.parse(forbiddenText) as JsonRpcBody;
  } catch {
    forbiddenBody = null;
  }
  const rejected =
    !forbiddenRes.ok() ||
    Boolean(forbiddenBody?.error) ||
    forbiddenBody?.result?.isError === true;
  expect(rejected, `write tool must be rejected: ${forbiddenText}`).toBe(true);
  expect(forbiddenText).toMatch(/not found|insufficient_scope|scope/i);

  const monitorsAfter = await request.get(`${API_URL}/v1/monitors`, {
    headers: { authorization: `Bearer ${jwt}` },
  });
  expect(monitorsAfter.status()).toBe(200);
  const monitorRows = (await monitorsAfter.json()) as Array<{ name: string }>;
  expect(monitorRows.map((m) => m.name)).not.toContain(forbiddenName);

  // ---- 6. refresh rotation + reuse rejection revokes the family ----
  const refreshForm = {
    grant_type: "refresh_token",
    client_id: client.client_id,
    refresh_token: tokens.refresh_token,
    resource: MCP_URL,
  };
  const refreshRes = await request.post(`${API_URL}/oauth/token`, { form: refreshForm });
  if (refreshRes.status() !== 200) {
    throw new Error(`refresh failed (${refreshRes.status()}): ${await refreshRes.text()}`);
  }
  const rotated = (await refreshRes.json()) as {
    access_token: string;
    refresh_token: string;
    token_type: string;
  };
  expect(rotated.token_type).toBe("Bearer");
  expect(rotated.access_token).toMatch(/^sgmo_/);
  expect(rotated.access_token).not.toBe(tokens.access_token);
  expect(rotated.refresh_token).toMatch(/^sgmr_/);
  expect(rotated.refresh_token).not.toBe(tokens.refresh_token);

  const rotatedCall = await mcpCall(request, rotated.access_token, "tools/list", {});
  expect(rotatedCall.status()).toBe(200);

  const refreshReuse = await request.post(`${API_URL}/oauth/token`, { form: refreshForm });
  expect(refreshReuse.status()).toBe(400);
  expect(((await refreshReuse.json()) as { error: string }).error).toBe("invalid_grant");

  // Reusing a rotated refresh token revokes the whole token family.
  const afterFamilyRevoke = await mcpCall(request, rotated.access_token, "tools/list", {});
  expect(afterFamilyRevoke.status()).toBe(401);
  const rotatedRefreshAgain = await request.post(`${API_URL}/oauth/token`, {
    form: {
      grant_type: "refresh_token",
      client_id: client.client_id,
      refresh_token: rotated.refresh_token,
      resource: MCP_URL,
    },
  });
  expect(rotatedRefreshAgain.status()).toBe(400);

  // ---- 7. consent deny redirects with access_denied and no code ----
  const pkce2 = await createPkce();
  const state2 = `state-${crypto.randomUUID()}`;
  const denyParams: Record<string, string> = {
    ...authParams,
    state: state2,
    code_challenge: pkce2.challenge,
  };
  await page.goto(`${API_URL}/oauth/authorize?${new URLSearchParams(denyParams)}`);
  await page.waitForURL(
    (url) => url.origin === DASHBOARD_ORIGIN && url.pathname === "/oauth/authorize",
  );
  await expect(page.getByRole("button", { name: "Deny" })).toBeVisible();
  await page.getByRole("button", { name: "Deny" }).click();
  await page.waitForURL(/127\.0\.0\.1:45789\/callback/);
  const denied = capturedCallbacks[capturedCallbacks.length - 1]!;
  expect(denied.searchParams.get("state")).toBe(state2);
  expect(denied.searchParams.get("error")).toBe("access_denied");
  expect(denied.searchParams.get("code")).toBeNull();
});
