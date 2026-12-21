/**
 * Maintenance windows + status-page upcoming-maintenance toggle + active
 * maintenance suppression:
 *   - validation errors in the create dialog
 *   - create a recurring (weekly) window, edit it, see it on the dashboard
 *   - enable "Show upcoming maintenance" in the status-page designer and
 *     verify it publishes on the SSR status page
 *   - an active scoped window marks only its monitor as in maintenance in the
 *     API/dashboard/public page, and deleting it lifts the suppression
 */
import { expect, test } from "@playwright/test";
import {
  API_URL,
  STATUSPAGE_URL,
  bearerHeaders,
  createMaintenanceViaApi,
  createMonitorViaApi,
  createStatusPageViaApi,
  registerAndLogin,
  uniqueSuffix,
} from "./helpers";

function localDateTimeInput(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

test("maintenance windows: create/edit/upcoming toggle/suppression/delete", async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const { jwt } = await registerAndLogin(page, request, "maint");
  const suffix = uniqueSuffix("maint");

  const primary = await createMonitorViaApi(request, jwt, {
    name: `Primary ${suffix}`,
    target: "https://example.com",
  });
  const secondary = await createMonitorViaApi(request, jwt, {
    name: `Secondary ${suffix}`,
    target: "https://example.org",
  });
  const slug = `e2e-maint-${suffix}`;
  const pageName = `E2E Maintenance ${suffix}`;
  const statusPage = await createStatusPageViaApi(request, jwt, {
    name: pageName,
    slug,
    monitorIds: [primary.id, secondary.id],
  });

  // Mark both monitors healthy so maintenance suppression transitions have
  // observable "up" -> "maintenance" -> "up" states (new monitors start pending).
  for (const monitor of [primary, secondary]) {
    const res = await request.patch(`${API_URL}/v1/monitors/${monitor.id}`, {
      headers: bearerHeaders(jwt),
      data: { status: "up" },
    });
    expect(res.status()).toBe(200);
    expect(((await res.json()) as { status: string }).status).toBe("up");
  }

  // ---- API validation: endsAt must be after startsAt; weekly < 7 days ----
  const starts = new Date(Date.now() + 2 * 24 * 3600_000);
  starts.setSeconds(0, 0);
  const invalidOrder = await request.post(`${API_URL}/v1/maintenance-windows`, {
    headers: bearerHeaders(jwt),
    data: {
      name: "Invalid order",
      startsAt: starts.toISOString(),
      endsAt: new Date(starts.getTime() - 60_000).toISOString(),
    },
  });
  expect(invalidOrder.status()).toBe(400);
  expect(await invalidOrder.json()).toMatchObject({ error: "invalid_body" });

  const invalidWeekly = await request.post(`${API_URL}/v1/maintenance-windows`, {
    headers: bearerHeaders(jwt),
    data: {
      name: "Too long weekly",
      startsAt: starts.toISOString(),
      endsAt: new Date(starts.getTime() + 7 * 24 * 3600_000).toISOString(),
      recurrence: "weekly",
    },
  });
  expect(invalidWeekly.status()).toBe(400);

  // ---- dashboard empty state + create dialog validation ----
  const weeklyName = `Weekly DB upgrade ${suffix}`;
  const weeklyUpdatedName = `${weeklyName} (updated)`;
  const startsLocal = localDateTimeInput(starts);
  const endsLocal = localDateTimeInput(new Date(starts.getTime() + 3600_000));
  const badEndsLocal = localDateTimeInput(new Date(starts.getTime() - 3600_000));

  await page.goto("/maintenance");
  await expect(page.getByRole("heading", { name: "Maintenance windows" })).toBeVisible();
  await expect(page.getByText("No maintenance windows scheduled.")).toBeVisible();

  await page.getByRole("button", { name: "Schedule maintenance" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Schedule maintenance" })).toBeVisible();
  await dialog.getByLabel("Name").fill(weeklyName);
  await dialog.getByLabel("Starts").fill(startsLocal);
  await dialog.getByLabel("Ends").fill(badEndsLocal);
  await dialog.getByRole("button", { name: "Schedule window" }).click();
  await expect(dialog.getByText("endsAt must be after startsAt and weekly windows must be shorter than 7 days.")).toBeVisible();
  await expect(dialog).toBeVisible();

  await dialog.getByLabel("Ends").fill(endsLocal);
  await dialog.getByRole("combobox", { name: "Recurrence" }).click();
  await page.getByRole("option", { name: "Weekly (same time & duration)" }).click();
  await dialog.getByRole("button", { name: "Schedule window" }).click();
  await expect(dialog).toHaveCount(0);

  let row = page.getByRole("row").filter({ hasText: weeklyName });
  await expect(row).toBeVisible();
  await expect(row.getByText("weekly", { exact: true })).toBeVisible();
  await expect(page.getByText(/1 windows/)).toBeVisible();

  // ---- edit the window name ----
  await row.getByRole("button", { name: `Edit maintenance window ${weeklyName}` }).click();
  const editDialog = page.getByRole("dialog");
  await expect(editDialog.getByRole("heading", { name: "Edit maintenance window" })).toBeVisible();
  await editDialog.getByLabel("Name").fill(weeklyUpdatedName);
  await editDialog.getByRole("button", { name: "Save changes" }).click();
  await expect(editDialog).toHaveCount(0);
  await expect(page.getByRole("row").filter({ hasText: weeklyUpdatedName })).toBeVisible();

  // ---- enable upcoming maintenance in the status-page designer ----
  await page.goto(`/status-pages/${statusPage.id}`);
  await expect(page.getByRole("heading", { name: pageName })).toBeVisible();
  const upcomingToggle = page.getByRole("checkbox", { name: /Show upcoming maintenance/ });
  await expect(upcomingToggle).not.toBeChecked();
  await upcomingToggle.click();
  await expect(upcomingToggle).toBeChecked();
  const saveResponse = page.waitForResponse(
    (res) =>
      res.url().includes(`/api/status-pages/${statusPage.id}`) &&
      res.request().method() === "PATCH",
  );
  await page.getByRole("button", { name: "Save changes" }).click();
  const saveRes = await saveResponse;
  expect(saveRes.ok()).toBe(true);

  const publicApiRes = await request.get(`${API_URL}/v1/public/status-pages/${slug}`);
  expect(publicApiRes.status()).toBe(200);
  const publicApi = (await publicApiRes.json()) as {
    showUpcomingMaintenance: boolean;
    upcomingMaintenance: Array<{ name: string; recurrence: string }>;
  };
  expect(publicApi.showUpcomingMaintenance).toBe(true);
  expect(publicApi.upcomingMaintenance.map((w) => w.name)).toContain(weeklyUpdatedName);
  expect(publicApi.upcomingMaintenance.find((w) => w.name === weeklyUpdatedName)?.recurrence).toBe(
    "weekly",
  );

  // ---- public SSR page lists the upcoming window ----
  await page.goto(`${STATUSPAGE_URL}/${slug}`);
  await expect(page.getByRole("heading", { name: pageName })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Scheduled maintenance" })).toBeVisible();
  const upcomingItem = page.locator(".spt-classic-window").filter({ hasText: weeklyUpdatedName });
  await expect(upcomingItem).toBeVisible();
  await expect(upcomingItem.getByText(/weekly/)).toBeVisible();
  await expect(upcomingItem.getByText(/UTC$/)).toBeVisible();

  // ---- active scoped window suppresses only the primary monitor ----
  const activeName = `Active deploy ${suffix}`;
  await createMaintenanceViaApi(request, jwt, {
    name: activeName,
    startsAt: new Date(Date.now() - 5 * 60_000).toISOString(),
    endsAt: new Date(Date.now() + 60 * 60_000).toISOString(),
    monitorIds: [primary.id],
  });

  const monitorsRes = await request.get(`${API_URL}/v1/monitors`, {
    headers: { authorization: `Bearer ${jwt}` },
  });
  expect(monitorsRes.status()).toBe(200);
  const monitors = (await monitorsRes.json()) as Array<{
    id: string;
    isInMaintenance?: boolean;
  }>;
  expect(monitors.find((m) => m.id === primary.id)?.isInMaintenance).toBe(true);
  expect(monitors.find((m) => m.id === secondary.id)?.isInMaintenance).toBe(false);

  await page.goto("/");
  const primaryRow = page.getByRole("row").filter({ hasText: primary.name });
  await expect(primaryRow.getByText("maintenance", { exact: true })).toBeVisible();
  const secondaryRow = page.getByRole("row").filter({ hasText: secondary.name });
  await expect(secondaryRow.getByText("up", { exact: true })).toBeVisible();

  await page.goto(`${STATUSPAGE_URL}/${slug}`);
  await expect(
    page.getByText("Maintenance in progress — checks are running but no incidents will be raised"),
  ).toBeVisible();
  const primaryPublic = page.locator(".spt-monitor").filter({ hasText: primary.name });
  await expect(primaryPublic.getByText("maintenance", { exact: true })).toBeVisible();
  const secondaryPublic = page.locator(".spt-monitor").filter({ hasText: secondary.name });
  await expect(secondaryPublic.getByText("up", { exact: true })).toBeVisible();

  // ---- delete the active window from the dashboard (confirm dialog) ----
  await page.goto("/maintenance");
  const activeRow = page.getByRole("row").filter({ hasText: activeName });
  await expect(activeRow).toBeVisible();
  await activeRow.getByRole("button", { name: `Delete maintenance window ${activeName}` }).click();
  const deleteDialog = page.getByRole("alertdialog");
  await expect(
    deleteDialog.getByRole("heading", { name: `Delete maintenance window "${activeName}"?` }),
  ).toBeVisible();
  await deleteDialog.getByRole("button", { name: "Delete window" }).click();
  await expect(page.getByRole("row").filter({ hasText: activeName })).toHaveCount(0);
  await expect(page.getByRole("row").filter({ hasText: weeklyUpdatedName })).toBeVisible();

  const monitorsAfter = await request.get(`${API_URL}/v1/monitors`, {
    headers: { authorization: `Bearer ${jwt}` },
  });
  const afterRows = (await monitorsAfter.json()) as Array<{
    id: string;
    isInMaintenance?: boolean;
  }>;
  expect(afterRows.find((m) => m.id === primary.id)?.isInMaintenance).toBe(false);

  await page.goto(`${STATUSPAGE_URL}/${slug}`);
  await expect(page.getByText("All systems operational")).toBeVisible();
  await expect(
    page.locator(".spt-monitor").filter({ hasText: primary.name }).getByText("maintenance", { exact: true }),
  ).toHaveCount(0);
});
