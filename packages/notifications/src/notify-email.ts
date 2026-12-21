/**
 * Pure e-mail message builders shared by the worker e-mail sender and the API
 * channel sender (test-send + manual delivery retry). SMTP itself lives in
 * @staysgreen/mailer / apps/monitor's nodemailer wrapper.
 */
export function incidentEmailMessage(
  monitor: { name: string; target: string; type: string },
  event: "opened" | "resolved",
  outcomeError: string | null,
  kind: "availability" | "performance" = "availability",
): { subject: string; text: string } {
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
