/**
 * Public status-page subscriptions (double opt-in):
 *   - public page renders the subscription form and submits through the
 *     status-page app's same-origin proxy (202 even when SMTP is unset)
 *   - API contract is a generic 202 {ok:true} with no e-mail enumeration and
 *     400 for invalid bodies
 *   - confirm/unsubscribe pages render the invalid/expired token state for
 *     unknown + malformed tokens; the API returns 404 for unknown tokens
 *
 * Valid confirm/unsubscribe tokens are only delivered by e-mail (SMTP is
 * intentionally unset in E2E) so token-state transitions stay covered by the
 * API unit tests; this suite never adds a test-only backdoor to mint tokens.
 */
import { expect, test } from "@playwright/test";
import {
  API_URL,
  STATUSPAGE_URL,
  apiLogin,
  createMonitorViaApi,
  createStatusPageViaApi,
  newAccount,
  registerAccount,
  uniqueSuffix,
} from "./helpers";

test("status page subscriptions: double opt-in form, generic 202, invalid token pages", async ({
  page,
  request,
}) => {
  const suffix = uniqueSuffix("sub");
  const account = newAccount("sub");
  await registerAccount(request, account);
  const jwt = await apiLogin(request, account);
  const monitor = await createMonitorViaApi(request, jwt, {
    name: `Subscribe Monitor ${suffix}`,
    target: "https://example.com",
  });
  const slug = `e2e-sub-${suffix}`;
  const pageName = `E2E Subscribe ${suffix}`;
  await createStatusPageViaApi(request, jwt, {
    name: pageName,
    slug,
    monitorIds: [monitor.id],
  });

  // ---- public page shows the form and submits via /api/subscribe ----
  await page.goto(`${STATUSPAGE_URL}/${slug}`);
  await expect(page.getByRole("heading", { name: pageName })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Subscribe to updates" })).toBeVisible();
  await expect(page.getByText("Get an e-mail when this status page reports incidents or recoveries.")).toBeVisible();

  const formEmail = `reader-${suffix}@example.com`;
  await page.getByLabel("E-mail address").fill(formEmail);
  await page.getByRole("button", { name: "Subscribe" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Check your inbox to confirm your subscription." }),
  ).toHaveText("Check your inbox to confirm your subscription.");
  // The form is replaced by the success state.
  await expect(page.getByRole("button", { name: "Subscribe" })).toHaveCount(0);

  // ---- API contract: generic 202 for fresh + duplicate, no enumeration ----
  // Use distinct X-Forwarded-For keys so repeated local runs never consume the
  // real API's per-IP subscription limiter bucket shared with the SSR proxy.
  const apiEmail = `api-reader-${suffix}@example.com`;
  const subscribe = (email: string, forwardedFor = "203.0.113.10") =>
    request.post(`${API_URL}/v1/public/status-pages/${slug}/subscribe`, {
      headers: { "x-forwarded-for": forwardedFor },
      data: { email },
    });

  const first = await subscribe(apiEmail);
  expect(first.status()).toBe(202);
  expect(await first.json()).toEqual({ ok: true });

  const duplicate = await subscribe(apiEmail);
  expect(duplicate.status()).toBe(202);
  expect(await duplicate.json()).toEqual({ ok: true });

  const badBody = await subscribe("not-an-email", "203.0.113.11");
  expect(badBody.status()).toBe(400);
  expect(await badBody.json()).toEqual({ error: "invalid_body" });

  // ---- invalid/expired token states ----
  const unknownToken = "00000000-0000-4000-8000-000000000000";

  const confirmRes = await request.get(
    `${API_URL}/v1/public/subscriptions/${unknownToken}/confirm`,
  );
  expect(confirmRes.status()).toBe(404);
  expect(await confirmRes.json()).toEqual({ error: "not_found" });

  const malformedConfirm = await request.get(
    `${API_URL}/v1/public/subscriptions/not-a-token/confirm`,
  );
  expect(malformedConfirm.status()).toBe(404);

  const unsubscribeRes = await request.post(
    `${API_URL}/v1/public/subscriptions/${unknownToken}/unsubscribe`,
  );
  expect(unsubscribeRes.status()).toBe(404);
  expect(await unsubscribeRes.json()).toEqual({ error: "not_found" });

  const malformedUnsubscribe = await request.post(
    `${API_URL}/v1/public/subscriptions/not-a-token/unsubscribe`,
  );
  expect(malformedUnsubscribe.status()).toBe(404);

  await page.goto(`${STATUSPAGE_URL}/confirm/${unknownToken}`);
  await expect(page.getByRole("heading", { name: "Link invalid or expired" })).toBeVisible();
  await expect(page.getByText(/This confirmation link doesn't match an active subscription/)).toBeVisible();

  await page.goto(`${STATUSPAGE_URL}/confirm/not-a-token`);
  await expect(page.getByRole("heading", { name: "Link invalid or expired" })).toBeVisible();

  await page.goto(`${STATUSPAGE_URL}/unsubscribe/${unknownToken}`);
  await expect(page.getByRole("heading", { name: "Link invalid" })).toBeVisible();
  await expect(page.getByText(/This unsubscribe link doesn't match an active subscription/)).toBeVisible();

  await page.goto(`${STATUSPAGE_URL}/unsubscribe/not-a-token`);
  await expect(page.getByRole("heading", { name: "Link invalid" })).toBeVisible();

  // Unknown public slugs still 404 (no enumeration through subscribe).
  const unknownPage = await request.get(
    `${API_URL}/v1/public/status-pages/no-such-page-${suffix}`,
  );
  expect(unknownPage.status()).toBe(404);
});
