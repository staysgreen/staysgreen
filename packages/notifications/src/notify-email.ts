/**
 * Pure e-mail message builders shared by the worker e-mail sender and the API
 * channel sender (test-send + manual delivery retry). SMTP itself lives in
 * @staysgreen/mailer / apps/monitor's nodemailer wrapper.
 */
import type { IncidentEvent, ReminderInfo } from "./notify";

export function incidentEmailMessage(
  monitor: { name: string; target: string; type: string },
  event: IncidentEvent,
  outcomeError: string | null,
  kind: "availability" | "performance" = "availability",
  reminder?: ReminderInfo | null,
): { subject: string; text: string } {
  if (event === "reminder") {
    const tag = reminder ? ` ${reminder.number}/${reminder.max}` : "";
    const label = reminder ? `Reminder ${reminder.number}/${reminder.max}` : "Reminder";
    const escalation = reminder?.escalated
      ? "\nThis alert has been escalated to the configured escalation channel."
      : "";
    if (kind === "performance") {
      return {
        subject: `[REMINDER${tag}] ${monitor.name} is still degraded`,
        text:
          `Your monitor "${monitor.name}" is STILL DEGRADED — the incident is open and unacknowledged.\n\n` +
          `${label}\n` +
          `Target: ${monitor.target} (${monitor.type})\n` +
          `Issue: ${outcomeError ?? "slow response"}${escalation}\n\n` +
          `— monitoring`,
      };
    }
    return {
      subject: `[REMINDER${tag}] ${monitor.name} is still down`,
      text:
        `Your monitor "${monitor.name}" is STILL DOWN — the incident is open and unacknowledged.\n\n` +
        `${label}\n` +
        `Target: ${monitor.target} (${monitor.type})\n` +
        `Error: ${outcomeError ?? "unknown"}${escalation}\n\n` +
        `— monitoring`,
    };
  }
  if (kind === "performance") {
    if (event === "opened") {
      return {
        subject: `[DEGRADED] ${monitor.name} is degraded`,
        text:
          `Your monitor "${monitor.name}" is DEGRADED — responses are slower than the configured threshold.\n\n` +
          `Target: ${monitor.target} (${monitor.type})\n` +
          `Issue: ${outcomeError ?? "slow response"}\n\n` +
          `— monitoring`,
      };
    }
    return {
      subject: `[RECOVERED] ${monitor.name} is back to normal`,
      text:
        `Your monitor "${monitor.name}" is back to normal.\n\n` +
        `Target: ${monitor.target} (${monitor.type})\n` +
        `Response times are within the configured threshold — the performance incident has been resolved.\n\n` +
        `— monitoring`,
    };
  }
  if (event === "opened") {
    return {
      subject: `[DOWN] ${monitor.name} is down`,
      text:
        `Your monitor "${monitor.name}" is DOWN.\n\n` +
        `Target: ${monitor.target} (${monitor.type})\n` +
        `Error: ${outcomeError ?? "unknown"}\n\n` +
        `— monitoring`,
    };
  }
  return {
    subject: `[UP] ${monitor.name} is back up`,
    text:
      `Your monitor "${monitor.name}" is back UP.\n\n` +
      `Target: ${monitor.target} (${monitor.type})\n` +
      `Downtime is over — the incident has been resolved.\n\n` +
      `— monitoring`,
  };
}

export function testEmailMessage(channelName: string): { subject: string; text: string } {
  return {
    subject: `Test notification — ${channelName}`,
    text: `This is a test notification from monitoring via the "${channelName}" channel.`,
  };
}
