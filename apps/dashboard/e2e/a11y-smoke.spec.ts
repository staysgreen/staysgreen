/**
 * Dependency-free accessibility + visual-layout smoke checks:
 *   - every visible interactive control has an accessible name
 *   - images carry alt text (empty alt allowed for decorative images)
 *   - pages declare lang="en", expose a visible h1 and never overflow
 *     horizontally at desktop (1440px) or mobile (390px) widths
 *   - dark theme applies via the persisted theme script
 *   - the mobile navigation drawer opens/closes with keyboard (Escape)
 */
import { expect, test, type Page } from "@playwright/test";
import {
  STATUSPAGE_URL,
  apiLogin,
  createMonitorViaApi,
  createStatusPageViaApi,
  mcpEnabled,
  newAccount,
  registerAccount,
  uniqueSuffix,
} from "./helpers";

interface AuditReport {
  lang: string;
  overflow: number;
  innerWidth: number;
  missingAlt: number;
  unnamed: string[];
  visibleH1: number;
}

async function auditPage(page: Page, label: string): Promise<void> {
  const report = await page.evaluate((): AuditReport => {
    const isVisible = (el: Element): boolean => {
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return false;
      const style = getComputedStyle(el);
      if (style.visibility === "hidden" || style.display === "none") return false;
      // Elements hidden from the accessibility tree don't need accessible names.
      if (el.closest('[aria-hidden="true"], [inert]')) return false;
      return true;
    };

    const doc = document.documentElement;
    const missingAlt = [...document.querySelectorAll("img")].filter(
      (img) => img.getAttribute("alt") === null,
    ).length;

    const controls = [
      ...document.querySelectorAll("button, a[href], input, select, textarea"),
    ].filter(isVisible);
    const unnamed: string[] = [];
    for (const el of controls) {
      const aria = el.getAttribute("aria-label")?.trim() ?? "";
      const labelledBy = el.getAttribute("aria-labelledby");
      const labelledByText = labelledBy
        ? labelledBy
            .split(/\s+/)
            .map((id) => document.getElementById(id)?.textContent?.trim() ?? "")
            .join(" ")
            .trim()
        : "";
      let name = aria || labelledByText || el.getAttribute("title")?.trim() || "";
      if (!name) {
        if (
          el instanceof HTMLInputElement ||
          el instanceof HTMLTextAreaElement ||
          el instanceof HTMLSelectElement
        ) {
          const labels = el.labels
            ? [...el.labels]
                .map((label) => label.textContent?.trim() ?? "")
                .join(" ")
                .trim()
            : "";
          name = labels || el.getAttribute("placeholder")?.trim() || "";
        }
      }
      if (!name) {
        const enclosingLabel = el.closest("label")?.textContent?.trim() ?? "";
        name = enclosingLabel || el.textContent?.trim() || "";
      }
      if (!name) {
        name = [...el.querySelectorAll("img[alt]")]
          .map((img) => img.getAttribute("alt")?.trim() ?? "")
          .join(" ")
          .trim();
      }
      if (!name) {
        name = [...el.querySelectorAll("svg title")]
          .map((title) => title.textContent?.trim() ?? "")
          .join(" ")
          .trim();
      }
      if (!name) {
        const id = el.id ? `#${el.id}` : "";
        const cls = typeof el.className === "string" && el.className
          ? `.${el.className.split(/\s+/)[0]}`
          : "";
        unnamed.push(`${el.tagName.toLowerCase()}${id}${cls}`);
      }
    }

    const visibleH1 = [...document.querySelectorAll("h1")].filter(isVisible).length;
    return {
      lang: doc.lang,
      overflow: Math.max(0, doc.scrollWidth - window.innerWidth),
      innerWidth: window.innerWidth,
      missingAlt,
      unnamed,
      visibleH1,
    };
  });

  expect(report.lang, `${label}: html lang`).toBe("en");
  expect(report.missingAlt, `${label}: images without alt`).toBe(0);
  expect(report.unnamed, `${label}: visible controls without accessible name`).toEqual([]);
  // A wide child (e.g. a horizontal scroller in a grid) must not widen the
  // layout viewport itself on mobile — innerWidth must match the device width.
  const expectedWidth = page.viewportSize()?.width ?? report.innerWidth;
  expect(report.innerWidth, `${label}: layout viewport width`).toBeLessThanOrEqual(
    expectedWidth + 1,
  );
  expect(report.overflow, `${label}: horizontal overflow in px`).toBeLessThanOrEqual(1);
  expect(report.visibleH1, `${label}: visible h1 count`).toBeGreaterThanOrEqual(1);
}

