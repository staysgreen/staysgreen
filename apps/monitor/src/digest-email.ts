/**
 * Weekly uptime digest e-mail content — implemented in the shared
 * @staysgreen/mailer package so every outgoing StaysGreen e-mail uses the
 * same branded layout, escaping and plain-text fallback. Re-exported here
 * for existing worker imports/tests.
 */
export {
  digestEmailMessage,
  digestSubject,
  type DigestEmailInput,
  type DigestIncidentRow,
  type DigestMonitorRow,
  type DigestMonitorStatus,
} from "@staysgreen/mailer";
