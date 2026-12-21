/**
 * Monitor export / import (format v1) round-trip + validation, and bulk
 * monitor actions (pause / resume / delete) from the dashboard UI.
 */
import { expect, test } from "@playwright/test";
import {
  API_URL,
  bearerHeaders,
  createMonitorViaApi,
  registerAndLogin,
  uniqueSuffix,
} from "./helpers";

interface ExportPayload {
  version: number;
  exportedAt: string;
  monitors: Array<Record<string, unknown>>;
}

test("monitor export/import: JSON download, round-trip, partial failure validation", async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const { jwt } = await registerAndLogin(page, request, "transfer");
  const suffix = uniqueSuffix("transfer");
  const originalName = `Original ${suffix}`;
  await createMonitorViaApi(request, jwt, {
    name: originalName,
    target: "https://example.com",
    intervalSeconds: 60,
  });

  await page.goto("/");
  await expect(page.getByRole("row").filter({ hasText: originalName })).toBeVisible();

  // ---- export through the UI (blob download) ----
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByTestId("export-monitors").click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^monitors-export-\d{4}-\d{2}-\d{2}\.json$/);
  await expect(page.getByText("Exported 1 monitor(s).")).toBeVisible();

  // ---- export through the API (contract + portable payload) ----
  const exportRes = await request.get(`${API_URL}/v1/monitors/export`, {
    headers: { authorization: `Bearer ${jwt}` },
  });
  expect(exportRes.status()).toBe(200);
  expect(exportRes.headers()["content-type"]).toContain("application/json");
  expect(exportRes.headers()["content-disposition"]).toMatch(
    /^attachment; filename="monitors-export-\d{4}-\d{2}-\d{2}\.json"$/,
  );
  const payload = (await exportRes.json()) as ExportPayload;
  expect(payload.version).toBe(1);
  expect(Number.isNaN(Date.parse(payload.exportedAt))).toBe(false);
  expect(payload.monitors).toHaveLength(1);
  const exported = payload.monitors[0]!;
  expect(exported.name).toBe(originalName);
  expect(exported.type).toBe("http");
  expect(exported.target).toBe("https://example.com");
  expect(exported.paused).toBe(false);
  for (const forbidden of ["id", "workspaceId", "userId", "consecutiveFailures"]) {
    expect(exported).not.toHaveProperty(forbidden);
  }

  // ---- import through the UI with validation errors first ----
  const renamedName = `Renamed ${suffix}`;
  const importedName = `Imported Paused ${suffix}`;
  const brokenName = `Broken ${suffix}`;
  const partialName = `Partial ${suffix}`;

  await page.getByTestId("import-monitors").click();
  const dialog = page.getByTestId("import-dialog");
  await expect(dialog).toBeVisible();
  // The visually hidden file input still has an accessible name for screen readers.
  await expect(page.getByLabel("Choose monitor JSON file")).toBeAttached();
  const textarea = dialog.getByTestId("import-json");
  const submit = dialog.getByTestId("import-submit");

  await textarea.fill("{not valid json");
  await expect(dialog.getByTestId("import-preview-error")).toHaveText("Not valid JSON.");
  await expect(submit).toBeDisabled();

  await textarea.fill('{"foo": true}');
  await expect(dialog.getByTestId("import-preview-error")).toHaveText(
    'Expected an object with a "monitors" array (export file format).',
  );
  await expect(submit).toBeDisabled();

  const importPayload = {
    version: 1,
    exportedAt: new Date().toISOString(),
    monitors: [
      { ...exported, name: renamedName, intervalSeconds: 120, pinned: false },
      {
        name: importedName,
        type: "http",
        target: "https://example.org",
        intervalSeconds: 30,
        paused: true,
      },
    ],
  };
  await textarea.fill(JSON.stringify(importPayload));
  await expect(dialog.getByTestId("import-preview-count")).toContainText("2 monitor(s) found");
  await expect(submit).toBeEnabled();
  await submit.click();

  const result = dialog.getByTestId("import-result");
  await expect(result).toBeVisible();
  await expect(result).toContainText("Created 2 monitor(s)");
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toHaveCount(0);

  await expect(page.getByRole("row").filter({ hasText: renamedName })).toBeVisible();
  const importedRow = page.getByRole("row").filter({ hasText: importedName });
  await expect(importedRow).toBeVisible();
  await expect(importedRow.getByText("paused", { exact: true })).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: renamedName }).getByText("120s")).toBeVisible();
  await expect(page.getByText("3 monitors")).toBeVisible();

  // Verify persisted fields / paused state through the API.
  const listRes = await request.get(`${API_URL}/v1/monitors`, {
    headers: { authorization: `Bearer ${jwt}` },
  });
  expect(listRes.status()).toBe(200);
  const monitors = (await listRes.json()) as Array<{
    name: string;
    intervalSeconds: number;
    status: string;
  }>;
  expect(monitors).toHaveLength(3);
  expect(
    monitors.find((m) => m.name === renamedName),
  ).toMatchObject({ intervalSeconds: 120, status: "pending" });
  expect(monitors.find((m) => m.name === importedName)).toMatchObject({ status: "paused" });
  expect(monitors.find((m) => m.name === originalName)).toBeTruthy();

  // ---- best-effort import: one valid row + one invalid row ----
  await page.getByTestId("import-monitors").click();
  await expect(dialog).toBeVisible();
  await dialog.getByTestId("import-json").fill(
    JSON.stringify({
      monitors: [
        { name: brokenName, type: "http", target: "not-a-url" },
        { name: partialName, type: "http", target: "https://example.net" },
      ],
    }),
  );
  await expect(dialog.getByTestId("import-preview-count")).toContainText("2 monitor(s) found");
  await dialog.getByTestId("import-submit").click();
  await expect(result).toBeVisible();
  await expect(result).toContainText("Created 1 monitor(s)");
  await expect(result).toContainText("1 failed");
  await expect(result).toContainText(/http monitors require a valid URL/);
  await dialog.getByRole("button", { name: "Done" }).click();

  await expect(page.getByRole("row").filter({ hasText: partialName })).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: brokenName })).toHaveCount(0);
  await expect(page.getByText("4 monitors")).toBeVisible();
});

