/**
 * MCP personal access token management UI: create a read-only token in
 * Settings → MCP & AI access, verify it works against POST /mcp, revoke it
 * from the UI and confirm the bearer token is immediately rejected.
 *
 * Requires MCP_ENABLED=true on the API (skips cleanly when MCP is disabled).
 */
import { expect, test } from "@playwright/test";
import {
  API_URL,
  MCP_URL,
  bearerHeaders,
  mcpEnabled,
  mcpRpcCall,
  registerAndLogin,
  uniqueSuffix,
} from "./helpers";

interface JsonRpcBody {
  error?: { code?: number; message?: string };
  result?: { isError?: boolean; tools?: Array<{ name: string }> };
}

test("MCP settings: create personal access token, verify scope, revoke", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  test.skip(!(await mcpEnabled(request)), "MCP is disabled on this stack (set MCP_ENABLED=true and MCP_PUBLIC_URL)");

  const { jwt } = await registerAndLogin(page, request, "mcptoken");
  const metaRes = await request.get(`${API_URL}/v1/mcp/meta`, {
    headers: bearerHeaders(jwt),
  });
  expect(metaRes.status()).toBe(200);
  const meta = (await metaRes.json()) as { publicUrl: string; issuer: string };
  expect(meta.publicUrl).toBe(MCP_URL);

  await page.goto("/settings/mcp");
  await expect(page.getByRole("heading", { name: "MCP & AI access" })).toBeVisible();
  await expect(page.getByText(meta.publicUrl)).toBeVisible();
  await expect(page.getByText(`${meta.issuer}/.well-known/oauth-protected-resource`)).toBeVisible();
  await expect(page.getByText("No personal access tokens yet")).toBeVisible();
  await expect(page.getByText("No OAuth-connected MCP clients yet")).toBeVisible();

  // ---- create a read-only PAT through the dedicated form page ----
  const tokenName = `E2E Agent ${uniqueSuffix("pat")}`;
  await page.getByRole("link", { name: "Create token" }).click();
  await page.waitForURL((url) => url.pathname === "/settings/mcp/new");
  await expect(page.getByRole("heading", { name: "Create personal access token" })).toBeVisible();
  await page.getByLabel("Token name").fill(tokenName);
  await expect(page.getByRole("combobox", { name: "Workspace access" })).toBeVisible();
  await expect(page.getByTestId("included-scopes")).toContainText("monitors:read");
  await page.getByRole("button", { name: "Create token" }).click();

  const createdTokenLocator = page.getByTestId("created-mcp-token");
  await expect(createdTokenLocator).toBeVisible();
  const rawToken = (await createdTokenLocator.textContent())?.trim() ?? "";
  expect(rawToken).toMatch(/^sgmcp_/);

  await page.getByRole("link", { name: "Done" }).click();
  await page.waitForURL((url) => url.pathname === "/settings/mcp");

  const item = page.locator("li").filter({ hasText: tokenName });
  await expect(item).toBeVisible();
  await expect(item).toContainText("Active");
  await expect(item.getByRole("button", { name: "Revoke" })).toBeVisible();

  // The read-only preset lists read tools but not write tools.
  const listRes = await mcpRpcCall(request, rawToken, "tools/list", {});
  expect(listRes.status()).toBe(200);
  const listBody = (await listRes.json()) as JsonRpcBody;
  const names = (listBody.result?.tools ?? []).map((tool) => tool.name);
  expect(names).toContain("monitors_list");
  expect(names).not.toContain("monitors_create");
  expect(names).not.toContain("maintenance_create");

  // ---- revoke from the UI and verify the token stops working ----
  await item.getByRole("button", { name: "Revoke" }).click();
  await expect(item).toContainText("Revoked");
  await expect(item.getByRole("button", { name: "Revoke" })).toHaveCount(0);

  const afterRevoke = await mcpRpcCall(request, rawToken, "tools/list", {});
  expect(afterRevoke.status()).toBe(401);

  // The raw token is never persisted/rendered in the list view.
  await expect(page.getByText(rawToken)).toHaveCount(0);
});
