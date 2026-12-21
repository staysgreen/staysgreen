/**
 * Accessibility regression suite (axe-core + keyboard focus checks).
 *
 * Runs in the E2E workflow against the live stack (like full-flow.spec.ts):
 * creates its own account/monitor/status page, audits key screens in light
 * and dark mode plus mobile, and cleans up. Not meant to run without the
 * live stack — `pnpm test:e2e` only runs in the Playwright environment.
 */
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const STATUSPAGE_URL = process.env.E2E_STATUSPAGE_URL ?? "http://localhost:3002";
const SUFFIX = Date.now();
const EMAIL = `a11y-${SUFFIX}@example.com`;
const PASSWORD = "a11y-password-123";
const MONITOR_NAME = `A11y Site ${SUFFIX}`;
const PAGE_NAME = `A11y Status ${SUFFIX}`;
const PAGE_SLUG = `a11y-status-${SUFFIX}`;

const AXE_TAGS = [
  "wcag2a",
  "wcag2aa",
  "wcag21a",
  "wcag21aa",
  "wcag22aa",
  "best-practice",
];

async function audit(page: Page, context: string) {
  const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  const summary = results.violations.map((violation) => {
    const nodes = violation.nodes
      .slice(0, 5)
      .map((node) => `  ${node.target.join(" ")}: ${node.failureSummary ?? ""}`)
      .join("\n");
    return `${violation.id} (${violation.impact ?? "unknown"}): ${violation.help}\n${nodes}`;
  });
  expect(summary, `axe violations on ${context}`).toEqual([]);
}

async function setDashboardTheme(page: Page, theme: "light" | "dark") {
  await page.evaluate((next) => {
    localStorage.setItem("theme", next);
    document.documentElement.classList.toggle("dark", next === "dark");
  }, theme);
  // Let colour transitions settle before axe samples computed contrast.
  await page.waitForTimeout(300);
}

