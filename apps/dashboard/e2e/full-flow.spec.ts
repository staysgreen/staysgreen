/**
 * Full-stack e2e: register → monitor CRUD → status page → public page.
 * Runs against the URLs in E2E_DASHBOARD_URL / E2E_STATUSPAGE_URL
 * (defaults: local `pnpm dev` stack). Creates its own account and cleans up.
 */
import { expect, test } from "@playwright/test";

const STATUSPAGE_URL = process.env.E2E_STATUSPAGE_URL ?? "http://localhost:3002";
const SUFFIX = Date.now();
const EMAIL = `e2e-${SUFFIX}@example.com`;
const PASSWORD = "e2e-password-123";
const MONITOR_NAME = `E2E Site ${SUFFIX}`;
const PAGE_SLUG = `e2e-status-${SUFFIX}`;

test("full user flow", async ({ page }) => {
  test.setTimeout(180_000);

  // ---- register ----
  await page.goto("/login");
  await page.getByRole("tab", { name: "Register" }).click();
  await page.getByLabel("Name").fill("E2E User");
  await page.getByLabel("E-mail").fill(EMAIL);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL("/");
  await expect(page.getByRole("heading", { name: "Monitors" })).toBeVisible();
  await expect(page.getByText("No monitors yet")).toBeVisible();

  // ---- create monitor ----
  await page.getByRole("link", { name: "New monitor" }).click();
  await page.getByLabel("Name").fill(MONITOR_NAME);
  await page.getByLabel("URL", { exact: true }).fill("https://example.com");
  await page.getByLabel("Interval").click();
  await page.getByRole("option", { name: "10s" }).click();
  await page.getByRole("button", { name: "Create monitor" }).click();
  await page.waitForURL(/\/monitors\//);
  await expect(page.getByRole("heading", { name: MONITOR_NAME })).toBeVisible();

  // ---- create status page (full-screen designer) ----
  await page
    .locator('[data-slot="breadcrumb"]')
    .getByRole("link", { name: "Monitors" })
    .click();
  await page.getByRole("navigation").getByRole("link", { name: "Status pages" }).click();
  await expect(page.getByText("No status pages yet")).toBeVisible();
  await page.getByRole("link", { name: "New status page" }).click();
  await page.waitForURL(/\/status-pages\/new/);
  // The page name is edited inline in the live preview (aria-label "Page name").
  await page.getByLabel("Page name").fill("E2E Status");
  await page.getByLabel("Slug (optional)").fill(PAGE_SLUG);
  // Monitors are picked in the "Add monitors" dialog (dashed card in the preview).
  await page.getByRole("button", { name: "Add monitors" }).click();
  await page.getByRole("dialog").getByRole("checkbox").check();
  await page.getByRole("button", { name: "Done" }).click();
  await page.getByRole("button", { name: "Create page" }).click();
  // Save navigates to the edit-mode designer; the title appears in the panel.
  await expect(page.getByRole("heading", { name: "E2E Status" })).toBeVisible();

  // ---- public status page (SSR) ----
  await page.goto(`${STATUSPAGE_URL}/${PAGE_SLUG}`);
  await expect(page.getByRole("heading", { name: "E2E Status" })).toBeVisible();
  await expect(page.getByText("E2E Site")).toBeVisible();
  await expect(page.locator(".spt-classic-banner")).toBeVisible();

  // ---- cleanup: delete status page (confirm dialog) ----
  await page.goto("/status-pages");
  await page.getByRole("button", { name: "Delete" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Delete" })
    .click();
  await expect(page.getByText("No status pages yet")).toBeVisible();

  // ---- cleanup: delete monitor ----
  await page.goto("/");
  await page.getByRole("button", { name: "Delete" }).first().click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Delete" })
    .click();
  await expect(page.getByText("No monitors yet")).toBeVisible();

  // ---- logout ----
  await page.getByTestId("user-menu").click();
  await page.getByRole("menuitem", { name: "Log out" }).click();
  await page.waitForURL(/\/login/);
});
