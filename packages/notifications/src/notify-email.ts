/**
 * Pure e-mail message builders shared by the worker e-mail sender and the API
 * channel sender (test-send + manual delivery retry). Branded HTML + plain-text
 * templates live in @staysgreen/mailer; this module preserves the historical
 * notifications-package API used across the worker and API.
 */
import {
  channelTestEmailMessage,
  incidentEmailMessage as brandedIncidentEmailMessage,
  type IncidentEmailKind,
} from "@staysgreen/mailer";
import type { IncidentEvent, ReminderInfo } from "./notify";

export function incidentEmailMessage(
  monitor: { name: string; target: string; type: string },
  event: IncidentEvent,
  outcomeError: string | null,
  kind: IncidentEmailKind = "availability",
  reminder?: ReminderInfo | null,
) {
  return brandedIncidentEmailMessage(monitor, event, outcomeError, kind, reminder);
}

export function testEmailMessage(channelName: string) {
  return channelTestEmailMessage(channelName);
}
