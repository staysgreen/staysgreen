/**
 * Shared notification delivery: bounded exponential-backoff retry core,
 * sender implementations for Slack, Telegram, Discord, generic webhook,
 * ntfy, Gotify, Microsoft Teams and PagerDuty Events API v2, pure e-mail
 * message builders and delivery-log recording/sanitization helpers.
 *
 * Used by the monitoring worker (incident notifications) and the API
 * (POST /v1/notification-channels/:id test-send + manual delivery retries), so
 * both sides reuse the exact same senders — no duplicated delivery logic.
 *
 * Actual SMTP transport stays out of here: SMTP lives in @staysgreen/mailer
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
export * from "./notify-email";
export * from "./sanitize";
export * from "./deliveries";