async function assertDialogTrapsFocusAndRestores(page: Page) {
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  for (let i = 0; i < 12; i += 1) {
    await page.keyboard.press("Tab");
    const inside = await page.evaluate(
      () => Boolean(document.activeElement?.closest('[role="dialog"]')),
    );
    expect(inside, "focus must stay inside the open dialog").toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
}

test("key pages pass axe and keyboard focus checks", async ({ page }) => {
  test.setTimeout(240_000);

  // ---- login page (light + dark) ----
  await page.goto("/login");
  await expect(page.getByRole("tab", { name: "Register" })).toBeVisible();
  await audit(page, "login (light)");
  await setDashboardTheme(page, "dark");
  await audit(page, "login (dark)");
  await setDashboardTheme(page, "light");

  // Skip link is the first tab stop, moves focus to main content.
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("skip-link")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#main-content$/);
  await expect(page.locator("#main-content")).toBeVisible();

  // ---- register (existing full-flow creates its own account too) ----
  await page.getByRole("tab", { name: "Register" }).click();
  await page.getByLabel("Name").fill("A11y User");
  await page.getByLabel("E-mail").fill(EMAIL);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL("/");
  await expect(page.getByRole("heading", { name: "Monitors" })).toBeVisible();

  // ---- new monitor form + detail + edit ----
  await page.getByRole("link", { name: "New monitor" }).click();
  await page.waitForURL(/\/monitors\/new$/);
  await expect(page.getByRole("heading", { name: "New monitor" })).toBeVisible();
  await audit(page, "new monitor (light)");
  await setDashboardTheme(page, "dark");
  await audit(page, "new monitor (dark)");
  await setDashboardTheme(page, "light");

  await page.getByLabel("Name").fill(MONITOR_NAME);
  await page.getByLabel("URL", { exact: true }).fill("https://example.com");
  await page.getByRole("button", { name: "Create monitor" }).click();
  await page.waitForURL(
    (url) => /^\/monitors\/[^/]+$/.test(url.pathname) && url.pathname !== "/monitors/new",
  );
  const monitorId = new URL(page.url()).pathname.split("/monitors/")[1]!;
  await expect(page.getByRole("heading", { name: MONITOR_NAME })).toBeVisible();
  await audit(page, "monitor detail (light)");
  await setDashboardTheme(page, "dark");
  await audit(page, "monitor detail (dark)");
  await setDashboardTheme(page, "light");

  await page.goto(`/monitors/${monitorId}/edit`);
  await expect(page.getByRole("heading", { name: "Edit monitor" })).toBeVisible();
  await audit(page, "edit monitor");

  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Monitors" })).toBeVisible();
  await audit(page, "monitors list (light)");
  await setDashboardTheme(page, "dark");
  await audit(page, "monitors list (dark)");
  await setDashboardTheme(page, "light");

  // ---- create status page via the dashboard API proxy ----
  const created = await page.evaluate(
    async ({ name, slug, monitorId: id }) => {
      const res = await fetch("/api/status-pages", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name, slug, monitorIds: [id] }),
      });
      return { ok: res.ok, status: res.status, body: (await res.json().catch(() => null)) as { id?: string } | null };
    },
    { name: PAGE_NAME, slug: PAGE_SLUG, monitorId },
  );
  expect(created.ok, `status page create failed (${created.status})`).toBe(true);
  const statusPageId = created.body?.id;
  expect(statusPageId).toBeTruthy();

  await page.goto("/status-pages");
  await expect(page.getByRole("heading", { name: "Status pages" })).toBeVisible();
  await audit(page, "status pages list");

  await page.goto(`/status-pages/${statusPageId}`);
  await expect(page.getByRole("heading", { name: PAGE_NAME })).toBeVisible();
  await audit(page, "status page designer");
  // Keyboard: open the Add monitors dialog, verify the focus trap, Escape
  // closes it and returns focus to the trigger.
  const addMonitors = page.getByRole("button", { name: "Add monitors" });
  await addMonitors.focus();
  await page.keyboard.press("Enter");
  await assertDialogTrapsFocusAndRestores(page);
  await expect(addMonitors).toBeFocused();

  // ---- maintenance windows page + ConfirmAction (Escape/keyboard) ----
  await page.goto("/maintenance");
  await expect(page.getByRole("heading", { name: "Maintenance windows" })).toBeVisible();
  await audit(page, "maintenance windows");

  await page.goto("/settings/general");
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await audit(page, "settings general");

  await page.goto("/settings/channels");
  await expect(page.getByRole("heading", { name: "Notification channels" })).toBeVisible();
  await audit(page, "settings channels");
  // Open the "New channel" modal with the keyboard, verify focus containment
  // + Escape restore.
  const newChannel = page.getByRole("button", { name: "New channel" });
  await newChannel.focus();
  await page.keyboard.press("Enter");
  await assertDialogTrapsFocusAndRestores(page);
  await expect(newChannel).toBeFocused();

  await page.goto("/settings/members");
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await audit(page, "settings members");

  await page.goto("/workspaces");
  await expect(page.getByRole("heading", { name: "Workspaces" })).toBeVisible();
  await audit(page, "workspaces");

  await page.goto("/account");
  await expect(page.getByRole("heading", { name: "Account" })).toBeVisible();
  await audit(page, "account profile");

  // ---- mobile: layout + drawer focus trap ----
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Monitors" })).toBeVisible();
  await audit(page, "monitors list (mobile)");
  const mobileTrigger = page.getByTestId("mobile-nav-trigger");
  await mobileTrigger.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("mobile-nav-panel")).toBeVisible();
  await audit(page, "mobile navigation drawer");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("mobile-nav-panel")).toBeHidden();
  await expect(mobileTrigger).toBeFocused();
  await page.setViewportSize({ width: 1280, height: 800 });

  // ---- public status page (light + dark + mobile) ----
  await page.goto(`${STATUSPAGE_URL}/`);
  await expect(page.getByRole("heading", { name: "Status Pages" })).toBeVisible();
  await audit(page, "status page landing");

  await page.emulateMedia({ colorScheme: "light" });
  await page.goto(`${STATUSPAGE_URL}/${PAGE_SLUG}`);
  await expect(page.getByRole("heading", { name: PAGE_NAME })).toBeVisible();
  await expect(page.getByText(MONITOR_NAME)).toBeVisible();
  await audit(page, "public status page (light)");

  await page.emulateMedia({ colorScheme: "dark" });
  await page.waitForTimeout(150);
  await audit(page, "public status page (dark)");
  await page.setViewportSize({ width: 390, height: 844 });
  await audit(page, "public status page (mobile)");
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 1280, height: 800 });

  // ---- cleanup (back on the dashboard origin so /api/* proxies resolve) ----
  await page.goto("/");
  if (statusPageId) {
    const deletedPage = await page.evaluate(async (id) => {
      const res = await fetch(`/api/status-pages/${id}`, { method: "DELETE" });
      return res.ok;
    }, statusPageId);
    expect(deletedPage).toBe(true);
  }
  const deletedMonitor = await page.evaluate(async (id) => {
    const res = await fetch(`/api/monitors/${id}`, { method: "DELETE" });
    return res.ok;
  }, monitorId);
  expect(deletedMonitor).toBe(true);
});
