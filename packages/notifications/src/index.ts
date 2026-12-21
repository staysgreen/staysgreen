/**
 * Shared notification delivery: bounded exponential-backoff retry core,
 * sender implementations for Slack, Telegram, Discord, generic webhook,
 * ntfy, Gotify, Microsoft Teams and PagerDuty Events API v2.
 *
 * Used by the monitoring worker (incident notifications) and the API
 * (POST /v1/notification-channels/:id test-send), so both sides reuse the
 * exact same senders — no duplicated delivery logic.
 *
 * E-mail intentionally stays out of here: SMTP lives in @staysgreen/mailer
 * (shared) and the worker's nodemailer wrapper (apps/monitor/src/notify-email.ts).
 */
export * from "./notify";
export * from "./notify-slack";
export * from "./notify-telegram";
export * from "./notify-discord";
export * from "./notify-webhook";
export * from "./notify-ntfy";
export * from "./notify-gotify";
export * from "./notify-teams";
export * from "./notify-pagerduty";
