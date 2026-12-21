/**
 * High-risk regression flows not covered by the main specs:
 *   - notification channel UI: create, edit, send test with SMTP unset
 *     (surfaces the smtp_not_configured 503 as a toast), delete
 *   - status-page component group reorder: full-permutation API validation +
 *     SSR public page ordering with member monitors under their group
 */
import { expect, test } from "@playwright/test";
import {
  API_URL,
  STATUSPAGE_URL,
  apiLogin,
  bearerHeaders,
  createMonitorViaApi,
  createStatusPageViaApi,
  newAccount,
  registerAccount,
  registerAndLogin,
  uniqueSuffix,
} from "./helpers";

test("notification channel: create, edit, send test (SMTP unset), delete", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const { jwt } = await registerAndLogin(page, request, "channel");
  const suffix = uniqueSuffix("channel");

  const featuresRes = await request.get(`${API_URL}/v1/features`, {
    headers: bearerHeaders(jwt),
  });
  expect(featuresRes.status()).toBe(200);
  const features = (await featuresRes.json()) as { email?: boolean; telegram?: boolean };
  test.skip(
    features.email === true,
    "E2E expects SMTP to be unset so the unconfigured test-send path is deterministic",
  );

  const channelName = `E2E Alerts ${suffix}`;
  const updatedName = `${channelName} updated`;

  await page.goto("/settings/channels");
  await expect(page.getByRole("heading", { name: "Notification channels" })).toBeVisible();
  await expect(page.getByText("No notification channels yet.")).toBeVisible();

  await page.getByRole("button", { name: "New channel" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "New notification channel" })).toBeVisible();
  await dialog.getByLabel("Name").fill(channelName);
  await dialog.getByRole("combobox", { name: "Type" }).click();
  await page.getByRole("option", { name: "E-mail", exact: true }).click();
  await expect(dialog.getByLabel("E-mail address")).toBeVisible();
  await dialog.getByLabel("E-mail address").fill(`alerts-${suffix}@example.com`);
  await dialog.getByRole("button", { name: "Create channel" }).click();
  await expect(dialog).toHaveCount(0);

  let row = page.getByRole("row").filter({ hasText: channelName });
  await expect(row).toBeVisible();
  await expect(row.getByText("E-mail", { exact: true })).toBeVisible();
  await expect(row.getByText(`alerts-${suffix}@example.com`)).toBeVisible();

  // edit name
  await row.getByRole("button", { name: `Edit channel ${channelName}` }).click();
  const editDialog = page.getByRole("dialog");
  await expect(editDialog.getByRole("heading", { name: "Edit notification channel" })).toBeVisible();
  await editDialog.getByLabel("Name").fill(updatedName);
  await editDialog.getByRole("button", { name: "Save changes" }).click();
  await expect(editDialog).toHaveCount(0);
  row = page.getByRole("row").filter({ hasText: updatedName });
  await expect(row).toBeVisible();

  // contract + UI feedback for an unconfigured e-mail channel
  const channelsRes = await request.get(`${API_URL}/v1/notification-channels`, {
    headers: bearerHeaders(jwt),
  });
  const channels = (await channelsRes.json()) as Array<{ id: string; name: string; type: string }>;
  const channel = channels.find((c) => c.name === updatedName);
  expect(channel).toBeTruthy();
  expect(channel?.type).toBe("email");

  const testApi = await request.post(`${API_URL}/v1/notification-channels/${channel!.id}/test`, {
    headers: bearerHeaders(jwt),
  });
  expect(testApi.status()).toBe(503);
  expect(await testApi.json()).toEqual({ ok: false, error: "smtp_not_configured" });

  await row.getByRole("button", { name: `Send test to ${updatedName}` }).click();
  await expect(
    page.getByText("E-mail is not configured on this server (SMTP_HOST is missing)."),
  ).toBeVisible();

  // delete with confirmation
  await row.getByRole("button", { name: `Delete channel ${updatedName}` }).click();
  const alert = page.getByRole("alertdialog");
  await expect(alert.getByRole("heading", { name: `Delete "${updatedName}"?` })).toBeVisible();
  await alert.getByRole("button", { name: "Delete channel" }).click();
  await expect(page.getByRole("row").filter({ hasText: updatedName })).toHaveCount(0);
  await expect(page.getByText("No notification channels yet.")).toBeVisible();
});

