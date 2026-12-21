/**
 * Shared helpers for the Playwright E2E suite.
 *
 * Environment (see apps/dashboard/e2e/README.md):
 *   E2E_API_URL         default http://localhost:3000
 *   E2E_DASHBOARD_URL   default http://localhost:3001
 *   E2E_STATUSPAGE_URL  default http://localhost:3002
 *
 * Every test creates its own uniquely suffixed account/workspace so specs are
 * isolated and safe to re-run against the same database. Tests use web-first
 * assertions only — no arbitrary sleeps.
 */
import {
  expect,
  type APIRequestContext,
  type APIResponse,
  type Page,
} from "@playwright/test";
import type {
  MaintenanceWindow,
  Monitor,
  NotificationChannel,
  StatusPage,
} from "../src/lib/api";

function trimBase(value: string): string {
  return value.replace(/\/+$/, "");
}

export const API_URL = trimBase(process.env.E2E_API_URL ?? "http://localhost:3000");
export const DASHBOARD_URL = trimBase(
  process.env.E2E_DASHBOARD_URL ?? "http://localhost:3001",
);
export const STATUSPAGE_URL = trimBase(
  process.env.E2E_STATUSPAGE_URL ?? "http://localhost:3002",
);
export const MCP_URL = `${API_URL}/mcp`;
export const PASSWORD = "e2e-password-123";

/** Short unique lowercase suffix suitable for e-mails, slugs and names. */
export function uniqueSuffix(prefix: string): string {
  const rand = crypto.randomUUID().replaceAll("-", "").slice(0, 8);
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

export interface TestAccount {
  email: string;
  password: string;
  name: string;
}

export function newAccount(prefix: string): TestAccount {
  const suffix = uniqueSuffix(prefix);
  return {
    email: `e2e-${suffix}@example.com`,
    password: PASSWORD,
    name: `E2E ${prefix}`,
  };
}

async function expectStatus(
  res: APIResponse,
  expected: number,
  label: string,
): Promise<void> {
  if (res.status() !== expected) {
    const body = await res.text().catch(() => "");
    throw new Error(`${label}: expected HTTP ${expected}, got ${res.status()}: ${body}`);
  }
}

export async function registerAccount(
  request: APIRequestContext,
  account: TestAccount,
): Promise<void> {
  const res = await request.post(`${API_URL}/v1/auth/register`, {
    data: { email: account.email, password: account.password, name: account.name },
  });
  await expectStatus(res, 201, `register ${account.email}`);
}

/** Signs in through the API and returns the bearer JWT (for API setup/asserts). */
export async function apiLogin(
  request: APIRequestContext,
  account: TestAccount,
): Promise<string> {
  const res = await request.post(`${API_URL}/v1/auth/login`, {
    data: { email: account.email, password: account.password },
  });
  await expectStatus(res, 200, `login ${account.email}`);
  const body = (await res.json()) as { token?: string };
  expect(body.token).toBeTruthy();
  return body.token!;
}

export function bearerHeaders(jwt: string): Record<string, string> {
  return {
    authorization: `Bearer ${jwt}`,
    "content-type": "application/json",
  };
}

/** Logs in through the dashboard UI (exercises the real login route handler). */
export async function loginViaUi(page: Page, account: TestAccount): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("E-mail").fill(account.email);
  await page.getByLabel("Password").fill(account.password);
  await page.getByRole("button", { name: "Log in" }).click();
  await page.waitForURL((url) => url.origin === DASHBOARD_URL && url.pathname === "/");
  await expect(page.getByRole("heading", { name: "Monitors" })).toBeVisible();
}

export interface LoggedInAccount extends TestAccount {
  jwt: string;
}

/**
 * Registers a fresh account via the API, signs into the dashboard UI, and
 * returns a bearer JWT for API setup/verification calls.
 */
export async function registerAndLogin(
  page: Page,
  request: APIRequestContext,
  prefix: string,
): Promise<LoggedInAccount> {
  const account = newAccount(prefix);
  await registerAccount(request, account);
  await loginViaUi(page, account);
  const jwt = await apiLogin(request, account);
  return { ...account, jwt };
}

export interface CreateMonitorInput {
  name: string;
  target: string;
  type?: Monitor["type"];
  intervalSeconds?: number;
  timeoutSeconds?: number;
  failureThreshold?: number;
}

export async function createMonitorViaApi(
  request: APIRequestContext,
  jwt: string,
  input: CreateMonitorInput,
): Promise<Monitor> {
  const res = await request.post(`${API_URL}/v1/monitors`, {
    headers: bearerHeaders(jwt),
    data: {
      type: "http",
      intervalSeconds: 60,
      timeoutSeconds: 30,
      failureThreshold: 1,
      ...input,
    },
  });
  await expectStatus(res, 201, "create monitor");
  return (await res.json()) as Monitor;
}

export interface CreateStatusPageInput {
  name: string;
  slug?: string;
  monitorIds?: string[];
}

export async function createStatusPageViaApi(
  request: APIRequestContext,
  jwt: string,
  input: CreateStatusPageInput,
): Promise<StatusPage> {
  const res = await request.post(`${API_URL}/v1/status-pages`, {
    headers: bearerHeaders(jwt),
    data: {
      name: input.name,
      ...(input.slug ? { slug: input.slug } : {}),
      monitorIds: input.monitorIds ?? [],
    },
  });
  await expectStatus(res, 201, "create status page");
  return (await res.json()) as StatusPage;
}

export interface CreateMaintenanceInput {
  name: string;
  startsAt: string;
  endsAt: string;
  recurrence?: "none" | "weekly";
  monitorIds?: string[] | null;
}

export async function createMaintenanceViaApi(
  request: APIRequestContext,
  jwt: string,
  input: CreateMaintenanceInput,
): Promise<MaintenanceWindow> {
  const res = await request.post(`${API_URL}/v1/maintenance-windows`, {
    headers: bearerHeaders(jwt),
    data: { recurrence: "none", monitorIds: null, ...input },
  });
  await expectStatus(res, 201, "create maintenance window");
  return (await res.json()) as MaintenanceWindow;
}

export interface CreateChannelInput {
  name: string;
  type: NotificationChannel["type"];
  emailTo?: string;
  notifyOn?: NotificationChannel["notifyOn"];
}

export async function createChannelViaApi(
  request: APIRequestContext,
  jwt: string,
  input: CreateChannelInput,
): Promise<NotificationChannel> {
  const res = await request.post(`${API_URL}/v1/notification-channels`, {
    headers: bearerHeaders(jwt),
    data: input,
  });
  await expectStatus(res, 201, "create channel");
  return (await res.json()) as NotificationChannel;
}

/** True when the API stack has MCP enabled (metadata route responds). */
export async function mcpEnabled(request: APIRequestContext): Promise<boolean> {
  const res = await request.get(`${API_URL}/.well-known/oauth-protected-resource`);
  return res.status() === 200;
}

/** JSON-RPC request body for the stateless MCP endpoint (protocol 2026-07-28). */
export function mcpRpcBody(method: string, params: Record<string, unknown>, id = 1) {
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

/** Required MCP request headers (bearer token + method/name hints + accept). */
export function mcpRpcHeaders(
  token: string,
  method: string,
  params: Record<string, unknown>,
): Record<string, string> {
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

export async function mcpRpcCall(
  request: APIRequestContext,
  token: string,
  method: string,
  params: Record<string, unknown>,
): Promise<APIResponse> {
  return request.post(MCP_URL, {
    headers: mcpRpcHeaders(token, method, params),
    data: mcpRpcBody(method, params),
  });
}