test("bulk monitor actions: pause, resume and delete from the selection bar", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const { jwt } = await registerAndLogin(page, request, "bulk");
  const suffix = uniqueSuffix("bulk");
  const firstName = `Bulk One ${suffix}`;
  const secondName = `Bulk Two ${suffix}`;
  await createMonitorViaApi(request, jwt, { name: firstName, target: "https://example.com" });
  await createMonitorViaApi(request, jwt, { name: secondName, target: "https://example.org" });

  await page.goto("/");
  const row = page.getByRole("row").filter({ hasText: firstName });
  await expect(row).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: secondName })).toBeVisible();

  // pause
  await row.getByRole("checkbox").click();
  await expect(page.getByText("1 selected")).toBeVisible();
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(page.getByText("1 monitor paused.")).toBeVisible();
  await expect(row.getByText("paused", { exact: true })).toBeVisible();

  // resume (paused -> pending)
  await row.getByRole("checkbox").click();
  await expect(page.getByText("1 selected")).toBeVisible();
  await page.getByRole("button", { name: "Resume", exact: true }).click();
  await expect(page.getByText("1 monitor resumed.")).toBeVisible();
  await expect(row.getByText("pending", { exact: true })).toBeVisible();

  // delete with confirmation
  await row.getByRole("checkbox").click();
  await expect(page.getByText("1 selected")).toBeVisible();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  const alert = page.getByRole("alertdialog");
  await expect(alert.getByRole("heading", { name: "Delete 1 monitor?" })).toBeVisible();
  await alert.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByRole("row").filter({ hasText: firstName })).toHaveCount(0);
  await expect(page.getByRole("row").filter({ hasText: secondName })).toBeVisible();

  const listRes = await request.get(`${API_URL}/v1/monitors`, {
    headers: bearerHeaders(jwt),
  });
  const remaining = (await listRes.json()) as Array<{ name: string }>;
  expect(remaining.map((m) => m.name)).toEqual([secondName]);
});
