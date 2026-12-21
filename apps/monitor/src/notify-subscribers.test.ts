/**
 * Unit tests for subscriber incident notifications: fan-out to confirmed
 * status-page subscribers with fake mailer/lookup (no SMTP, no PostgreSQL).
 */
import { describe, expect, it, vi } from "vitest";
import type { Mailer } from "@staysgreen/mailer";
import type { SubscriberTarget } from "@staysgreen/db";
import { createSubscriberNotifier } from "./notify-subscribers";

const TARGETS: SubscriberTarget[] = [
  {
    email: "a@example.com",
    token: "11111111-1111-1111-1111-111111111111",
    statusPageId: "44444444-4444-4444-4444-444444444444",
    slug: "api",
    pageName: "API",
  },
  {
    email: "b@example.com",
    token: "22222222-2222-2222-2222-222222222222",
    statusPageId: "44444444-4444-4444-4444-444444444444",
    slug: "api",
    pageName: "API",
  },
];

const MONITOR = { id: "33333333-3333-3333-3333-333333333333", name: "site" };

function fakeLogger() {
  return { warn: vi.fn(), info: vi.fn(), error: vi.fn() };
}

function fakeMailer(send: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(true)) {
  return { send } as unknown as Mailer;
}

function notifier(overrides: Partial<Parameters<typeof createSubscriberNotifier>[0]> = {}) {
  const mailer = overrides.mailer ?? fakeMailer();
  const lookup = vi.fn().mockResolvedValue(TARGETS);
  const logger = fakeLogger();
  const notify = createSubscriberNotifier({
    db: {} as never,
    mailer,
    publicUrlBase: "https://status.example.com",
    lookup,
    logger: logger as never,
    ...overrides,
  });
  return { mailer, lookup, logger, notify };
}

describe("createSubscriberNotifier", () => {
  it("sends one e-mail per (subscriber, page) on open", async () => {
    const send = vi.fn().mockResolvedValue(true);
    const { notify } = notifier({ mailer: { send } as unknown as Mailer });
    await notify(MONITOR, "opened", "connection refused");
    expect(send).toHaveBeenCalledTimes(2);
    const [to, subject, text] = send.mock.calls[0] as unknown as [string, string, string];
    expect(to).toBe("a@example.com");
    expect(subject).toBe("[DOWN] site — API status page");
    expect(text).toContain("connection refused");
    expect(text).toContain("https://status.example.com/api");
    expect(text).toContain("https://status.example.com/unsubscribe/11111111-1111-1111-1111-111111111111");
  });

  it("announces resolution with no error line", async () => {
    const send = vi.fn().mockResolvedValue(true);
    const { notify } = notifier({ mailer: { send } as unknown as Mailer });
    await notify(MONITOR, "resolved", null);
    const [, subject, text] = send.mock.calls[0] as unknown as [string, string, string];
    expect(subject).toBe("[UP] site — API status page");
    expect(text).not.toContain("Error:");
  });

  it("uses degraded / recovered wording for performance incidents", async () => {
    const send = vi.fn().mockResolvedValue(true);
    const { notify } = notifier({ mailer: { send } as unknown as Mailer });
    await notify(MONITOR, "opened", "Response time 900 ms exceeded 500 ms", "performance");
    const [, subject, text] = send.mock.calls[0] as unknown as [string, string, string];
    expect(subject).toBe("[DEGRADED] site — API status page");
    expect(text).toContain("degraded performance");
    expect(text).toContain("Issue:");
    await notify(MONITOR, "resolved", null, "performance");
    const [, resolvedSubject] = send.mock.calls[2] as unknown as [string, string, string];
    expect(resolvedSubject).toBe("[RECOVERED] site — API status page");
  });

  it("skips silently with ONE warn when SMTP is unconfigured (repeat calls)", async () => {
    const mailer = null;
    const lookup = vi.fn();
    const logger = fakeLogger();
    const notify = createSubscriberNotifier({ db: {} as never, mailer, publicUrlBase: "https://status.example.com", lookup, logger: logger as never });
    await notify(MONITOR, "opened", null);
    await notify(MONITOR, "resolved", null);
    expect(lookup).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith("SMTP_HOST not set — status page subscriber notifications disabled");
  });

  it("skips sends when STATUSPAGE_PUBLIC_URL is unset (e-mails would have no links)", async () => {
    const lookup = vi.fn();
    const logger = fakeLogger();
    const notify = createSubscriberNotifier({ db: {} as never, mailer: fakeMailer(), publicUrlBase: null, lookup, logger: logger as never });
    await notify(MONITOR, "opened", null);
    await notify(MONITOR, "opened", null);
    expect(lookup).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      "STATUSPAGE_PUBLIC_URL not set — subscriber incident e-mails have no links, sending skipped",
    );
  });

  it("warns (and keeps going) when the SMTP send fails", async () => {
    const { mailer, logger, notify } = notifier({ mailer: fakeMailer(vi.fn().mockResolvedValue(false)) });
    await notify(MONITOR, "opened", null);
    expect(mailer.send).toHaveBeenCalledTimes(2);
    expect(logger.warn).toHaveBeenCalledWith(
      { to: "a@example.com", slug: "api", monitorId: MONITOR.id, error: "delivery_failed" },
      "subscriber incident e-mail could not be sent",
    );
  });

  it("queries the fan-out list with the monitor id", async () => {
    const { lookup, notify } = notifier();
    await notify(MONITOR, "opened", null);
    expect(lookup).toHaveBeenCalledWith(MONITOR.id);
  });

  it("skips suppressed targets without calling the mailer", async () => {
    const send = vi.fn().mockResolvedValue(true);
    const lookup = vi.fn().mockResolvedValue(
      TARGETS.map((t) => ({ ...t, workspaceId: "77777777-7777-7777-7777-777777777777" })),
    );
    const isSuppressed = vi
      .fn()
      .mockImplementation((_ws: string, email: string) => Promise.resolve(email === "a@example.com"));
    const addSuppression = vi.fn();
    const { notify } = notifier({
      mailer: { send, sendDetailed: send } as unknown as Mailer,
      lookup,
      isSuppressed,
      addSuppression,
    });
    await notify(MONITOR, "opened", null);
    expect(isSuppressed).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]![0]).toBe("b@example.com");
  });

  it("sends List-Unsubscribe headers and auto-suppresses after a hard bounce", async () => {
    const sendDetailed = vi
      .fn()
      .mockResolvedValue({ ok: false, error: "hard_bounce", hardBounce: true });
    const lookup = vi.fn().mockResolvedValue([
      { ...TARGETS[0]!, workspaceId: "77777777-7777-7777-7777-777777777777" },
    ]);
    const addSuppression = vi.fn().mockResolvedValue(undefined);
    const { notify } = notifier({
      mailer: { send: vi.fn(), sendDetailed } as unknown as Mailer,
      lookup,
      isSuppressed: vi.fn().mockResolvedValue(false),
      addSuppression,
    });
    await notify(MONITOR, "opened", "err");
    expect(sendDetailed).toHaveBeenCalledWith(
      "a@example.com",
      expect.objectContaining({
        headers: expect.objectContaining({
          "List-Unsubscribe": expect.stringContaining(
            "https://status.example.com/unsubscribe/11111111-1111-1111-1111-111111111111",
          ),
          "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        }),
      }),
    );
    expect(addSuppression).toHaveBeenCalledWith(
      "77777777-7777-7777-7777-777777777777",
      "a@example.com",
      "hard_bounce",
    );
  });
});
