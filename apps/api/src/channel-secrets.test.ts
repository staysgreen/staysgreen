import { describe, expect, it } from "vitest";
import type { NotificationChannel } from "@staysgreen/db";
import {
  CHANNEL_SECRET_FIELDS,
  INTERNAL_SECRETS_HEADER,
  REDACTED_CHANNEL_SECRET,
  isRedactedChannelValue,
  redactChannelSecrets,
  signInternalSecretsHeader,
  verifyInternalSecretsHeader,
} from "./channel-secrets";

function baseChannel(overrides: Partial<NotificationChannel> = {}): NotificationChannel {
  return {
    id: "c1",
    workspaceId: "w1",
    name: "Ops",
    type: "webhook",
    slackWebhookUrl: "https://hooks.slack.com/services/T/B/X",
    telegramChatId: null,
    emailTo: null,
    webhookUrl: "https://hooks.example.com/x",
    webhookSecret: "s3cret",
    discordWebhookUrl: "https://discord.com/api/webhooks/1/abc",
    ntfyServerUrl: "https://ntfy.sh",
    ntfyTopic: "ops",
    ntfyToken: "tk_secret",
    ntfyPriority: 4,
    ntfyTags: "warning",
    gotifyServerUrl: "https://gotify.example.com",
    gotifyAppToken: "A.secret",
    gotifyPriority: 5,
    teamsWebhookUrl: "https://contoso.webhook.office.com/webhookb2/abc",
    pagerdutyRoutingKey: "0123456789abcdef0123456789abcdef",
    notifyOn: "all",
    createdAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

describe("redactChannelSecrets", () => {
  it("replaces every non-null secret field with the sentinel and preserves non-secrets", () => {
    const redacted = redactChannelSecrets(baseChannel());
    for (const field of CHANNEL_SECRET_FIELDS) {
      expect(redacted[field]).toBe(REDACTED_CHANNEL_SECRET);
    }
    expect(redacted.name).toBe("Ops");
    expect(redacted.ntfyServerUrl).toBe("https://ntfy.sh");
    expect(redacted.ntfyTopic).toBe("ops");
    expect(redacted.ntfyPriority).toBe(4);
    expect(redacted.ntfyTags).toBe("warning");
    expect(redacted.gotifyServerUrl).toBe("https://gotify.example.com");
    expect(redacted.gotifyPriority).toBe(5);
  });

  it("keeps null secrets as null and does not mutate the input", () => {
    const input = baseChannel({ ntfyToken: null, pagerdutyRoutingKey: null });
    const redacted = redactChannelSecrets(input);
    expect(redacted.webhookSecret).toBe(REDACTED_CHANNEL_SECRET);
    expect(redacted.ntfyToken).toBeNull();
    expect(redacted.pagerdutyRoutingKey).toBeNull();
    expect(input.webhookSecret).toBe("s3cret");
    expect(input.ntfyToken).toBeNull();
  });

  it("recognizes the sentinel", () => {
    expect(isRedactedChannelValue(REDACTED_CHANNEL_SECRET)).toBe(true);
    expect(isRedactedChannelValue("real")).toBe(false);
    expect(isRedactedChannelValue(null)).toBe(false);
    expect(isRedactedChannelValue(undefined)).toBe(false);
  });
});

describe("internal secrets header", () => {
  const secret = "unit-test-secret-0123456789abcdef";

  it("signs and verifies a short-lived token", () => {
    const now = 1_800_000_000_000;
    const value = signInternalSecretsHeader(secret, now);
    expect(INTERNAL_SECRETS_HEADER).toBe("x-staysgreen-internal-secrets");
    expect(value.startsWith("v1.")).toBe(true);
    expect(verifyInternalSecretsHeader(secret, value, now)).toBe(true);
    // valid within TTL
    expect(verifyInternalSecretsHeader(secret, value, now + 20_000)).toBe(true);
    // expired
    expect(verifyInternalSecretsHeader(secret, value, now + 60_000)).toBe(false);
  });

  it("rejects malformed, tampered, wrong-secret and far-future tokens", () => {
    const now = 1_800_000_000_000;
    const value = signInternalSecretsHeader(secret, now);
    expect(verifyInternalSecretsHeader(secret, undefined, now)).toBe(false);
    expect(verifyInternalSecretsHeader(secret, "", now)).toBe(false);
    expect(verifyInternalSecretsHeader(secret, "v1.nope.deadbeef", now)).toBe(false);
    expect(verifyInternalSecretsHeader(secret, "v2.123.abc", now)).toBe(false);
    expect(verifyInternalSecretsHeader(secret, value + "0", now)).toBe(false);
    expect(verifyInternalSecretsHeader("other-secret", value, now)).toBe(false);
    const farFuture = signInternalSecretsHeader(secret, now + 1_000_000);
    expect(verifyInternalSecretsHeader(secret, farFuture, now)).toBe(false);
    // tampered signature of same length still fails timing-safe compare
    const tampered = value.slice(0, -1) + (value.endsWith("a") ? "b" : "a");
    expect(verifyInternalSecretsHeader(secret, tampered, now)).toBe(false);
  });
});
