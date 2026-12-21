/**
 * Built-in starter suggestions for workspace incident-update templates.
 * Exposed through GET /v1/incident-templates/suggestions so the dashboard
 * can offer one-click creation without hardcoding copy in the frontend; the
 * workspace's own templates live in the incident_templates table.
 */
import type { IncidentUpdateStatus } from "@staysgreen/db";

export interface StarterIncidentTemplate {
  name: string;
  defaultStatus: IncidentUpdateStatus;
  message: string;
}

export const STARTER_INCIDENT_TEMPLATES: readonly StarterIncidentTemplate[] = [
  {
    name: "Investigating",
    defaultStatus: "investigating",
    message:
      "We are investigating an issue that may be affecting this service. We will share an update as soon as we know more.",
  },
  {
    name: "Identified",
    defaultStatus: "identified",
    message:
      "We have identified the cause of the issue and are working on a fix. We will post another update once it is deployed.",
  },
  {
    name: "Monitoring",
    defaultStatus: "monitoring",
    message:
      "A fix has been deployed and we are monitoring the service to confirm recovery. Thank you for your patience.",
  },
  {
    name: "Resolved",
    defaultStatus: "resolved",
    message:
      "This incident has been resolved and the service is operating normally. We apologize for the disruption.",
  },
];