test("accessibility smoke: login page labels and layout", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByRole("tab", { name: "Register" })).toBeVisible();
  await expect(page.getByLabel("E-mail")).toBeVisible();
  await expect(page.getByLabel("Password")).toBeVisible();
  await auditPage(page, "login desktop light");

  // Keyboard focus reaches the form fields in order (the forgot-password link
  // sits between the e-mail and password inputs on the login tab).
  await page.getByLabel("E-mail").focus();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Forgot password?" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByLabel("Password")).toBeFocused();

  await page.setViewportSize({ width: 390, height: 844 });
  await auditPage(page, "login mobile light");
});

test("accessibility + visual smoke: dashboard light/dark/mobile and public status page", async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const suffix = uniqueSuffix("a11y");
  const account = newAccount("a11y");
  await registerAccount(request, account);
  const jwt = await apiLogin(request, account);
  const monitor = await createMonitorViaApi(request, jwt, {
    name: `Smoke Monitor ${suffix}`,
    target: "https://example.com",
  });
  const slug = `e2e-a11y-${suffix}`;
  const pageName = `E2E Smoke ${suffix}`;
  await createStatusPageViaApi(request, jwt, {
    name: pageName,
    slug,
    monitorIds: [monitor.id],
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/login");
  await page.getByLabel("E-mail").fill(account.email);
  await page.getByLabel("Password").fill(account.password);
  await page.getByRole("button", { name: "Log in" }).click();
  await page.waitForURL((url) => url.pathname === "/");
  await expect(page.getByRole("heading", { name: "Monitors" })).toBeVisible();
  await auditPage(page, "dashboard desktop light");

  // Dark theme is applied by the pre-hydration script from localStorage.
  await page.evaluate(() => localStorage.setItem("theme", "dark"));
  await page.reload();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await expect(page.getByRole("heading", { name: "Monitors" })).toBeVisible();
  await auditPage(page, "dashboard desktop dark");
  await page.evaluate(() => localStorage.setItem("theme", "light"));

  // Mobile dashboard: no horizontal overflow, drawer opens and Escape closes.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(page.getByTestId("mobile-nav-trigger")).toBeVisible();
  await auditPage(page, "dashboard mobile light");
  await page.getByTestId("mobile-nav-trigger").click();
  const drawer = page.getByTestId("mobile-nav-panel");
  await expect(drawer).toBeVisible();
  await expect(drawer.getByRole("link", { name: "Maintenance" })).toBeVisible();
  await expect(drawer.getByRole("link", { name: "Settings" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);

  await page.goto("/maintenance");
  await expect(page.getByRole("heading", { name: "Maintenance windows" })).toBeVisible();
  await auditPage(page, "maintenance mobile light");

  // Settings pages (horizontal settings nav must scroll inside itself, not
  // widen the layout viewport).
  if (await mcpEnabled(request)) {
    await page.goto("/settings/mcp");
    await expect(page.getByRole("heading", { name: "MCP & AI access" })).toBeVisible();
    await auditPage(page, "MCP settings mobile light");
  }

  // Public status page at desktop and mobile widths.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${STATUSPAGE_URL}/${slug}`);
  await expect(page.getByRole("heading", { name: pageName })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Subscribe to updates" })).toBeVisible();
  await auditPage(page, "status page desktop");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(page.getByRole("heading", { name: pageName })).toBeVisible();
  await expect(page.getByLabel("E-mail address")).toBeVisible();
  await auditPage(page, "status page mobile");
});