test("status page component groups: assignment + reorder reflected on the public page", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const suffix = uniqueSuffix("groups");
  const account = newAccount("groups");
  await registerAccount(request, account);
  const jwt = await apiLogin(request, account);

  const coreMonitor = await createMonitorViaApi(request, jwt, {
    name: `Core API ${suffix}`,
    target: "https://example.com",
  });
  const edgeMonitor = await createMonitorViaApi(request, jwt, {
    name: `Edge CDN ${suffix}`,
    target: "https://example.org",
  });
  const dataMonitor = await createMonitorViaApi(request, jwt, {
    name: `Data Store ${suffix}`,
    target: "https://example.net",
  });

  const slug = `e2e-groups-${suffix}`;
  const statusPage = await createStatusPageViaApi(request, jwt, {
    name: `E2E Groups ${suffix}`,
    slug,
    monitorIds: [coreMonitor.id, edgeMonitor.id, dataMonitor.id],
  });

  const createGroup = async (name: string) => {
    const res = await request.post(`${API_URL}/v1/status-pages/${statusPage.id}/groups`, {
      headers: bearerHeaders(jwt),
      data: { name },
    });
    expect(res.status()).toBe(201);
    return (await res.json()) as { id: string; name: string; position: number };
  };
  const coreGroup = await createGroup("Core");
  const edgeGroup = await createGroup("Edge");
  const dataGroup = await createGroup("Data");

  // assign one monitor per group
  const assignRes = await request.patch(`${API_URL}/v1/status-pages/${statusPage.id}`, {
    headers: bearerHeaders(jwt),
    data: {
      monitorIds: [coreMonitor.id, edgeMonitor.id, dataMonitor.id],
      assignments: [
        { monitorId: coreMonitor.id, groupId: coreGroup.id },
        { monitorId: edgeMonitor.id, groupId: edgeGroup.id },
        { monitorId: dataMonitor.id, groupId: dataGroup.id },
      ],
    },
  });
  expect(assignRes.status()).toBe(200);

  // invalid reorder: not a full permutation
  const badReorder = await request.post(
    `${API_URL}/v1/status-pages/${statusPage.id}/groups/reorder`,
    {
      headers: bearerHeaders(jwt),
      data: { groupIds: [coreGroup.id, edgeGroup.id] },
    },
  );
  expect(badReorder.status()).toBe(400);
  expect(await badReorder.json()).toEqual({ error: "group_ids_must_be_permutation" });

  // full permutation: Data, Core, Edge
  const reorder = await request.post(`${API_URL}/v1/status-pages/${statusPage.id}/groups/reorder`, {
    headers: bearerHeaders(jwt),
    data: { groupIds: [dataGroup.id, coreGroup.id, edgeGroup.id] },
  });
  expect(reorder.status()).toBe(200);
  expect(await reorder.json()).toEqual({ ok: true });

  const publicRes = await request.get(`${API_URL}/v1/public/status-pages/${slug}`);
  expect(publicRes.status()).toBe(200);
  const publicPage = (await publicRes.json()) as {
    groups: Array<{ name: string; position: number; monitorIds: string[] }>;
  };
  expect(publicPage.groups.map((g) => g.name)).toEqual(["Data", "Core", "Edge"]);
  const positions = publicPage.groups.map((g) => g.position);
  expect(positions).toEqual([...positions].sort((a, b) => a - b));
  expect(publicPage.groups.find((g) => g.name === "Data")?.monitorIds).toEqual([dataMonitor.id]);

  await page.goto(`${STATUSPAGE_URL}/${slug}`);
  await expect(page.getByRole("heading", { name: `E2E Groups ${suffix}` })).toBeVisible();
  const groupNames = await page.locator(".spt-classic-group-name").allTextContents();
  expect(groupNames).toEqual(["Data", "Core", "Edge"]);
  const dataSection = page.locator(".spt-classic-group").filter({ hasText: "Data" });
  await expect(dataSection.getByText(dataMonitor.name)).toBeVisible();
  const coreSection = page.locator(".spt-classic-group").filter({ hasText: "Core" });
  await expect(coreSection.getByText(coreMonitor.name)).toBeVisible();
  const edgeSection = page.locator(".spt-classic-group").filter({ hasText: "Edge" });
  await expect(edgeSection.getByText(edgeMonitor.name)).toBeVisible();
});
